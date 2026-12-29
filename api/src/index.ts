import { buildApp } from './http/app.js';
import { env } from './config/env.js';
import { closePool } from './db/pool.js';

async function main(): Promise<void> {
  const app = await buildApp();

  const missing: string[] = [];
  if (!env.databaseUrl) missing.push('DATABASE_URL');
  if (!env.clerkSecretKey) missing.push('CLERK_SECRET_KEY');
  if (!env.clerkWebhookSecret) missing.push('CLERK_WEBHOOK_SECRET');
  if (!env.storage) missing.push('R2_*');
  if (!env.geminiApiKey) missing.push('GEMINI_API_KEY');
  if (!env.paymentProvider || !env.stripeSecretKey) missing.push('STRIPE_*');
  if (env.frontendOrigins.length === 0) missing.push('FRONTEND_ORIGINS');
  if (missing.length > 0) {
    // Names only: never log values.
    app.log.warn(`missing configuration: ${missing.join(', ')} (routes needing them return 503)`);
  }

  const shutdown = (signal: string): void => {
    app.log.info(`received ${signal}, shutting down`);
    void (async () => {
      try {
        await app.close();
        await closePool();
        process.exit(0);
      } catch (error) {
        app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      }
    })();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  await app.listen({ port: env.port, host: '0.0.0.0' });
}

main().catch((error: unknown) => {
  console.error(`[api] failed to start: ${(error as Error).message}`);
  process.exitCode = 1;
});
