# Addycheck API and worker

Fastify API plus a background worker, built from one image (`Dockerfile`).

## Deploy on Northflank

| Service | Command | Notes |
| --- | --- | --- |
| API | `node dist/index.js` | Port 8080, health check `GET /healthz` |
| Worker | `node dist/worker/index.js` | No port. Needs the same environment as the API |
| Migration job | `node dist/db/migrate.js` | Run before each release |
| Rule seed job | `node dist/seed/rules.js` | Run once. Inserts **draft** rules only |
| PostgreSQL | Northflank addon | Provides `DATABASE_URL` |

The retention job needs no separate cron service: the worker schedules it daily at 03:00
Asia/Dubai. It removes advertisement content older than 30 days for Starter brokerages
and keeps a minimal approval log.

## Environment

See `.env.example`. Without an integration's keys, the routes that need it answer
`503 setup_required`. `FRONTEND_ORIGINS` must list the exact frontend origins.

The worker also reads `WORKER_CONCURRENCY` (default 2) and `WORKER_DRAIN_JOBS_TABLE`
(default `true`; the API queues work in the `jobs` table, so leave it on).

## Cloudflare R2

The browser uploads files straight to R2, so the bucket needs this CORS policy
(replace the origin):

```json
[
  {
    "AllowedOrigins": ["https://app.example.com"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["etag"],
    "MaxAgeSeconds": 3600
  }
]
```

Keep the bucket private. The API hands out short-lived signed URLs.

## Webhooks

| Provider | URL | Secret | Events |
| --- | --- | --- | --- |
| Clerk | `/webhooks/clerk` | `CLERK_WEBHOOK_SECRET` | `user.*`, `organization.*`, `organizationMembership.*` |
| Stripe | `/webhooks/payments` | `STRIPE_WEBHOOK_SECRET` | `checkout.session.completed`, `customer.subscription.*` |

## Rules

Seeded rules are drafts. A platform administrator (`PLATFORM_ADMIN_EMAILS`) must add a
source, reviewer and review date before activating one. With no active rule, an
inspection can never come out as "No issues detected".

## Tests

```bash
npm test            # unit tests, no database needed
npm run typecheck
```
