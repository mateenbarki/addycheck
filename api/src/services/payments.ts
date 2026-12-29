import Stripe from 'stripe';

import { env } from '../config/env.js';
import { ApiError, setupRequired } from '../http/errors.js';

/**
 * Payment provider boundary. Billing routes only know this interface, so a second
 * provider can be added without touching the routes.
 */

export interface CheckoutInput {
  brokerageId: string;
  planCode: string;
  customerEmail: string | null;
  providerCustomerId: string | null;
  successUrl: string;
  cancelUrl: string;
}

export interface PortalInput {
  providerCustomerId: string;
  returnUrl: string;
}

export interface PaymentProvider {
  createCheckout(input: CheckoutInput): Promise<{ url: string }>;
  createPortal(input: PortalInput): Promise<{ url: string }>;
}

let cachedStripe: Stripe | null = null;

export function stripeClient(): Stripe | null {
  if (!env.stripeSecretKey) return null;
  if (!cachedStripe) cachedStripe = new Stripe(env.stripeSecretKey);
  return cachedStripe;
}

export class StripePaymentProvider implements PaymentProvider {
  constructor(private readonly stripe: Stripe) {}

  async createCheckout(input: CheckoutInput): Promise<{ url: string }> {
    const priceId = env.stripePriceIds[input.planCode];
    if (!priceId) throw setupRequired(`Stripe price for the ${input.planCode} plan`);
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      client_reference_id: input.brokerageId,
      customer: input.providerCustomerId ?? undefined,
      customer_email: input.providerCustomerId ? undefined : (input.customerEmail ?? undefined),
      allow_promotion_codes: true,
      metadata: { brokerageId: input.brokerageId, planCode: input.planCode },
      subscription_data: { metadata: { brokerageId: input.brokerageId, planCode: input.planCode } },
    });
    if (!session.url) throw new Error('payment provider did not return a checkout url');
    return { url: session.url };
  }

  async createPortal(input: PortalInput): Promise<{ url: string }> {
    const session = await this.stripe.billingPortal.sessions.create({
      customer: input.providerCustomerId,
      return_url: input.returnUrl,
    });
    return { url: session.url };
  }
}

/** null when billing is not configured; routes then answer 503 setup_required. */
export function getPaymentProvider(): PaymentProvider | null {
  if (env.paymentProvider !== 'stripe') return null;
  const stripe = stripeClient();
  if (!stripe) return null;
  return new StripePaymentProvider(stripe);
}

/**
 * Verifies the provider signature over the raw body. Forged or missing signatures are a
 * 400 and produce no side effects.
 */
export function constructStripeEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
  const secret = env.stripeWebhookSecret;
  const stripe = stripeClient();
  if (!secret || !stripe) throw setupRequired('Stripe webhooks');
  if (signature.length === 0) {
    throw new ApiError('validation_failed', 'Missing webhook signature.', 400);
  }
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new ApiError('validation_failed', 'Invalid webhook signature.', 400);
  }
}
