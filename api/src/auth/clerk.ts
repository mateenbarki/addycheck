import { verifyToken } from '@clerk/backend';
import type { FastifyRequest, preHandlerHookHandler } from 'fastify';

import { env } from '../config/env.js';
import { forbidden, setupRequired, unauthorized } from '../http/errors.js';
import { ensureUser, findActiveMembership } from '../services/users.js';
import type { AuthContext, MembershipContext, Role } from '../types.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
    membership: MembershipContext | null;
    /** Raw request body, kept only so webhook signatures can be verified. */
    rawBody?: Buffer;
  }
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const [scheme, ...rest] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer') return null;
  const token = rest.join('');
  return token.length > 0 ? token : null;
}

/**
 * Verifies the Clerk session token and resolves (creating if needed) our users row.
 * The user, organisation and role always come from the token plus our database — never
 * from the request body.
 */
export const requireAuth: preHandlerHookHandler = async (request) => {
  if (!env.clerkSecretKey) throw setupRequired('Clerk authentication');

  const token = bearerToken(request);
  if (!token) throw unauthorized('Missing bearer token.');

  let subject: string | null = null;
  let orgId: string | null = null;
  let sessionId: string | null = null;
  try {
    const payload = await verifyToken(token, { secretKey: env.clerkSecretKey });
    subject = typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
    const org = (payload as { org_id?: unknown }).org_id;
    const sid = (payload as { sid?: unknown }).sid;
    orgId = typeof org === 'string' && org.length > 0 ? org : null;
    sessionId = typeof sid === 'string' && sid.length > 0 ? sid : null;
  } catch {
    throw unauthorized('Invalid or expired session token.');
  }
  if (!subject) throw unauthorized('Invalid session token.');

  request.auth = { clerkUserId: subject, orgId, sessionId };
  await ensureUser(subject);
};

/**
 * Resolves the caller's active membership for one of `roles` from our memberships table.
 * platform_admin only ever passes when it is explicitly listed.
 */
export function requireRole(...roles: Role[]): preHandlerHookHandler {
  return async (request) => {
    if (!request.auth) throw unauthorized();
    const membership = await findActiveMembership(request.auth.clerkUserId, roles);
    if (!membership) {
      throw forbidden(
        roles.includes('platform_admin')
          ? 'Platform administrator access required.'
          : 'You need a brokerage role for this action.',
      );
    }
    request.membership = {
      membershipId: membership.membership_id,
      userId: membership.user_id,
      brokerageId: membership.brokerage_id,
      role: membership.role,
    };
  };
}

/**
 * Any active brokerage role. Tenant routes chain it after `requireAuth` so the handler can
 * read `requireTenant(request)`; platform_admin accounts are refused here.
 */
export const requireTenantMember: preHandlerHookHandler = requireRole('owner', 'manager', 'agent');

/** Auth context for a route that already ran `requireAuth`. */
export function requireAuthContext(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthorized();
  return request.auth;
}

/** Membership narrowed to a brokerage; platform_admin accounts have none. */
export function requireTenant(
  request: FastifyRequest,
): MembershipContext & { brokerageId: string } {
  const membership = request.membership;
  if (!membership || membership.brokerageId === null) {
    throw forbidden('This action needs a brokerage.');
  }
  return { ...membership, brokerageId: membership.brokerageId };
}
