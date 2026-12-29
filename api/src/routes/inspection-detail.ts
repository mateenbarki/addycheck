import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireTenant, requireTenantMember } from '../auth/clerk.js';
import { pool } from '../db/pool.js';
import { notFound } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { loadInspectionDetail, type InspectionDetail } from '../services/inspection-detail.js';

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(100) });

export default async function inspectionDetailRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.get(
    '/:id',
    { preHandler: [opts.auth, requireTenantMember] },
    async (request): Promise<InspectionDetail> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      const detail = await loadInspectionDetail(pool, membership.brokerageId, params.id, {
        role: membership.role,
        userId: membership.userId,
      });
      // Agents asking for someone else's inspection get 404, not 403: no existence leak.
      if (!detail) throw notFound('Inspection not found.');
      return detail;
    },
  );
}
