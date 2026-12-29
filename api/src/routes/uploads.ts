import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireTenant, requireTenantMember } from '../auth/clerk.js';
import { env } from '../config/env.js';
import { newId } from '../db/ids.js';
import { pool } from '../db/pool.js';
import { setupRequired, validationFailed } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { createUploadUrl, isStorageConfigured, objectKeyForUpload } from '../services/storage.js';

/** Accepted file types and their limits (docs/api-contract.md). */
export const FILE_LIMITS = {
  'image/jpeg': { maxBytes: 20 * 1024 * 1024 },
  'image/png': { maxBytes: 20 * 1024 * 1024 },
  'image/webp': { maxBytes: 20 * 1024 * 1024 },
  'application/pdf': { maxBytes: 20 * 1024 * 1024, maxPages: 10 },
  'video/mp4': { maxBytes: 100 * 1024 * 1024, maxSeconds: 60 },
  'video/quicktime': { maxBytes: 100 * 1024 * 1024, maxSeconds: 60 },
  'video/webm': { maxBytes: 100 * 1024 * 1024, maxSeconds: 60 },
} as const satisfies Record<string, { maxBytes: number; maxPages?: number; maxSeconds?: number }>;

export type AcceptedMimeType = keyof typeof FILE_LIMITS;

const MIME_TYPES = Object.keys(FILE_LIMITS) as [AcceptedMimeType, ...AcceptedMimeType[]];

export const uploadRequestSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.enum(MIME_TYPES),
  size: z.number().int().positive(),
});

export interface UploadResponse {
  uploadId: string;
  uploadUrl: string;
  expiresAt: string;
}

export default async function uploadRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.post(
    '/',
    {
      preHandler: [opts.auth, requireTenantMember],
      config: {
        rateLimit: { max: env.rateLimit.uploadMax, timeWindow: env.rateLimit.window },
      },
    },
    async (request): Promise<UploadResponse> => {
      // Any tenant role may upload; platform_admin has no brokerage and is rejected here.
      const membership = requireTenant(request);
      const body = uploadRequestSchema.parse(request.body);
      const limit = FILE_LIMITS[body.mimeType];
      if (body.size > limit.maxBytes) {
        throw validationFailed(
          `${body.mimeType} uploads must be ${Math.floor(limit.maxBytes / (1024 * 1024))} MB or smaller.`,
        );
      }
      // Never hand out a signed URL that cannot work: the client shows setup required instead.
      if (!isStorageConfigured()) throw setupRequired('File storage (R2)');

      const uploadId = newId('up');
      const objectKey = objectKeyForUpload(membership.brokerageId, uploadId, body.filename);
      const signed = await createUploadUrl({
        key: objectKey,
        contentType: body.mimeType,
        sizeBytes: body.size,
      });

      await pool.query(
        `insert into uploads
           (id, brokerage_id, object_key, filename, mime_type, size_bytes, status, created_by)
         values ($1, $2, $3, $4, $5, $6, 'pending', $7)`,
        [
          uploadId,
          membership.brokerageId,
          objectKey,
          body.filename,
          body.mimeType,
          body.size,
          membership.userId,
        ],
      );

      return { uploadId, uploadUrl: signed.url, expiresAt: signed.expiresAt };
    },
  );
}
