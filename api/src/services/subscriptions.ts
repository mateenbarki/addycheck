import { newId } from '../db/ids.js';
import type { Db } from '../db/pool.js';
import type { PlanSummary } from '../types.js';

export const DEFAULT_PLAN_CODE = 'starter';

export interface SubscriptionRow {
  id: string;
  brokerage_id: string;
  plan_id: string;
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'incomplete';
  period_start: string | Date;
  period_end: string | Date;
  provider: string | null;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  plan_code: string;
  plan_name: string;
  price_monthly: string | number;
  currency: string;
  check_limit: number;
  seat_limit: number;
  video_max_seconds: number;
  history_days: number;
}

const SUBSCRIPTION_SELECT = `
  select s.id, s.brokerage_id, s.plan_id, s.status, s.period_start, s.period_end,
         s.provider, s.provider_customer_id, s.provider_subscription_id,
         p.code as plan_code, p.name as plan_name, p.price_monthly, p.currency,
         p.check_limit, p.seat_limit, p.video_max_seconds, p.history_days
    from subscriptions s
    join plans p on p.id = s.plan_id`;

/** Billing periods are calendar months in UTC; the provider webhook may move them. */
export function currentPeriod(now: Date = new Date()): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

export async function findSubscription(db: Db, brokerageId: string): Promise<SubscriptionRow | null> {
  const result = await db.query<SubscriptionRow>(`${SUBSCRIPTION_SELECT} where s.brokerage_id = $1`, [
    brokerageId,
  ]);
  return result.rows[0] ?? null;
}

/**
 * Every brokerage has exactly one subscription row. New brokerages start on the default
 * plan for the current period; billing webhooks replace that when a payment succeeds.
 */
export async function ensureSubscription(db: Db, brokerageId: string): Promise<SubscriptionRow> {
  const existing = await findSubscription(db, brokerageId);
  if (existing) return existing;
  const period = currentPeriod();
  await db.query(
    `insert into subscriptions (id, brokerage_id, plan_id, status, period_start, period_end)
     select $1, $2, p.id, 'active', $3, $4 from plans p where p.code = $5
     on conflict (brokerage_id) do nothing`,
    [newId('sub'), brokerageId, period.start, period.end, DEFAULT_PLAN_CODE],
  );
  const created = await findSubscription(db, brokerageId);
  if (!created) throw new Error('no plan configured: cannot create a subscription');
  return created;
}

/** Locks the brokerage's subscription row so quota checks are serialised per tenant. */
export async function lockSubscription(db: Db, brokerageId: string): Promise<SubscriptionRow> {
  await ensureSubscription(db, brokerageId);
  const result = await db.query<SubscriptionRow>(
    `${SUBSCRIPTION_SELECT} where s.brokerage_id = $1 for update of s`,
    [brokerageId],
  );
  const row = result.rows[0];
  if (!row) throw new Error('subscription row disappeared while locking');
  return row;
}

export function planSummary(row: SubscriptionRow): PlanSummary {
  return {
    name: row.plan_name,
    priceMonthly: Number(row.price_monthly),
    checkLimit: row.check_limit,
    seatLimit: row.seat_limit,
    videoMaxSeconds: row.video_max_seconds,
    historyDays: row.history_days,
  };
}

export interface ProviderSubscriptionUpdate {
  brokerageId: string;
  planCode: string | null;
  status: SubscriptionRow['status'];
  periodStart: Date | null;
  periodEnd: Date | null;
  provider: string;
  providerCustomerId: string | null;
  providerSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean;
}

/**
 * Applies provider state to the single subscription row. Idempotent: replaying the same
 * event writes the same values. Unknown plan codes keep the current plan.
 */
export async function applyProviderSubscription(
  db: Db,
  update: ProviderSubscriptionUpdate,
): Promise<void> {
  await ensureSubscription(db, update.brokerageId);
  await db.query(
    `update subscriptions s
        set plan_id = coalesce((select p.id from plans p where p.code = $2), s.plan_id),
            status = $3,
            period_start = coalesce($4, s.period_start),
            period_end = coalesce($5, s.period_end),
            provider = $6,
            provider_customer_id = coalesce($7, s.provider_customer_id),
            provider_subscription_id = coalesce($8, s.provider_subscription_id),
            cancel_at_period_end = $9,
            updated_at = now()
      where s.brokerage_id = $1`,
    [
      update.brokerageId,
      update.planCode,
      update.status,
      update.periodStart,
      update.periodEnd,
      update.provider,
      update.providerCustomerId,
      update.providerSubscriptionId,
      update.cancelAtPeriodEnd,
    ],
  );
}
