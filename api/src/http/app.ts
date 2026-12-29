import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type preHandlerHookHandler } from 'fastify';

import { requireAuth } from '../auth/clerk.js';
import { env } from '../config/env.js';
import adminRoutes from '../routes/admin.js';
import billingRoutes from '../routes/billing.js';
import brokerageRoutes from '../routes/brokerages.js';
import dashboardRoutes from '../routes/dashboard.js';
import inspectionActionRoutes from '../routes/inspection-actions.js';
import inspectionDetailRoutes from '../routes/inspection-detail.js';
import inspectionRoutes from '../routes/inspections.js';
import meRoutes from '../routes/me.js';
import settingsRoutes from '../routes/settings.js';
import teamRoutes from '../routes/team.js';
import uploadRoutes from '../routes/uploads.js';
import webhookRoutes from '../routes/webhooks.js';
import { ApiError, rateLimited, registerErrorHandler } from './errors.js';
import type { AuthedRouteOptions } from './route-options.js';

export interface BuildAppOptions {
  logger?: boolean | Record<string, unknown>;
  /** Tests inject a fake session; production always uses Clerk's requireAuth. */
  auth?: preHandlerHookHandler;
  rateLimitMax?: number;
}

const REDACTED_HEADERS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["stripe-signature"]',
  'req.headers["svix-signature"]',
];

function defaultLogger(): Record<string, unknown> {
  return {
    level: env.isProduction ? 'info' : 'debug',
    redact: { paths: REDACTED_HEADERS, censor: '[redacted]' },
  };
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? defaultLogger(),
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  app.decorateRequest('auth', null);
  app.decorateRequest('membership', null);

  // Raw body is kept for webhook signature verification only.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (request, body, done) => {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
      request.rawBody = buffer;
      if (buffer.length === 0) {
        done(null, undefined);
        return;
      }
      try {
        done(null, JSON.parse(buffer.toString('utf8')) as unknown);
      } catch {
        done(new ApiError('validation_failed', 'Malformed JSON body.', 400));
      }
    },
  );

  registerErrorHandler(app);

  await app.register(cors, {
    origin: env.frontendOrigins.length > 0 ? env.frontendOrigins : false,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(rateLimit, {
    global: true,
    max: options.rateLimitMax ?? env.rateLimit.max,
    timeWindow: env.rateLimit.window,
    // Providers retry webhooks on their own schedule and sign every request.
    allowList: (request) => request.url.startsWith('/webhooks/'),
    // The plugin throws this value, so it must be an error the handler recognises.
    errorResponseBuilder: () => rateLimited(),
  });

  app.get('/healthz', async () => ({ status: 'ok' }));

  const authed: AuthedRouteOptions = { auth: options.auth ?? requireAuth };
  await app.register(meRoutes, { prefix: '/me', ...authed });
  await app.register(dashboardRoutes, { prefix: '/dashboard', ...authed });
  await app.register(uploadRoutes, { prefix: '/uploads', ...authed });
  await app.register(inspectionRoutes, { prefix: '/inspections', ...authed });
  await app.register(inspectionDetailRoutes, { prefix: '/inspections', ...authed });
  await app.register(inspectionActionRoutes, { prefix: '/inspections', ...authed });
  await app.register(teamRoutes, { prefix: '/team', ...authed });
  await app.register(settingsRoutes, { prefix: '/settings', ...authed });
  await app.register(billingRoutes, { prefix: '/billing', ...authed });
  await app.register(adminRoutes, { prefix: '/admin', ...authed });
  await app.register(brokerageRoutes, { prefix: '/brokerages', ...authed });
  await app.register(webhookRoutes, { prefix: '/webhooks', ...authed });

  return app;
}
