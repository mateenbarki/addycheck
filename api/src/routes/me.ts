import type { FastifyInstance } from 'fastify';

import { requireAuthContext } from '../auth/clerk.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { unauthorized } from '../http/errors.js';
import { buildMe, type MeResponse } from '../services/me.js';
import { findUserByClerkId } from '../services/users.js';
import { pool } from '../db/pool.js';

export default async function meRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.get('/', { preHandler: [opts.auth] }, async (request): Promise<MeResponse> => {
    const auth = requireAuthContext(request);
    const user = await findUserByClerkId(pool, auth.clerkUserId);
    if (!user) throw unauthorized('User not found.');
    return buildMe(user);
  });
}
