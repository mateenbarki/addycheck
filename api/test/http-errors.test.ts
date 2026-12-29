import type { Pool } from 'pg';
import type { preHandlerHookHandler } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Must run before ../src/config/env.js is imported: the env snapshot is read at load time.
vi.hoisted(() => {
  process.env['CLERK_SECRET_KEY'] = 'sk_test_dummy';
  process.env['FRONTEND_ORIGINS'] = 'http://localhost:3000';
  delete process.env['R2_ACCESS_KEY_ID'];
  delete process.env['R2_SECRET_ACCESS_KEY'];
  delete process.env['R2_BUCKET'];
  delete process.env['R2_ACCOUNT_ID'];
});

import { setPool } from '../src/db/pool.js';
import { buildApp } from '../src/http/app.js';
import { createFakeDb, type FakeDb } from './support/fake-pool.js';

const fakeAuth: preHandlerHookHandler = async (request) => {
  request.auth = { clerkUserId: 'clerk_user_1', orgId: null, sessionId: 'sess_1' };
};

const MEMBERSHIP = {
  membership_id: 'mem_1',
  user_id: 'u_1',
  brokerage_id: 'br_1',
  role: 'agent',
};

function poolWith(handler: Parameters<typeof createFakeDb>[0]): FakeDb {
  const db = createFakeDb(handler);
  setPool(db as unknown as Pool);
  return db;
}

/** Membership lookup used by requireRole: an agent only satisfies the agent role list. */
function membershipHandler(sql: string, params: unknown[]) {
  if (/from memberships m/i.test(sql) && /clerk_user_id/i.test(sql)) {
    const roles = Array.isArray(params[1]) ? (params[1] as string[]) : [];
    // The seeded user is an agent: tenant reads pass, owner/manager actions do not.
    if (roles.includes('agent')) return { rows: [MEMBERSHIP] };
    return { rows: [] };
  }
  return { rows: [] };
}

describe('error envelope', () => {
  let close: (() => Promise<void>) | null = null;

  beforeEach(() => {
    close = null;
  });

  afterEach(async () => {
    if (close) await close();
    setPool(null);
  });

  it('answers 401 unauthorized without a bearer token', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false });
    close = () => app.close();

    const response = await app.inject({ method: 'GET', url: '/me' });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: 'unauthorized', message: 'Missing bearer token.' },
    });
  });

  it('answers 404 not_found for an unknown route', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false });
    close = () => app.close();

    const response = await app.inject({ method: 'GET', url: '/nope' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('answers 400 validation_failed for malformed JSON', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false });
    close = () => app.close();

    const response = await app.inject({
      method: 'POST',
      url: '/brokerages',
      headers: { 'content-type': 'application/json' },
      payload: '{"name":',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: { code: 'validation_failed', message: 'Malformed JSON body.' },
    });
  });

  it('answers 422 validation_failed with the offending field', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false, auth: fakeAuth });
    close = () => app.close();

    const response = await app.inject({ method: 'POST', url: '/brokerages', payload: {} });

    expect(response.statusCode).toBe(422);
    const body = response.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe('validation_failed');
    expect(body.error.message).toContain('name');
  });

  it('answers 403 forbidden when the role does not allow the action', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false, auth: fakeAuth });
    close = () => app.close();

    const response = await app.inject({
      method: 'POST',
      url: '/inspections/ins_1/approve',
      payload: { comment: 'Looks fine' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      error: {
        code: 'forbidden',
        message: 'You need a brokerage role for this action.',
      },
    });
  });

  it('answers 503 setup_required when storage is not configured', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false, auth: fakeAuth });
    close = () => app.close();

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      payload: { filename: 'ad.jpg', mimeType: 'image/jpeg', size: 4096 },
    });

    expect(response.statusCode).toBe(503);
    const body = response.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe('setup_required');
    expect(body.error.message).toContain('File storage');
  });

  it('answers 422 for an oversized upload', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false, auth: fakeAuth });
    close = () => app.close();

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      payload: { filename: 'ad.jpg', mimeType: 'image/jpeg', size: 21 * 1024 * 1024 },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: { code: 'validation_failed' } });
  });

  it('answers 422 for an unsupported file type', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false, auth: fakeAuth });
    close = () => app.close();

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      payload: { filename: 'ad.gif', mimeType: 'image/gif', size: 1000 },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: { code: 'validation_failed' } });
  });

  it('answers 429 rate_limited after the configured budget', async () => {
    poolWith(membershipHandler);
    const app = await buildApp({ logger: false, rateLimitMax: 1 });
    close = () => app.close();

    const first = await app.inject({ method: 'GET', url: '/healthz' });
    const second = await app.inject({ method: 'GET', url: '/healthz' });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({
      error: { code: 'rate_limited', message: 'Too many requests. Please slow down.' },
    });
  });

  it('never leaks internals on a 500', async () => {
    poolWith((sql) => {
      const membership = membershipHandler(sql, ['', ['owner', 'manager', 'agent']]);
      if (/from memberships m/i.test(sql)) return membership;
      throw new Error('relation "inspections" does not exist; password=hunter2');
    });
    const app = await buildApp({ logger: false, auth: fakeAuth });
    close = () => app.close();

    const response = await app.inject({ method: 'GET', url: '/dashboard' });

    expect(response.statusCode).toBe(500);
    const body = response.json() as { error: { code: string; message: string } };
    expect(body.error).toEqual({
      code: 'internal_error',
      message: 'Something went wrong. Please try again.',
    });
    expect(response.body).not.toContain('hunter2');
    expect(response.body).not.toContain('inspections');
    expect(response.body).not.toContain('stack');
  });
});
