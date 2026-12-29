import { pool, queryOne } from '../db/pool.js';
import type { Role, UsageSummary } from '../types.js';
import { permissionsForRole } from '../types.js';
import { getUsage } from './quota.js';
import { currentPeriod } from './subscriptions.js';
import type { UserRow } from './users.js';

/** Shape of GET /me (docs/api-contract.md). Also returned by POST /brokerages. */

export interface MeBrokerage {
  id: string;
  name: string;
  orn: string | null;
  logoUrl: string | null;
}

export interface MeResponse {
  user: { id: string; email: string | null; name: string | null; brn: string | null };
  brokerage: MeBrokerage | null;
  role: Role;
  permissions: string[];
  usage: UsageSummary;
}

interface MeMembershipRow {
  membership_id: string;
  role: Role;
  brokerage_id: string;
  name: string;
  orn: string | null;
  logo_url: string | null;
}

/** A signed-in user without a brokerage sees zeroed usage and no permissions. */
export function emptyUsage(): UsageSummary {
  return {
    used: 0,
    limit: 0,
    percent: 0,
    resetsAt: currentPeriod().end.toISOString(),
    planName: 'No plan',
  };
}

export async function findTenantMembership(userId: string): Promise<MeMembershipRow | null> {
  return queryOne<MeMembershipRow>(
    `select m.id as membership_id, m.role, m.brokerage_id,
            b.name, b.orn, b.logo_url
       from memberships m
       join brokerages b on b.id = m.brokerage_id
      where m.user_id = $1 and m.status = 'active' and m.role <> 'platform_admin'
      order by m.created_at
      limit 1`,
    [userId],
  );
}

export async function buildMe(user: UserRow): Promise<MeResponse> {
  const membership = await findTenantMembership(user.id);
  const platformAdmin = await queryOne<{ id: string }>(
    `select id from memberships where user_id = $1 and role = 'platform_admin' and status = 'active' limit 1`,
    [user.id],
  );

  if (!membership) {
    const role: Role = platformAdmin ? 'platform_admin' : 'agent';
    return {
      user: { id: user.id, email: user.email, name: user.name, brn: user.brn },
      brokerage: null,
      role,
      permissions: platformAdmin ? permissionsForRole('platform_admin') : [],
      usage: emptyUsage(),
    };
  }

  return {
    user: { id: user.id, email: user.email, name: user.name, brn: user.brn },
    brokerage: {
      id: membership.brokerage_id,
      name: membership.name,
      orn: membership.orn,
      logoUrl: membership.logo_url,
    },
    role: membership.role,
    permissions: permissionsForRole(membership.role),
    usage: await getUsage(pool, membership.brokerage_id),
  };
}
