import type Stripe from 'stripe';

import type { Db } from '../db/pool.js';
import {
  applyProviderSubscription,
  currentPeriod,
  type SubscriptionRow,
} from './subscriptions.js';

/**
 * Payment provider webhook side effects. Idempotent by provider event id (claimed by the
 * caller) and by provider subscription/customer id, so replays converge on the same state.
 */

type SubscriptionStatus = SubscriptionRow['status'];

function mapStatus(status: string | undefined): SubscriptionStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'incomplete';
  }
}

function expandableId(
  value: string | { id: string } | null | undefined,
): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof value.id === 'string') return value.id;
  return null;
}

function unixSecondsToDate(value: unknown): Date | null {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000) : null;
}

async function resolveBrokerageId(
  client: Db,
  candidates: {
    brokerageId: string | null;
    providerCustomerId: string | null;
    providerSubscriptionId: string | null;
  },
): Promise<string | null> {
  if (candidates.brokerageId) {
    const exists = await client.query<{ id: string }>(
      'select id from brokerages where id = $1',
      [candidates.brokerageId],
    );
    if (exists.rows[0]) return exists.rows[0].id;
  }
  if (!candidates.providerCustomerId && !candidates.providerSubscriptionId) return null;
  const row = await client.query<{ brokerage_id: string }>(
    `select brokerage_id from subscriptions
      where ($1::text is not null and provider_subscription_id = $1)
         or ($2::text is not null and provider_customer_id = $2)
      limit 1`,
    [candidates.providerSubscriptionId, candidates.providerCustomerId],
  );
  return row.rows[0]?.brokerage_id ?? null;
}

export async function handlePaymentEvent(client: Db, event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const providerCustomerId = expandableId(session.customer);
      const providerSubscriptionId = expandableId(session.subscription);
      const brokerageId = await resolveBrokerageId(client, {
        brokerageId: session.client_reference_id ?? session.metadata?.['brokerageId'] ?? null,
        providerCustomerId,
        providerSubscriptionId,
      });
      if (!brokerageId) return;
      const period = currentPeriod();
      await applyProviderSubscription(client, {
        brokerageId,
        planCode: session.metadata?.['planCode'] ?? null,
        status: 'active',
        periodStart: period.start,
        periodEnd: period.end,
        provider: 'stripe',
        providerCustomerId,
        providerSubscriptionId,
        cancelAtPeriodEnd: false,
      });
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription;
      const providerCustomerId = expandableId(subscription.customer);
      const brokerageId = await resolveBrokerageId(client, {
        brokerageId: subscription.metadata?.['brokerageId'] ?? null,
        providerCustomerId,
        providerSubscriptionId: subscription.id,
      });
      if (!brokerageId) return;
      const raw = subscription as unknown as Record<string, unknown>;
      await applyProviderSubscription(client, {
        brokerageId,
        planCode: subscription.metadata?.['planCode'] ?? null,
        status:
          event.type === 'customer.subscription.deleted'
            ? 'canceled'
            : mapStatus(subscription.status),
        periodStart: unixSecondsToDate(raw['current_period_start']),
        periodEnd: unixSecondsToDate(raw['current_period_end']),
        provider: 'stripe',
        providerCustomerId,
        providerSubscriptionId: subscription.id,
        cancelAtPeriodEnd: subscription.cancel_at_period_end ?? false,
      });
      return;
    }
    default:
      // Other provider events (invoices, payment methods) do not change quota state.
      return;
  }
}
