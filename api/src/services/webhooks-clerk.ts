import type { Db } from '../db/pool.js';

/**
 * Clerk webhook side effects. Every handler is idempotent: the caller has already claimed
 * the svix event id, and each statement is a safe upsert. Unknown organisations or users
 * are ignored — we never create a brokerage from a webhook.
 */

interface ClerkEmailAddress {
  id?: string;
  email_address?: string;
}

export interface ClerkUserData {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  email_addresses?: ClerkEmailAddress[];
  primary_email_address_id?: string | null;
}

export interface ClerkOrganizationData {
  id?: string;
  name?: string | null;
}

export interface ClerkMembershipData {
  organization?: { id?: string };
  public_user_data?: { user_id?: string };
  role?: string;
}

function primaryEmail(data: ClerkUserData): string | null {
  const addresses = data.email_addresses ?? [];
  const primary = addresses.find((address) => address.id === data.primary_email_address_id);
  return primary?.email_address ?? addresses[0]?.email_address ?? null;
}

function fullName(data: ClerkUserData): string | null {
  const name = [data.first_name, data.last_name].filter(Boolean).join(' ').trim();
  return name.length > 0 ? name : null;
}

function membershipRole(role: string | undefined): 'owner' | 'manager' | 'agent' {
  if (role === 'org:admin') return 'manager';
  return 'agent';
}

async function upsertUser(client: Db, data: ClerkUserData): Promise<string | null> {
  if (!data.id) return null;
  const email = primaryEmail(data);
  const name = fullName(data);
  const result = await client.query<{ id: string }>(
    `insert into users (id, clerk_user_id, email, name)
     values ('u_' || gen_random_uuid(), $1, $2, $3)
     on conflict (clerk_user_id) do update
        set email = coalesce(excluded.email, users.email),
            name = coalesce(excluded.name, users.name),
            updated_at = now()
     returning id`,
    [data.id, email, name],
  );
  const userId = result.rows[0]?.id ?? null;
  if (userId && email) {
    // Claim any pending invitation addressed to this email address.
    await client.query(
      `update memberships m
          set user_id = $1, status = 'active', joined_at = now(), invite_token = null,
              invite_email = null, updated_at = now()
        where m.status = 'invited'
          and lower(m.invite_email) = lower($2)
          and m.brokerage_id is not null
          and not exists (
            select 1 from memberships existing
             where existing.brokerage_id = m.brokerage_id and existing.user_id = $1
          )`,
      [userId, email],
    );
  }
  return userId;
}

export async function handleClerkEvent(
  client: Db,
  type: string,
  data: unknown,
): Promise<void> {
  switch (type) {
    case 'user.created':
    case 'user.updated': {
      await upsertUser(client, data as ClerkUserData);
      return;
    }
    case 'user.deleted': {
      const payload = data as ClerkUserData;
      if (!payload.id) return;
      await client.query(
        `update users set deleted_at = now(), email = null, name = null, updated_at = now()
          where clerk_user_id = $1`,
        [payload.id],
      );
      await client.query(
        `update memberships set status = 'removed', updated_at = now()
          where user_id = (select id from users where clerk_user_id = $1) and status = 'active'`,
        [payload.id],
      );
      return;
    }
    case 'organization.created':
    case 'organization.updated': {
      const payload = data as ClerkOrganizationData;
      if (!payload.id) return;
      await client.query(
        `update brokerages set name = coalesce($2, name), updated_at = now()
          where clerk_org_id = $1`,
        [payload.id, payload.name ?? null],
      );
      return;
    }
    case 'organization.deleted': {
      const payload = data as ClerkOrganizationData;
      if (!payload.id) return;
      await client.query(
        `update brokerages set clerk_org_id = null, updated_at = now() where clerk_org_id = $1`,
        [payload.id],
      );
      return;
    }
    case 'organizationMembership.created':
    case 'organizationMembership.updated': {
      const payload = data as ClerkMembershipData;
      const orgId = payload.organization?.id;
      const clerkUserId = payload.public_user_data?.user_id;
      if (!orgId || !clerkUserId) return;
      // An existing user accepting an invitation takes over the pending row, so it
      // does not stay "invited" and keep using a seat.
      await client.query(
        `update memberships m
            set user_id = u.id, status = 'active', joined_at = now(), invite_token = null,
                invite_email = null, updated_at = now()
           from brokerages b, users u
          where m.brokerage_id = b.id and b.clerk_org_id = $1 and u.clerk_user_id = $2
            and m.status = 'invited' and lower(m.invite_email) = lower(u.email)
            and not exists (
              select 1 from memberships existing
               where existing.brokerage_id = b.id and existing.user_id = u.id
            )`,
        [orgId, clerkUserId],
      );
      await client.query(
        `insert into memberships (id, brokerage_id, user_id, role, status, joined_at)
         select 'mem_' || gen_random_uuid(), b.id, u.id, $3, 'active', now()
           from brokerages b, users u
          where b.clerk_org_id = $1 and u.clerk_user_id = $2
         on conflict (brokerage_id, user_id) do update
            set role = case when memberships.role = 'owner' then 'owner' else excluded.role end,
                status = 'active',
                updated_at = now()`,
        [orgId, clerkUserId, membershipRole(payload.role)],
      );
      // A re-invited former member already had a row; drop the leftover invitation.
      await client.query(
        `delete from memberships m using brokerages b, users u
          where m.brokerage_id = b.id and b.clerk_org_id = $1 and u.clerk_user_id = $2
            and m.status = 'invited' and lower(m.invite_email) = lower(u.email)`,
        [orgId, clerkUserId],
      );
      return;
    }
    case 'organizationMembership.deleted': {
      const payload = data as ClerkMembershipData;
      const orgId = payload.organization?.id;
      const clerkUserId = payload.public_user_data?.user_id;
      if (!orgId || !clerkUserId) return;
      await client.query(
        `update memberships m
            set status = 'removed', updated_at = now()
           from brokerages b, users u
          where m.brokerage_id = b.id and m.user_id = u.id
            and b.clerk_org_id = $1 and u.clerk_user_id = $2
            and m.status = 'active'
            and not (
              m.role = 'owner'
              and (select count(*) from memberships owners
                    where owners.brokerage_id = m.brokerage_id
                      and owners.role = 'owner' and owners.status = 'active') <= 1
            )`,
        [orgId, clerkUserId],
      );
      return;
    }
    default:
      // Unhandled event types are acknowledged so the provider stops retrying them.
      return;
  }
}
