import { createClerkClient } from '@clerk/backend';

import { env } from '../config/env.js';
import { newId } from '../db/ids.js';
import { pool, query, queryOne, type Db } from '../db/pool.js';
import type { Role } from '../types.js';

export interface UserRow {
  id: string;
  clerk_user_id: string;
  email: string | null;
  name: string | null;
  brn: string | null;
  deleted_at: string | null;
}

export interface MembershipRow {
  membership_id: string;
  user_id: string;
  brokerage_id: string | null;
  role: Role;
}

const USER_COLUMNS = 'id, clerk_user_id, email, name, brn, deleted_at';

export async function findUserByClerkId(db: Db, clerkUserId: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>(
    `select ${USER_COLUMNS} from users where clerk_user_id = $1`,
    [clerkUserId],
  );
  return result.rows[0] ?? null;
}

export async function findUserById(db: Db, userId: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = $1`, [userId]);
  return result.rows[0] ?? null;
}

interface ClerkProfile {
  email: string | null;
  name: string | null;
}

/**
 * Best effort profile lookup. Session tokens do not carry an email, so the first time we
 * see a user we ask Clerk. A Clerk outage must never block sign-in.
 */
async function fetchClerkProfile(clerkUserId: string): Promise<ClerkProfile> {
  if (!env.clerkSecretKey) return { email: null, name: null };
  try {
    const client = createClerkClient({ secretKey: env.clerkSecretKey });
    const user = await client.users.getUser(clerkUserId);
    const primary = user.emailAddresses.find(
      (address) => address.id === user.primaryEmailAddressId,
    );
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    return {
      email: primary?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? null,
      name: name.length > 0 ? name : null,
    };
  } catch (error) {
    console.warn(`[users] clerk profile lookup failed: ${(error as Error).message}`);
    return { email: null, name: null };
  }
}

async function ensurePlatformAdmin(user: UserRow): Promise<void> {
  if (!user.email) return;
  if (!env.platformAdminEmails.includes(user.email.toLowerCase())) return;
  await query(
    `insert into memberships (id, brokerage_id, user_id, role, status, joined_at)
     select $1, null, $2, 'platform_admin', 'active', now()
     where not exists (
       select 1 from memberships where user_id = $2 and role = 'platform_admin' and status = 'active'
     )`,
    [newId('mem'), user.id],
  );
}

/**
 * Returns our users row for a Clerk user, creating it on first sight. Also grants the
 * platform_admin membership when the address is listed in PLATFORM_ADMIN_EMAILS.
 */
export async function ensureUser(clerkUserId: string): Promise<UserRow> {
  const existing = await findUserByClerkId(pool, clerkUserId);
  if (existing) {
    if (!existing.email || !existing.name) {
      const profile = await fetchClerkProfile(clerkUserId);
      const refreshed = await queryOne<UserRow>(
        `update users
            set email = coalesce(email, $2),
                name = coalesce(name, $3),
                updated_at = now()
          where id = $1
          returning ${USER_COLUMNS}`,
        [existing.id, profile.email, profile.name],
      );
      if (refreshed) {
        await ensurePlatformAdmin(refreshed);
        return refreshed;
      }
    }
    await ensurePlatformAdmin(existing);
    return existing;
  }

  const profile = await fetchClerkProfile(clerkUserId);
  const inserted = await queryOne<UserRow>(
    `insert into users (id, clerk_user_id, email, name)
     values ($1, $2, $3, $4)
     on conflict (clerk_user_id) do nothing
     returning ${USER_COLUMNS}`,
    [newId('u'), clerkUserId, profile.email, profile.name],
  );
  const user = inserted ?? (await findUserByClerkId(pool, clerkUserId));
  if (!user) throw new Error('failed to create user row');
  await ensurePlatformAdmin(user);
  return user;
}

/** Active membership for a Clerk user, restricted to the allowed roles. */
export async function findActiveMembership(
  clerkUserId: string,
  roles: readonly Role[],
): Promise<MembershipRow | null> {
  return queryOne<MembershipRow>(
    `select m.id as membership_id, m.user_id, m.brokerage_id, m.role
       from memberships m
       join users u on u.id = m.user_id
      where u.clerk_user_id = $1
        and m.status = 'active'
        and m.role = any($2::member_role[])
      order by (m.brokerage_id is not null) desc, m.created_at asc
      limit 1`,
    [clerkUserId, roles],
  );
}

export async function listMembershipRoles(userId: string): Promise<Role[]> {
  const rows = await query<{ role: Role }>(
    `select role from memberships where user_id = $1 and status = 'active'`,
    [userId],
  );
  return rows.map((row) => row.role);
}
