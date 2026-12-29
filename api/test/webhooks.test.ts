import type { Pool } from 'pg';
import { Webhook } from 'svix';
import { afterEach, describe, expect, it, vi } from 'vitest';

const SECRET = vi.hoisted(() => {
  // Must be set before ../src/config/env.js is imported: the env snapshot is read at load time.
  const secret = `whsec_${Buffer.from('addycheck-test-webhook-key').toString('base64')}`;
  process.env['CLERK_WEBHOOK_SECRET'] = secret;
  return secret;
});

import { setPool } from '../src/db/pool.js';
import { buildApp } from '../src/http/app.js';
import { createFakeDb, type FakeDb } from './support/fake-pool.js';

function install(claimed: boolean): FakeDb {
  const db = createFakeDb((sql) =>
    /insert into audit_log/.test(sql) ? { rows: claimed ? [{ id: 'al_1' }] : [] } : { rows: [] },
  );
  setPool(db as unknown as Pool);
  return db;
}

async function deliver(body: string, headers: Record<string, string>) {
  const app = await buildApp({ logger: false });
  try {
    return await app.inject({
      method: 'POST',
      url: '/webhooks/clerk',
      headers: { 'content-type': 'application/json', ...headers },
      payload: body,
    });
  } finally {
    await app.close();
  }
}

function signed(body: string): Record<string, string> {
  const at = new Date();
  return {
    'svix-id': 'msg_1',
    'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
    'svix-signature': new Webhook(SECRET).sign('msg_1', at, body),
  };
}

const userCreated = JSON.stringify({ type: 'user.created', data: { id: 'clerk_new' } });

afterEach(() => setPool(null));

describe('POST /webhooks/clerk', () => {
  it('rejects a missing or forged signature without touching the database', async () => {
    const db = install(true);
    const missing = await deliver(userCreated, {});
    const forged = await deliver(userCreated, { ...signed(userCreated), 'svix-signature': 'v1,forged' });

    expect(missing.statusCode).toBe(400);
    expect(forged.statusCode).toBe(400);
    expect(db.queries).toHaveLength(0);
  });

  it('applies a new event once', async () => {
    const db = install(true);
    const response = await deliver(userCreated, signed(userCreated));

    expect(response.statusCode).toBe(200);
    expect(db.count(/insert into users/)).toBe(1);
  });

  it('ignores a redelivered event', async () => {
    const db = install(false);
    const response = await deliver(userCreated, signed(userCreated));

    expect(response.statusCode).toBe(200);
    expect(db.count(/insert into users/)).toBe(0);
  });

  it('claims a pending invitation when an existing user joins the organisation', async () => {
    const db = install(true);
    const body = JSON.stringify({
      type: 'organizationMembership.created',
      data: { organization: { id: 'org_1' }, public_user_data: { user_id: 'clerk_1' }, role: 'org:member' },
    });
    const response = await deliver(body, signed(body));

    expect(response.statusCode).toBe(200);
    expect(db.count(/update memberships m[\s\S]*invite_email/)).toBe(1);
  });
});
