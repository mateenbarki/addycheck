import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireRole, requireTenant, requireTenantMember } from '../auth/clerk.js';
import { pool } from '../db/pool.js';
import { notFound } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { decideInspection, getReportKey, retryInspection } from '../services/inspections.js';
import { createDownloadUrl, DOWNLOAD_URL_TTL_SECONDS } from '../services/storage.js';
import { APPROVER_ROLES, type ApprovalState } from '../types.js';

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(100) });
const commentSchema = z.object({ comment: z.string().trim().max(2000).optional() });

export default async function inspectionActionRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.post(
    '/:id/retry',
    { preHandler: [opts.auth, requireTenantMember] },
    async (request): Promise<{ id: string; status: string }> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      return retryInspection({
        brokerageId: membership.brokerageId,
        inspectionId: params.id,
        userId: membership.userId,
        role: membership.role,
      });
    },
  );

  app.post(
    '/:id/submit',
    { preHandler: [opts.auth, requireTenantMember] },
    async (request): Promise<{ id: string; approval: ApprovalState }> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      const result = await decideInspection({
        brokerageId: membership.brokerageId,
        inspectionId: params.id,
        userId: membership.userId,
        role: membership.role,
        decision: 'submit',
      });
      return { id: result.id, approval: result.approval };
    },
  );

  for (const decision of ['approve', 'reject'] as const) {
    app.post(
      `/:id/${decision}`,
      { preHandler: [opts.auth, requireRole(...APPROVER_ROLES)] },
      async (request): Promise<{ id: string; approval: ApprovalState }> => {
        const membership = requireTenant(request);
        const params = idParamsSchema.parse(request.params);
        const body = commentSchema.parse(request.body ?? {});
        const result = await decideInspection({
          brokerageId: membership.brokerageId,
          inspectionId: params.id,
          userId: membership.userId,
          role: membership.role,
          decision,
          comment: body.comment ?? null,
        });
        return { id: result.id, approval: result.approval };
      },
    );
  }

  app.get(
    '/:id/report.pdf',
    { preHandler: [opts.auth, requireTenantMember] },
    async (request): Promise<{ url: string; expiresAt: string }> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      const key = await getReportKey(pool, membership.brokerageId, params.id, {
        role: membership.role,
        userId: membership.userId,
      });
      if (!key) throw notFound('No report has been produced for this inspection yet.');
      return createDownloadUrl(key, DOWNLOAD_URL_TTL_SECONDS);
    },
  );
}
