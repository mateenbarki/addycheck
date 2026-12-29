import { newId } from '../db/ids.js';
import { pool, type Db } from '../db/pool.js';
import { quotaExceeded } from '../http/errors.js';
import type { UsageSummary } from '../types.js';
import { ensureSubscription, lockSubscription, type SubscriptionRow } from './subscriptions.js';

/**
 * Check quota. One `usage_ledger` row per reservation, confirmation and release.
 *
 * The ledger is append-only. A check counts as used while its inspection holds a `reserve`
 * row and no `release` row in the current period. `confirm` is the pipeline's success
 * signal and `release` is its failure signal; both are idempotent per inspection id.
 */

export interface ReserveQuotaInput {
  brokerageId: string;
  inspectionId: string;
  /** The client Idempotency-Key of the request that creates the inspection. */
  idempotencyKey: string;
}

export interface QuotaReservation {
  ledgerId: string;
  used: number;
  limit: number;
  resetsAt: string;
}

interface CountRow {
  used: string;
}

interface IdRow {
  id: string;
}

async function countUsedChecks(db: Db, subscription: SubscriptionRow): Promise<number> {
  const result = await db.query<CountRow>(
    `select count(*)::text as used
       from usage_ledger l
      where l.brokerage_id = $1
        and l.kind = 'reserve'
        and l.created_at >= $2
        and l.created_at < $3
        and not exists (
          select 1 from usage_ledger r where r.inspection_id = l.inspection_id and r.kind = 'release'
        )`,
    [subscription.brokerage_id, subscription.period_start, subscription.period_end],
  );
  return Number(result.rows[0]?.used ?? '0');
}

/**
 * Must be called inside the same transaction that creates the inspection: it locks the
 * subscription row, re-counts the period and throws 409 quota_exceeded at the limit, so
 * two concurrent requests can never both take the last check.
 */
export async function reserveQuota(
  client: Db,
  input: ReserveQuotaInput,
): Promise<QuotaReservation> {
  const subscription = await lockSubscription(client, input.brokerageId);
  const used = await countUsedChecks(client, subscription);
  if (used >= subscription.check_limit) throw quotaExceeded();

  const previous = await client.query<CountRow>(
    `select count(*)::text as used from usage_ledger where inspection_id = $1 and kind = 'reserve'`,
    [input.inspectionId],
  );
  const attempt = Number(previous.rows[0]?.used ?? '0');
  const ledgerKey =
    attempt === 0
      ? `reserve:${input.idempotencyKey}`
      : `reserve:${input.idempotencyKey}:retry:${attempt}`;

  const ledgerId = newId('ul');
  await client.query(
    `insert into usage_ledger
       (id, brokerage_id, inspection_id, kind, checks, period_start, period_end, idempotency_key)
     values ($1, $2, $3, 'reserve', 1, $4, $5, $6)`,
    [
      ledgerId,
      input.brokerageId,
      input.inspectionId,
      subscription.period_start,
      subscription.period_end,
      ledgerKey,
    ],
  );

  return {
    ledgerId,
    used: used + 1,
    limit: subscription.check_limit,
    resetsAt: new Date(subscription.period_end).toISOString(),
  };
}

async function insertSettlement(
  client: Db,
  inspectionId: string,
  kind: 'confirm' | 'release',
): Promise<boolean> {
  // Copies the period from the reservation so the ledger stays self-describing.
  const result = await client.query<IdRow>(
    `insert into usage_ledger
       (id, brokerage_id, inspection_id, kind, checks, period_start, period_end, idempotency_key)
     select $1, l.brokerage_id, l.inspection_id, $2, 0, l.period_start, l.period_end, null
       from usage_ledger l
      where l.inspection_id = $3
        and l.kind = 'reserve'
        and not exists (
          select 1 from usage_ledger done
           where done.inspection_id = l.inspection_id and done.kind in ('confirm', 'release')
        )
      order by l.created_at desc
      limit 1
     on conflict (inspection_id) where kind = '${kind}' do nothing
     returning id`,
    [newId('ul'), kind, inspectionId],
  );
  return result.rowCount === 1;
}

/**
 * Marks a completed inspection as billed. Idempotent by inspection id: calling it twice
 * (or after a release) writes nothing. This is the function the pipeline calls on success.
 */
export async function confirmQuota(inspectionId: string, db: Db = pool): Promise<void> {
  await insertSettlement(db, inspectionId, 'confirm');
}

/**
 * Returns a reserved check to the pool after a system failure. Idempotent by inspection
 * id; the pipeline calls it when an inspection fails for a system reason.
 */
export async function releaseQuota(inspectionId: string, db: Db = pool): Promise<void> {
  await insertSettlement(db, inspectionId, 'release');
}

export async function getUsage(db: Db, brokerageId: string): Promise<UsageSummary> {
  const subscription = await ensureSubscription(db, brokerageId);
  const used = await countUsedChecks(db, subscription);
  const limit = subscription.check_limit;
  return {
    used,
    limit,
    percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100,
    resetsAt: new Date(subscription.period_end).toISOString(),
    planName: subscription.plan_name,
  };
}

export interface SeatUsage {
  used: number;
  limit: number;
}

/** Seats count active members plus invitations that have not expired or been accepted. */
export async function getSeatUsage(db: Db, brokerageId: string): Promise<SeatUsage> {
  const subscription = await ensureSubscription(db, brokerageId);
  const result = await db.query<CountRow>(
    `select count(*)::text as used
       from memberships
      where brokerage_id = $1
        and (
          status = 'active'
          or (status = 'invited' and (expires_at is null or expires_at > now()))
        )`,
    [brokerageId],
  );
  return { used: Number(result.rows[0]?.used ?? '0'), limit: subscription.seat_limit };
}
