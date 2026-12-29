import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireTenant, requireRole } from '../auth/clerk.js';
import { env } from '../config/env.js';
import { pool, queryOne } from '../db/pool.js';
import { conflict, setupRequired, validationFailed } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { recordAudit } from '../services/audit.js';
import { getPaymentProvider } from '../services/payments.js';
import { ensureSubscription } from '../services/subscriptions.js';

const checkoutSchema = z.object({
  planCode: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/i, 'Use a plan code such as starter')
    .optional(),
});

function frontendUrl(path: string): string {
  const origin = env.frontendOrigins[0] ?? 'http://localhost:3000';
  return `${origin.replace(/\/$/, '')}${path}`;
}

export default async function billingRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.post(
    '/checkout',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request): Promise<{ url: string }> => {
      const membership = requireTenant(request);
      const body = checkoutSchema.parse(request.body ?? {});
      const provider = getPaymentProvider();
      if (!provider) throw setupRequired('Billing (Stripe)');

      const subscription = await ensureSubscription(pool, membership.brokerageId);
      const planCode = body.planCode ?? subscription.plan_code;
      const plan = await queryOne<{ code: string }>('select code from plans where code = $1', [
        planCode,
      ]);
      if (!plan) throw validationFailed('Unknown plan.');
      const user = await queryOne<{ email: string | null }>('select email from users where id = $1', [
        membership.userId,
      ]);

      const session = await provider.createCheckout({
        brokerageId: membership.brokerageId,
        planCode,
        customerEmail: user?.email ?? null,
        providerCustomerId: subscription.provider_customer_id,
        successUrl: frontendUrl('/billing?checkout=success'),
        cancelUrl: frontendUrl('/billing?checkout=cancelled'),
      });
      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'billing.checkout_started',
        targetType: 'subscription',
        targetId: subscription.id,
        metadata: { planCode },
      });
      return session;
    },
  );

  app.post(
    '/portal',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request): Promise<{ url: string }> => {
      const membership = requireTenant(request);
      const provider = getPaymentProvider();
      if (!provider) throw setupRequired('Billing (Stripe)');

      const subscription = await ensureSubscription(pool, membership.brokerageId);
      if (!subscription.provider_customer_id) {
        throw conflict('No billing account yet. Start a subscription first.');
      }
      const session = await provider.createPortal({
        providerCustomerId: subscription.provider_customer_id,
        returnUrl: frontendUrl('/billing'),
      });
      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'billing.portal_opened',
        targetType: 'subscription',
        targetId: subscription.id,
      });
      return session;
    },
  );
}
