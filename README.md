# Addycheck

Pre-publication compliance checking for Dubai real estate advertisements.

Addycheck lets a brokerage upload a finished ad, inspect it, review evidence-backed
findings and record a manager decision. It is an automated pre-publication aid. It is
not official DLD certification or legal advice and does not guarantee compliance.

## Repository layout

```
web/    React + Vite + TypeScript + Tailwind single-page app (Cloudflare Pages, dist/)
api/    Fastify + TypeScript API, PostgreSQL migrations, pg-boss worker (Northflank)
docs/   API contract shared by both halves
```

## Frontend (web)

```bash
cd web
npm ci
cp .env.example .env      # fill in VITE_CLERK_PUBLISHABLE_KEY and VITE_API_BASE_URL
npm run dev               # http://localhost:3000
npm run build             # -> dist/
```

Deploy to Cloudflare Pages: build command `npm run build`, output directory `dist`,
project root `web`. `web/public/_redirects` provides the SPA route fallback.

Frontend environment variables — no secrets ever:

| Name | Purpose |
| --- | --- |
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk React SDK. Without it the app shows "Setup required". |
| `VITE_API_BASE_URL` | Base URL of the Addycheck API. Without it the app shows "Setup required". |
| `VITE_DEMO_MODE` | `true` renders sample data behind a visible "Sample data" banner. Off unless set to exactly `true`. |

With `VITE_DEMO_MODE=true` and no Clerk key the app runs a local sample session so the
interface can be reviewed. Sample inspections are clearly labelled and are never
produced by the API.

## Backend (api)

```bash
cd api
npm ci
cp .env.example .env
npm run migrate           # applies api/migrations/*.sql
npm run seed:rules        # inserts the draft rules for human review
npm run dev               # API on :8080
npm run worker            # pg-boss worker (same image as the API)
npm test
```

See `api/README.md` for deployment (Northflank services, cron, R2, Clerk and payment
webhooks) and `docs/api-contract.md` for the request/response shapes the frontend uses.

## Product rules enforced in code

- Every tenant query is filtered by `brokerage_id`; roles come from our database, never
  from the request body.
- Findings require evidence and an active rule version, otherwise they are dropped.
- Low confidence can never produce High Risk. A missing required check, or no active
  rule, can never produce No Issues Detected. External-verification rules are always
  reported as not completed.
- Missing configuration produces `setup_required`; nothing is ever fabricated.
