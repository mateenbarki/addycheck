import { describe, expect, it } from 'vitest';

import { ApiError } from '../src/http/errors.js';
import {
  confirmQuota,
  getSeatUsage,
  getUsage,
  releaseQuota,
  reserveQuota,
} from '../src/services/quota.js';
import { createFakeDb, type FakeDb } from './support/fake-pool.js';

const SUBSCRIPTION = {
  id: 'sub_1',
  brokerage_id: 'br_1',
  plan_id: 'plan_starter',
  status: 'active',
  period_start: '2026-12-01T00:00:00.000Z',
  period_end: '2027-01-01T00:00:00.000Z',
  provider: null,
  provider_customer_id: null,
  provider_subscription_id: null,
  plan_code: 'starter',
  plan_name: 'Starter',
  price_monthly: '199.00',
  currency: 'AED',
  check_limit: 3,
  seat_limit: 3,
  video_max_seconds: 60,
  history_days: 90,
};

interface State {
  used: number;
  seatsUsed: number;
  settlementRowCounts: number[];
}

function quotaDb(state: State): FakeDb {
  return createFakeDb((sql) => {
    if (/from subscriptions s/i.test(sql)) return { rows: [SUBSCRIPTION] };
    if (/insert into subscriptions/i.test(sql)) return { rows: [] };
    if (/count\(\*\)::text as used\s+from memberships/i.test(sql)) {
      return { rows: [{ used: String(state.seatsUsed) }] };
    }
    if (/from usage_ledger l/i.test(sql)) return { rows: [{ used: String(state.used) }] };
    if (/select count\(\*\)::text as used from usage_ledger where inspection_id/i.test(sql)) {
      return { rows: [{ used: '0' }] };
    }
    if (/insert into usage_ledger/i.test(sql)) {
      if (/on conflict/i.test(sql)) {
        const rowCount = state.settlementRowCounts.shift() ?? 0;
        return { rows: rowCount === 1 ? [{ id: 'ul_new' }] : [], rowCount };
      }
      return { rows: [], rowCount: 1 };
    }
    return { rows: [] };
  });
}

describe('getUsage', () => {
  it('reports the current period usage against the plan limit', async () => {
    const db = quotaDb({ used: 1, seatsUsed: 1, settlementRowCounts: [] });
    const usage = await getUsage(db, 'br_1');

    expect(usage).toEqual({
      used: 1,
      limit: 3,
      percent: 33,
      resetsAt: '2027-01-01T00:00:00.000Z',
      planName: 'Starter',
    });
  });

  it('counts only reservations that were not released', async () => {
    const db = quotaDb({ used: 2, seatsUsed: 1, settlementRowCounts: [] });
    await getUsage(db, 'br_1');

    const counted = db.matching(/from usage_ledger l/i)[0] ?? '';
    expect(counted).toContain("kind = 'reserve'");
    expect(counted).toContain("kind = 'release'");
    expect(db.paramsFor(/from usage_ledger l/i)[0]).toBe('br_1');
  });
});

describe('reserveQuota', () => {
  it('rejects with 409 quota_exceeded at the limit and writes nothing', async () => {
    const db = quotaDb({ used: 3, seatsUsed: 1, settlementRowCounts: [] });

    await expect(
      reserveQuota(db, { brokerageId: 'br_1', inspectionId: 'ins_1', idempotencyKey: 'key-1' }),
    ).rejects.toMatchObject({ code: 'quota_exceeded', status: 409 });

    expect(db.count(/insert into usage_ledger/i)).toBe(0);
  });

  it('locks the subscription row before counting', async () => {
    const db = quotaDb({ used: 0, seatsUsed: 1, settlementRowCounts: [] });
    await reserveQuota(db, { brokerageId: 'br_1', inspectionId: 'ins_1', idempotencyKey: 'key-1' });

    const lock = db.matching(/from subscriptions s/i).find((sql) => /for update/i.test(sql));
    expect(lock).toBeDefined();
    expect(db.queries.findIndex((entry) => /for update/i.test(entry.sql))).toBeLessThan(
      db.queries.findIndex((entry) => /insert into usage_ledger/i.test(entry.sql)),
    );
  });

  it('inserts a reserve row tied to the inspection and the client idempotency key', async () => {
    const db = quotaDb({ used: 0, seatsUsed: 1, settlementRowCounts: [] });
    const reservation = await reserveQuota(db, {
      brokerageId: 'br_1',
      inspectionId: 'ins_1',
      idempotencyKey: 'key-1',
    });

    const params = db.paramsFor(/insert into usage_ledger/i);
    expect(params).toContain('br_1');
    expect(params).toContain('ins_1');
    expect(params).toContain('reserve:key-1');
    expect(reservation.used).toBe(1);
    expect(reservation.limit).toBe(3);
  });

  it('uses a distinct ledger key when the same inspection is retried', async () => {
    const db = createFakeDb((sql) => {
      if (/from subscriptions s/i.test(sql)) return { rows: [SUBSCRIPTION] };
      if (/from usage_ledger l/i.test(sql)) return { rows: [{ used: '1' }] };
      if (/select count\(\*\)::text as used from usage_ledger where inspection_id/i.test(sql)) {
        return { rows: [{ used: '1' }] };
      }
      return { rows: [] };
    });

    await reserveQuota(db, { brokerageId: 'br_1', inspectionId: 'ins_1', idempotencyKey: 'key-1' });
    expect(db.paramsFor(/insert into usage_ledger/i)).toContain('reserve:key-1:retry:1');
  });
});

describe('confirmQuota / releaseQuota', () => {
  it('confirms once per inspection and ignores the replay', async () => {
    const db = quotaDb({ used: 1, seatsUsed: 1, settlementRowCounts: [1, 0] });

    await expect(confirmQuota('ins_1', db)).resolves.toBeUndefined();
    await expect(confirmQuota('ins_1', db)).resolves.toBeUndefined();

    const settlements = db.matching(/insert into usage_ledger/i);
    expect(settlements).toHaveLength(2);
    expect(settlements[0]).toContain("where kind = 'confirm' do nothing");
    expect(db.paramsFor(/insert into usage_ledger/i)).toContain('confirm');
  });

  it('releases with the release kind so the check returns to the pool', async () => {
    const db = quotaDb({ used: 1, seatsUsed: 1, settlementRowCounts: [1] });
    await releaseQuota('ins_1', db);

    const sql = db.matching(/insert into usage_ledger/i)[0] ?? '';
    expect(sql).toContain("where kind = 'release' do nothing");
    expect(sql).toContain("done.kind in ('confirm', 'release')");
    expect(db.paramsFor(/insert into usage_ledger/i)).toContain('release');
  });

  it('does not settle an inspection that never reserved a check', async () => {
    const db = quotaDb({ used: 0, seatsUsed: 1, settlementRowCounts: [0] });
    await confirmQuota('ins_unknown', db);

    // The insert ... select finds no reserve row, so no settlement is written.
    expect(db.paramsFor(/insert into usage_ledger/i)).toContain('ins_unknown');
    expect(db.matching(/insert into usage_ledger/i)[0]).toContain('from usage_ledger l');
  });

  it('surfaces a quota error as an ApiError with a client-safe body', async () => {
    const db = quotaDb({ used: 3, seatsUsed: 1, settlementRowCounts: [] });
    try {
      await reserveQuota(db, { brokerageId: 'br_1', inspectionId: 'ins_1', idempotencyKey: 'k' });
      expect.unreachable('reserveQuota should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).toBody()).toEqual({
        error: { code: 'quota_exceeded', message: 'No checks left in this billing period.' },
      });
    }
  });
});

describe('getSeatUsage', () => {
  it('counts active members plus pending invitations against the plan seat limit', async () => {
    const db = quotaDb({ used: 0, seatsUsed: 3, settlementRowCounts: [] });
    const seats = await getSeatUsage(db, 'br_1');

    expect(seats).toEqual({ used: 3, limit: 3 });
    const sql = db.matching(/from memberships/i)[0] ?? '';
    expect(sql).toContain("status = 'invited'");
    expect(sql).toContain('expires_at > now()');
  });
});
