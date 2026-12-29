import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireAuthContext } from '../auth/clerk.js';
import { newId } from '../db/ids.js';
import { pool, withTransaction } from '../db/pool.js';
import { conflict, unauthorized } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { recordAudit } from '../services/audit.js';
import { buildMe, findTenantMembership, type MeResponse } from '../services/me.js';
import { ensureSubscription } from '../services/subscriptions.js';
import { findUserByClerkId } from '../services/users.js';

const createBrokerageSchema = z.object({
  name: z.string().trim().min(2).max(200),
  orn: z.string().trim().min(1).max(40).nullable().optional(),
});

export default async function brokerageRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.post(
    '/',
    { preHandler: [opts.auth] },
    async (request, reply): Promise<MeResponse> => {
      const auth = requireAuthContext(request);
      const body = createBrokerageSchema.parse(request.body);
      const user = await findUserByClerkId(pool, auth.clerkUserId);
      if (!user) throw unauthorized('User not found.');

      const existing = await findTenantMembership(user.id);
      if (existing) {
        // Repeating the same call (the caller already owns a brokerage) is idempotent.
        if (existing.role === 'owner') return buildMe(user);
        throw conflict('You already belong to a brokerage.');
      }

      try {
        await withTransaction(async (client) => {
          const brokerageId = newId('br');
          await client.query(
            `insert into brokerages (id, name, orn, clerk_org_id) values ($1, $2, $3, $4)`,
            [brokerageId, body.name, body.orn ?? null, auth.orgId],
          );
          await client.query(
            `insert into memberships (id, brokerage_id, user_id, role, status, joined_at)
             values ($1, $2, $3, 'owner', 'active', now())`,
            [newId('mem'), brokerageId, user.id],
          );
          await ensureSubscription(client, brokerageId);
          await recordAudit(client, {
            brokerageId,
            actorUserId: user.id,
            action: 'brokerage.created',
            targetType: 'brokerage',
            targetId: brokerageId,
            metadata: { name: body.name },
          });
        });
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          (error as { code?: string }).code === '23505'
        ) {
          throw conflict('That brokerage already exists.');
        }
        throw error;
      }

      reply.status(201);
      return buildMe(user);
    },
  );
}
