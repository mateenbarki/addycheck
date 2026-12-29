import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireRole, requireTenant, requireTenantMember } from '../auth/clerk.js';
import { env } from '../config/env.js';
import { isPlausibleKey } from '../db/ids.js';
import { query } from '../db/pool.js';
import { validationFailed } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { createInspection } from '../services/inspections.js';
import { createDownloadUrlOrNull } from '../services/storage.js';
import {
  fileTypeFromMime,
  TENANT_ROLES,
  type ApprovalState,
  type FileType,
  type InspectionResult,
} from '../types.js';

const referenceSchema = z.object({
  price: z.number().finite().nonnegative().optional(),
  currency: z.string().trim().min(3).max(3).optional(),
  period: z.enum(['sale', 'rent']).optional(),
  propertyType: z.string().trim().max(80).optional(),
  community: z.string().trim().max(160).optional(),
  bedrooms: z.number().int().min(0).max(50).optional(),
  size: z.number().finite().nonnegative().optional(),
  sizeUnit: z.enum(['sqft', 'sqm']).optional(),
  permitNumber: z.string().trim().max(40).optional(),
  orn: z.string().trim().max(40).optional(),
  brn: z.string().trim().max(40).optional(),
  offPlan: z.boolean().optional(),
  channel: z.string().trim().max(40).optional(),
});

const createInspectionSchema = z.object({
  uploadId: z.string().trim().min(1).max(100),
  reference: referenceSchema.optional(),
});

const listQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  result: z.enum(['high_risk', 'needs_review', 'no_issues']).optional(),
  approval: z.enum(['not_submitted', 'pending', 'approved', 'rejected']).optional(),
  type: z.enum(['image', 'pdf', 'video']).optional(),
  submitter: z.string().trim().max(100).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

interface ListRow {
  id: string;
  filename: string;
  mime_type: string;
  result: InspectionResult | null;
  approval: ApprovalState;
  created_at: string | Date;
  object_key: string;
  submitter_id: string | null;
  submitter_name: string | null;
}

function parseDate(value: string, field: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw validationFailed(`${field} must be an ISO date.`);
  return parsed;
}

export default async function inspectionRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.post(
    '/',
    {
      preHandler: [opts.auth, requireRole(...TENANT_ROLES)],
      config: {
        rateLimit: { max: env.rateLimit.inspectionMax, timeWindow: env.rateLimit.window },
      },
    },
    async (request, reply): Promise<{ id: string; status: string }> => {
      const membership = requireTenant(request);
      const body = createInspectionSchema.parse(request.body);
      const header = request.headers['idempotency-key'];
      const idempotencyKey = Array.isArray(header) ? header[0] : header;
      if (typeof idempotencyKey !== 'string' || !isPlausibleKey(idempotencyKey)) {
        throw validationFailed('An Idempotency-Key header (a uuid) is required.');
      }

      const result = await createInspection({
        brokerageId: membership.brokerageId,
        userId: membership.userId,
        uploadId: body.uploadId,
        reference: body.reference ?? {},
        idempotencyKey,
      });
      reply.status(result.created ? 201 : 200);
      return { id: result.inspection.id, status: result.inspection.status };
    },
  );

  app.get(
    '/',
    { preHandler: [opts.auth, requireTenantMember] },
    async (request): Promise<{
      items: Array<{
        id: string;
        fileName: string;
        fileType: FileType;
        result: InspectionResult | null;
        approval: ApprovalState;
        submitter: { id: string | null; name: string | null };
        createdAt: string;
        thumbnailUrl: string | null;
      }>;
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
      submitters: Array<{ id: string; name: string | null }>;
    }> => {
      const membership = requireTenant(request);
      const filters = listQuerySchema.parse(request.query);

      const conditions: string[] = ['i.brokerage_id = $1'];
      const params: unknown[] = [membership.brokerageId];
      const bind = (value: unknown): string => {
        params.push(value);
        return `$${params.length}`;
      };

      if (membership.role === 'agent') conditions.push(`i.created_by = ${bind(membership.userId)}`);
      if (filters.search) {
        const like = bind(`%${filters.search}%`);
        conditions.push(`(u.filename ilike ${like} or i.reference->>'permitNumber' ilike ${like})`);
      }
      if (filters.result) conditions.push(`i.result = ${bind(filters.result)}`);
      if (filters.approval) conditions.push(`i.approval = ${bind(filters.approval)}`);
      if (filters.type) {
        if (filters.type === 'pdf') {
          conditions.push(`u.mime_type = 'application/pdf'`);
        } else {
          conditions.push(`u.mime_type like ${bind(`${filters.type}/%`)}`);
        }
      }
      if (filters.submitter) conditions.push(`i.created_by = ${bind(filters.submitter)}`);
      if (filters.from) {
        conditions.push(`i.created_at >= ${bind(parseDate(filters.from, 'from'))}`);
      }
      if (filters.to) {
        conditions.push(`i.created_at <= ${bind(parseDate(filters.to, 'to'))}`);
      }

      const where = conditions.join(' and ');
      const offset = (filters.page - 1) * filters.pageSize;

      const totals = await query<{ total: string }>(
        `select count(*)::text as total
           from inspections i join uploads u on u.id = i.upload_id
          where ${where}`,
        params,
      );

      const rows = await query<ListRow>(
        `select i.id, u.filename, u.mime_type, u.object_key, i.result, i.approval, i.created_at,
                submitter.id as submitter_id, submitter.name as submitter_name
           from inspections i
           join uploads u on u.id = i.upload_id
           left join users submitter on submitter.id = i.created_by
          where ${where}
          order by i.created_at desc
          limit ${bind(filters.pageSize)} offset ${bind(offset)}`,
        params,
      );

      const submitters = await query<{ id: string; name: string | null }>(
        `select distinct submitter.id, submitter.name
           from inspections i join users submitter on submitter.id = i.created_by
          where i.brokerage_id = $1 ${membership.role === 'agent' ? 'and i.created_by = $2' : ''}
          order by submitter.name`,
        membership.role === 'agent'
          ? [membership.brokerageId, membership.userId]
          : [membership.brokerageId],
      );

      const items = await Promise.all(
        rows.map(async (row) => {
          const fileType = fileTypeFromMime(row.mime_type);
          return {
            id: row.id,
            fileName: row.filename,
            fileType,
            result: row.result,
            approval: row.approval,
            submitter: { id: row.submitter_id, name: row.submitter_name },
            createdAt: new Date(row.created_at).toISOString(),
            // No separate thumbnail object yet: images use the signed original.
            thumbnailUrl:
              fileType === 'image' ? await createDownloadUrlOrNull(row.object_key, 300) : null,
          };
        }),
      );

      const total = Number(totals[0]?.total ?? '0');
      return {
        items,
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / filters.pageSize)),
        submitters: submitters.map((row) => ({ id: row.id, name: row.name })),
      };
    },
  );
}
