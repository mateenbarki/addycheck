import { randomBytes } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireRole, requireTenant, requireTenantMember } from '../auth/clerk.js';
import { env } from '../config/env.js';
import { newId } from '../db/ids.js';
import { pool, query, queryOne } from '../db/pool.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { recordAudit } from '../services/audit.js';
import { createOrganizationInvitation } from '../services/clerk-org.js';
import { sendInvitationEmail } from '../services/email.js';
import { getSeatUsage } from '../services/quota.js';
import type { Role } from '../types.js';

const INVITE_TTL_DAYS = 7;

const inviteSchema = z.object({
  email: z.string().trim().email().max(320),
  role: z.enum(['owner', 'manager', 'agent']),
});

const roleSchema = z.object({ role: z.enum(['owner', 'manager', 'agent']) });
const idParamsSchema = z.object({ id: z.string().trim().min(1).max(100) });

interface MemberRow {
  id: string;
  user_id: string;
  name: string | null;
  email: string | null;
  role: Role;
  status: string;
  joined_at: string | Date | null;
}

interface InvitationRow {
  id: string;
  invite_email: string | null;
  role: Role;
  created_at: string | Date;
  expires_at: string | Date | null;
}

export interface MemberApi {
  id: string;
  userId: string;
  name: string | null;
  email: string | null;
  role: Role;
  status: string;
  joinedAt: string | null;
}

export interface TeamResponse {
  members: MemberApi[];
  invitations: Array<{
    id: string;
    email: string;
    role: Role;
    createdAt: string;
    expiresAt: string;
  }>;
  seats: { used: number; limit: number };
}

function toMember(row: MemberRow): MemberApi {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString(),
  };
}

async function countActiveOwners(brokerageId: string): Promise<number> {
  const row = await queryOne<{ owners: string }>(
    `select count(*)::text as owners from memberships
      where brokerage_id = $1 and role = 'owner' and status = 'active'`,
    [brokerageId],
  );
  return Number(row?.owners ?? '0');
}

async function loadMember(brokerageId: string, membershipId: string): Promise<MemberApi | null> {
  const row = await queryOne<MemberRow>(
    `select m.id, m.user_id, u.name, u.email, m.role, m.status, m.joined_at
       from memberships m join users u on u.id = m.user_id
      where m.id = $1 and m.brokerage_id = $2 and m.status = 'active'`,
    [membershipId, brokerageId],
  );
  return row ? toMember(row) : null;
}

export default async function teamRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.get('/', { preHandler: [opts.auth, requireTenantMember] }, async (request): Promise<TeamResponse> => {
    const membership = requireTenant(request);
    const [members, invitations, seats] = await Promise.all([
      query<MemberRow>(
        `select m.id, m.user_id, u.name, u.email, m.role, m.status, m.joined_at
           from memberships m join users u on u.id = m.user_id
          where m.brokerage_id = $1 and m.status = 'active' and m.role <> 'platform_admin'
          order by case m.role when 'owner' then 0 when 'manager' then 1 else 2 end, u.name`,
        [membership.brokerageId],
      ),
      query<InvitationRow>(
        `select id, invite_email, role, created_at, expires_at
           from memberships
          where brokerage_id = $1 and status = 'invited'
            and (expires_at is null or expires_at > now())
          order by created_at desc`,
        [membership.brokerageId],
      ),
      getSeatUsage(pool, membership.brokerageId),
    ]);

    return {
      members: members.map(toMember),
      invitations: invitations.map((row) => ({
        id: row.id,
        email: row.invite_email ?? '',
        role: row.role,
        createdAt: new Date(row.created_at).toISOString(),
        expiresAt:
          row.expires_at === null
            ? new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000).toISOString()
            : new Date(row.expires_at).toISOString(),
      })),
      seats,
    };
  });

  app.post(
    '/invitations',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request): Promise<{ id: string; email: string; role: Role; status: 'pending' }> => {
      const membership = requireTenant(request);
      const body = inviteSchema.parse(request.body);
      const email = body.email.toLowerCase();

      const seats = await getSeatUsage(pool, membership.brokerageId);
      if (seats.used >= seats.limit) {
        throw conflict(
          `Your plan includes ${seats.limit} seats, including pending invitations. Remove a member or upgrade to invite more.`,
        );
      }

      const duplicate = await queryOne<{ id: string; status: string }>(
        `select m.id, m.status
           from memberships m
           left join users u on u.id = m.user_id
          where m.brokerage_id = $1
            and (
              (m.status = 'invited' and lower(m.invite_email) = $2)
              or (m.status = 'active' and lower(u.email) = $2)
            )
          limit 1`,
        [membership.brokerageId, email],
      );
      if (duplicate) throw conflict('That person is already a member or has a pending invitation.');

      const brokerage = await queryOne<{ name: string; clerk_org_id: string | null }>(
        'select name, clerk_org_id from brokerages where id = $1',
        [membership.brokerageId],
      );
      const inviter = await queryOne<{ name: string | null; email: string | null }>(
        'select name, email from users where id = $1',
        [membership.userId],
      );

      const invitationId = newId('mem');
      const token = randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
      await pool.query(
        `insert into memberships
           (id, brokerage_id, user_id, role, status, invite_email, invite_token,
            invited_by_user_id, invited_at, expires_at)
         values ($1, $2, null, $3, 'invited', $4, $5, $6, now(), $7)`,
        [
          invitationId,
          membership.brokerageId,
          body.role,
          email,
          token,
          membership.userId,
          expiresAt,
        ],
      );

      // Both are best effort and must never fail the invitation itself.
      const origin = env.frontendOrigins[0] ?? 'http://localhost:3000';
      const acceptUrl = `${origin}/accept-invitation`;
      await createOrganizationInvitation({
        clerkOrgId: brokerage?.clerk_org_id ?? null,
        email,
        role: body.role,
        redirectUrl: acceptUrl,
      });
      await sendInvitationEmail({
        to: email,
        brokerageName: brokerage?.name ?? 'your brokerage',
        inviterName: inviter?.name ?? inviter?.email ?? 'A teammate',
        role: body.role,
        inviteUrl: acceptUrl,
        expiresAt: expiresAt.toISOString(),
      });
      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'team.invitation_created',
        targetType: 'membership',
        targetId: invitationId,
        metadata: { role: body.role },
      });

      return { id: invitationId, email, role: body.role, status: 'pending' };
    },
  );

  app.delete(
    '/invitations/:id',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request, reply): Promise<void> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      const result = await pool.query(
        `delete from memberships where id = $1 and brokerage_id = $2 and status = 'invited'`,
        [params.id, membership.brokerageId],
      );
      if (result.rowCount !== 1) throw notFound('Invitation not found.');
      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'team.invitation_revoked',
        targetType: 'membership',
        targetId: params.id,
      });
      reply.status(204);
    },
  );

  app.patch(
    '/members/:id',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request): Promise<MemberApi> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      const body = roleSchema.parse(request.body);
      const current = await loadMember(membership.brokerageId, params.id);
      if (!current) throw notFound('Member not found.');

      if (current.role === 'owner' && body.role !== 'owner') {
        const owners = await countActiveOwners(membership.brokerageId);
        if (owners <= 1) throw validationFailed('A brokerage must keep at least one owner.');
      }

      await pool.query(
        `update memberships set role = $3, updated_at = now()
          where id = $1 and brokerage_id = $2 and status = 'active'`,
        [params.id, membership.brokerageId, body.role],
      );
      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'team.member_role_changed',
        targetType: 'membership',
        targetId: params.id,
        metadata: { from: current.role, to: body.role },
      });

      const updated = await loadMember(membership.brokerageId, params.id);
      if (!updated) throw notFound('Member not found.');
      return updated;
    },
  );

  app.delete(
    '/members/:id',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request, reply): Promise<void> => {
      const membership = requireTenant(request);
      const params = idParamsSchema.parse(request.params);
      const current = await loadMember(membership.brokerageId, params.id);
      if (!current) throw notFound('Member not found.');

      if (current.role === 'owner') {
        const owners = await countActiveOwners(membership.brokerageId);
        if (owners <= 1) throw validationFailed('You cannot remove the last owner of a brokerage.');
      }

      await pool.query(
        `update memberships set status = 'removed', updated_at = now()
          where id = $1 and brokerage_id = $2 and status = 'active'`,
        [params.id, membership.brokerageId],
      );
      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'team.member_removed',
        targetType: 'membership',
        targetId: params.id,
      });
      reply.status(204);
    },
  );
}
