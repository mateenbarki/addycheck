import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Webhook } from 'svix';

import { env } from '../config/env.js';
import { withTransaction } from '../db/pool.js';
import { ApiError, setupRequired } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { claimWebhookEvent } from '../services/audit.js';
import { constructStripeEvent } from '../services/payments.js';
import { handleClerkEvent } from '../services/webhooks-clerk.js';
import { handlePaymentEvent } from '../services/webhooks-payments.js';

/**
 * Provider webhooks. Both routes verify the signature over the RAW body, claim the event id
 * for idempotency and only then touch tenant data. Forged or missing signatures are a 400
 * with no side effects, and nothing here is logged beyond the provider event id.
 */

interface ClerkWebhookPayload {
  type?: string;
  data?: unknown;
}

function rawBodyOrThrow(request: FastifyRequest): Buffer {
  const raw = request.rawBody;
  if (!raw || raw.length === 0) {
    throw new ApiError('validation_failed', 'Missing webhook body.', 400);
  }
  return raw;
}

function header(request: FastifyRequest, name: string): string | null {
  const value = request.headers[name];
  if (typeof value === 'string' && value.length > 0) return value;
  return null;
}

export default async function webhookRoutes(
  app: FastifyInstance,
  _opts: AuthedRouteOptions,
): Promise<void> {
  app.post('/clerk', async (request): Promise<{ received: true }> => {
    if (!env.clerkWebhookSecret) throw setupRequired('Clerk webhooks');
    const raw = rawBodyOrThrow(request);

    const id = header(request, 'svix-id');
    const timestamp = header(request, 'svix-timestamp');
    const signature = header(request, 'svix-signature');
    if (!id || !timestamp || !signature) {
      throw new ApiError('validation_failed', 'Missing webhook signature.', 400);
    }

    let payload: ClerkWebhookPayload;
    try {
      const webhook = new Webhook(env.clerkWebhookSecret);
      payload = webhook.verify(raw.toString('utf8'), {
        'svix-id': id,
        'svix-timestamp': timestamp,
        'svix-signature': signature,
      }) as ClerkWebhookPayload;
    } catch {
      throw new ApiError('validation_failed', 'Invalid webhook signature.', 400);
    }

    const type = typeof payload.type === 'string' ? payload.type : 'unknown';
    await withTransaction(async (client) => {
      const fresh = await claimWebhookEvent(client, { provider: 'clerk', eventId: id, eventType: type });
      if (!fresh) return;
      await handleClerkEvent(client, type, payload.data);
    });

    return { received: true };
  });

  app.post('/payments', async (request): Promise<{ received: true }> => {
    const raw = rawBodyOrThrow(request);
    const signature = header(request, 'stripe-signature');
    const event = constructStripeEvent(raw, signature ?? '');

    await withTransaction(async (client) => {
      const fresh = await claimWebhookEvent(client, {
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
      });
      if (!fresh) return;
      await handlePaymentEvent(client, event);
    });

    return { received: true };
  });
}
