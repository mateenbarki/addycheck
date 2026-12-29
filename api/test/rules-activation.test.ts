import { describe, expect, it } from 'vitest';

import { activationBlockers } from '../src/services/rule-model.js';
import { activateRule, createRule, retireRule, updateRuleDraft } from '../src/services/rules.js';
import { createFakeDb, type FakeDb } from './support/fake-pool.js';

const RULE_ROW = {
  id: 'r_1',
  code: 'QR-001',
  status: 'draft',
  active_version: null as number | null,
  updated_at: '2026-12-01T00:00:00.000Z',
  version: 1,
  title: 'QR code shown on real estate ads',
  description: 'Adverts carry a QR code.',
  authority: 'Dubai Land Department',
  source_url: 'https://dubailand.gov.ae/example',
  effective_date: null,
  last_reviewed: '2026-11-02',
  reviewer: 'Compliance',
  applicability: 'Every advert containing a QR code',
  detection_method: 'qr_decode',
  severity: 'medium',
  needs_external_verification: false,
};

function version(overrides: Record<string, unknown>) {
  return {
    id: 'rv_1',
    rule_id: 'r_1',
    version: 1,
    title: RULE_ROW.title,
    description: RULE_ROW.description,
    authority: RULE_ROW.authority,
    source_url: RULE_ROW.source_url,
    effective_date: null,
    last_reviewed: RULE_ROW.last_reviewed,
    reviewer: RULE_ROW.reviewer,
    applicability: RULE_ROW.applicability,
    detection_method: RULE_ROW.detection_method,
    severity: RULE_ROW.severity,
    needs_external_verification: false,
    status: 'draft',
    ...overrides,
  };
}

interface RulesState {
  rule: Record<string, unknown>;
  latest: Record<string, unknown>;
  readRow: Record<string, unknown>;
  existingCode?: boolean;
}

function rulesDb(state: RulesState): FakeDb {
  return createFakeDb((sql) => {
    if (/for update/i.test(sql) && /from rules/i.test(sql)) {
      if (!state.rule['id']) return { rows: [] };
      return {
        rows: [
          { id: state.rule['id'], code: state.rule['code'], active_version: state.rule['active_version'] },
        ],
      };
    }
    if (/select id from rules where code/i.test(sql)) {
      return { rows: state.existingCode ? [{ id: 'r_existing' }] : [] };
    }
    if (/select \* from rule_versions where rule_id = \$1 order by version desc limit 1/i.test(sql)) {
      return { rows: [state.latest] };
    }
    if (/join rule_versions v on v\.rule_id = r\.id/i.test(sql)) return { rows: [state.readRow] };
    if (/insert into rule_versions/i.test(sql)) return { rows: [] };
    if (/update rule_versions/i.test(sql)) return { rows: [] };
    if (/update rules/i.test(sql)) return { rows: [] };
    if (/insert into rules/i.test(sql)) return { rows: [] };
    if (/insert into audit_log/i.test(sql)) return { rows: [] };
    return { rows: [] };
  });
}

describe('activationBlockers', () => {
  it('lists every field that blocks activation', () => {
    expect(activationBlockers({ source_url: null, reviewer: null, last_reviewed: null })).toEqual([
      'sourceUrl',
      'reviewer',
      'lastReviewed',
    ]);
    expect(activationBlockers({ source_url: '  ', reviewer: 'Compliance', last_reviewed: null })).toEqual([
      'sourceUrl',
      'lastReviewed',
    ]);
    expect(
      activationBlockers({
        source_url: 'https://dubailand.gov.ae/example',
        reviewer: 'Compliance',
        last_reviewed: '2026-11-02',
      }),
    ).toEqual([]);
  });
});

describe('activateRule', () => {
  it('refuses a draft without source URL, reviewer and review date (422)', async () => {
    const db = rulesDb({
      rule: RULE_ROW,
      latest: version({ source_url: null, reviewer: null, last_reviewed: null }),
      readRow: RULE_ROW,
    });

    await expect(activateRule(db, 'r_1', 'u_admin')).rejects.toMatchObject({
      code: 'validation_failed',
      status: 422,
    });
    expect(db.count(/update rule_versions/i)).toBe(0);
    expect(db.count(/update rules/i)).toBe(0);
  });

  it('retires the previously active version and activates the latest draft', async () => {
    const db = rulesDb({
      rule: { ...RULE_ROW, status: 'active', active_version: 1 },
      latest: version({ id: 'rv_2', version: 2, status: 'draft' }),
      readRow: { ...RULE_ROW, status: 'active', active_version: 2, version: 2 },
    });

    const rule = await activateRule(db, 'r_1', 'u_admin');

    const updates = db.matching(/update rule_versions/i);
    expect(updates).toHaveLength(2);
    expect(updates[0]).toContain("set status = 'retired'");
    expect(updates[0]).toContain('and id <> $2');
    expect(updates[1]).toContain("status = 'active'");

    const ruleUpdate = db.queries.find((entry) => /update rules/i.test(entry.sql));
    expect(ruleUpdate?.sql).toContain('active_version = $2');
    expect(ruleUpdate?.params).toEqual(['r_1', 2]);

    expect(rule.status).toBe('active');
    expect(rule.version).toBe(2);
    // The rule row is locked before anything is written.
    expect(db.queries[0]?.sql).toMatch(/for update/i);
  });

  it('is idempotent when the latest version is already active', async () => {
    const db = rulesDb({
      rule: { ...RULE_ROW, status: 'active', active_version: 1 },
      latest: version({ status: 'active' }),
      readRow: { ...RULE_ROW, status: 'active', active_version: 1 },
    });

    const rule = await activateRule(db, 'r_1', 'u_admin');

    expect(rule.status).toBe('active');
    expect(db.count(/update rule_versions/i)).toBe(0);
    expect(db.count(/update rules/i)).toBe(0);
  });

  it('404s an unknown rule', async () => {
    const db = rulesDb({ rule: {}, latest: version({}), readRow: RULE_ROW });
    await expect(activateRule(db, 'r_missing', 'u_admin')).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });
});

describe('updateRuleDraft', () => {
  it('creates a new draft version instead of mutating the existing one', async () => {
    const db = rulesDb({
      rule: { ...RULE_ROW, status: 'active', active_version: 1 },
      latest: version({ status: 'active' }),
      readRow: { ...RULE_ROW, status: 'active', active_version: 1, version: 2, reviewer: 'Compliance' },
    });

    await updateRuleDraft(db, 'r_1', { reviewer: 'Compliance' }, 'u_admin');

    expect(db.count(/update rule_versions/i)).toBe(0);
    const insert = db.queries.find((entry) => /insert into rule_versions/i.test(entry.sql));
    expect(insert).toBeDefined();
    // params: id, rule_id, version, ...fields, status
    expect(insert?.params.slice(1, 3)).toEqual(['r_1', 2]);
    expect(insert?.params.at(-1)).toBe('draft');
  });

  it('keeps the source URL of the previous version when the patch omits it', async () => {
    const db = rulesDb({
      rule: RULE_ROW,
      latest: version({}),
      readRow: { ...RULE_ROW, version: 2 },
    });

    await updateRuleDraft(db, 'r_1', { title: 'QR code shown on real estate ads' }, 'u_admin');

    const insert = db.queries.find((entry) => /insert into rule_versions/i.test(entry.sql));
    expect(insert?.params).toContain(RULE_ROW.source_url);
    expect(insert?.params).toContain(RULE_ROW.reviewer);
  });
});

describe('retireRule', () => {
  it('retires the active version and clears the active version pointer', async () => {
    const db = rulesDb({
      rule: { ...RULE_ROW, status: 'active', active_version: 1 },
      latest: version({ status: 'active' }),
      readRow: { ...RULE_ROW, status: 'retired', active_version: null },
    });

    const rule = await retireRule(db, 'r_1', 'u_admin');

    expect(db.matching(/update rule_versions/i)[0]).toContain("status = 'retired'");
    expect(db.paramsFor(/update rules/i)).toEqual(['r_1']);
    expect(rule.status).toBe('retired');
  });
});

describe('createRule', () => {
  it('rejects a duplicate code with 409 conflict', async () => {
    const db = rulesDb({ rule: RULE_ROW, latest: version({}), readRow: RULE_ROW, existingCode: true });

    await expect(
      createRule(
        db,
        {
          code: 'QR-001',
          title: 'QR code shown on real estate ads',
          description: '',
          authority: 'Dubai Land Department',
          sourceUrl: null,
          effectiveDate: null,
          lastReviewed: null,
          reviewer: null,
          applicability: '',
          detectionMethod: 'qr_decode',
          severity: 'medium',
          needsExternalVerification: false,
        },
        'u_admin',
      ),
    ).rejects.toMatchObject({ code: 'conflict', status: 409 });
  });

  it('always inserts the first version as a draft', async () => {
    const db = rulesDb({ rule: RULE_ROW, latest: version({}), readRow: RULE_ROW });

    await createRule(
      db,
      {
        code: 'CLAIM-001',
        title: 'No misleading claims',
        description: '',
        authority: 'Source pending (compliance review)',
        sourceUrl: null,
        effectiveDate: null,
        lastReviewed: null,
        reviewer: null,
        applicability: '',
        detectionMethod: 'vision_language_model',
        severity: 'high',
        needsExternalVerification: false,
      },
      'u_admin',
    );

    const rulesInsert = db.queries.find((entry) => /insert into rules/i.test(entry.sql));
    expect(rulesInsert?.sql).toContain("'draft'");
    const versionInsert = db.queries.find((entry) => /insert into rule_versions/i.test(entry.sql));
    const [ruleId, versionNumber] = versionInsert?.params.slice(1, 3) ?? [];
    expect(String(ruleId)).toMatch(/^r_/);
    expect(versionNumber).toBe(1);
    expect(versionInsert?.params.at(-1)).toBe('draft');
  });
});
