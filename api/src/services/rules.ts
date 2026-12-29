import { newId } from '../db/ids.js';
import type { Db } from '../db/pool.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import { recordAudit } from './audit.js';
import {
  activationBlockers,
  RULE_SELECT,
  toDateString,
  toRuleApi,
  type RuleApi,
  type RuleDbRow,
  type RuleInput,
  type RulePatch,
  type RuleVersionRow,
  type RuleVersionStatus,
} from './rule-model.js';

export async function listRules(db: Db): Promise<RuleApi[]> {
  const result = await db.query<RuleDbRow>(`${RULE_SELECT} order by r.code`);
  return result.rows.map(toRuleApi);
}

export async function getRule(db: Db, ruleId: string): Promise<RuleApi | null> {
  const result = await db.query<RuleDbRow>(`${RULE_SELECT} and r.id = $1`, [ruleId]);
  const row = result.rows[0];
  return row ? toRuleApi(row) : null;
}

async function insertVersion(
  db: Db,
  ruleId: string,
  version: number,
  input: RuleInput,
  status: RuleVersionStatus,
): Promise<void> {
  await db.query(
    `insert into rule_versions
       (id, rule_id, version, title, description, authority, source_url, effective_date,
        last_reviewed, reviewer, applicability, detection_method, severity,
        needs_external_verification, status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      newId('rv'),
      ruleId,
      version,
      input.title,
      input.description,
      input.authority,
      input.sourceUrl ?? null,
      input.effectiveDate ?? null,
      input.lastReviewed ?? null,
      input.reviewer ?? null,
      input.applicability,
      input.detectionMethod,
      input.severity,
      input.needsExternalVerification,
      status,
    ],
  );
}

async function updateRuleColumns(db: Db, ruleId: string, input: RuleInput): Promise<void> {
  await db.query(
    `update rules
        set title = $2, description = $3, authority = $4, source_url = $5, effective_date = $6,
            last_reviewed = $7, reviewer = $8, applicability = $9, detection_method = $10,
            severity = $11, needs_external_verification = $12, updated_at = now()
      where id = $1`,
    [
      ruleId,
      input.title,
      input.description,
      input.authority,
      input.sourceUrl ?? null,
      input.effectiveDate ?? null,
      input.lastReviewed ?? null,
      input.reviewer ?? null,
      input.applicability,
      input.detectionMethod,
      input.severity,
      input.needsExternalVerification,
    ],
  );
}

export async function createRule(
  db: Db,
  input: RuleInput,
  actorUserId: string | null,
): Promise<RuleApi> {
  const existing = await db.query<{ id: string }>('select id from rules where code = $1', [
    input.code,
  ]);
  if (existing.rows.length > 0) throw conflict(`A rule with code ${input.code} already exists.`);

  const ruleId = newId('r');
  await db.query(
    `insert into rules
       (id, code, title, description, authority, source_url, effective_date, last_reviewed,
        reviewer, applicability, detection_method, severity, needs_external_verification, status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'draft')`,
    [
      ruleId,
      input.code,
      input.title,
      input.description,
      input.authority,
      input.sourceUrl ?? null,
      input.effectiveDate ?? null,
      input.lastReviewed ?? null,
      input.reviewer ?? null,
      input.applicability,
      input.detectionMethod,
      input.severity,
      input.needsExternalVerification,
    ],
  );
  await insertVersion(db, ruleId, 1, input, 'draft');
  await recordAudit(db, {
    brokerageId: null,
    actorUserId,
    action: 'rule.created',
    targetType: 'rule',
    targetId: ruleId,
    metadata: { code: input.code },
  });
  const created = await getRule(db, ruleId);
  if (!created) throw new Error('rule disappeared after insert');
  return created;
}

/** Never mutates an existing version row: a patch always creates the next draft version. */
export async function updateRuleDraft(
  db: Db,
  ruleId: string,
  patch: RulePatch,
  actorUserId: string | null,
): Promise<RuleApi> {
  const locked = await db.query<{ id: string; code: string }>(
    'select id, code from rules where id = $1 for update',
    [ruleId],
  );
  const rule = locked.rows[0];
  if (!rule) throw notFound('Rule not found.');

  const latest = await db.query<RuleVersionRow>(
    'select * from rule_versions where rule_id = $1 order by version desc limit 1',
    [ruleId],
  );
  const current = latest.rows[0];
  if (!current) throw conflict('Rule has no versions.');

  const merged: RuleInput = {
    code: patch.code ?? rule.code,
    title: patch.title ?? current.title,
    description: patch.description ?? current.description,
    authority: patch.authority ?? current.authority,
    sourceUrl: patch.sourceUrl === undefined ? current.source_url : patch.sourceUrl,
    effectiveDate:
      patch.effectiveDate === undefined ? toDateString(current.effective_date) : patch.effectiveDate,
    lastReviewed:
      patch.lastReviewed === undefined ? toDateString(current.last_reviewed) : patch.lastReviewed,
    reviewer: patch.reviewer === undefined ? current.reviewer : patch.reviewer,
    applicability: patch.applicability ?? current.applicability,
    detectionMethod: patch.detectionMethod ?? current.detection_method,
    severity: patch.severity ?? current.severity,
    needsExternalVerification:
      patch.needsExternalVerification ?? current.needs_external_verification,
  };

  const nextVersion = current.version + 1;
  await insertVersion(db, ruleId, nextVersion, merged, 'draft');
  await updateRuleColumns(db, ruleId, merged);
  await recordAudit(db, {
    brokerageId: null,
    actorUserId,
    action: 'rule.draft_created',
    targetType: 'rule',
    targetId: ruleId,
    metadata: { version: nextVersion },
  });
  const updated = await getRule(db, ruleId);
  if (!updated) throw new Error('rule disappeared after update');
  return updated;
}

export async function activateRule(
  db: Db,
  ruleId: string,
  actorUserId: string | null,
): Promise<RuleApi> {
  const locked = await db.query<{ id: string; active_version: number | null }>(
    'select id, active_version from rules where id = $1 for update',
    [ruleId],
  );
  const rule = locked.rows[0];
  if (!rule) throw notFound('Rule not found.');

  const latest = await db.query<RuleVersionRow>(
    'select * from rule_versions where rule_id = $1 order by version desc limit 1',
    [ruleId],
  );
  const current = latest.rows[0];
  if (!current) throw conflict('Rule has no versions.');

  const blockers = activationBlockers(current);
  if (blockers.length > 0) {
    throw validationFailed(
      `Cannot activate this rule without ${blockers.join(', ')}. Add them in a new draft first.`,
    );
  }

  if (current.status === 'active' && rule.active_version === current.version) {
    const unchanged = await getRule(db, ruleId);
    if (!unchanged) throw new Error('rule disappeared after activation');
    return unchanged;
  }

  // Retire first: a partial unique index allows only one active version per rule.
  await db.query(
    `update rule_versions set status = 'retired', retired_at = now()
      where rule_id = $1 and status = 'active' and id <> $2`,
    [ruleId, current.id],
  );
  await db.query(
    `update rule_versions
        set status = 'active', activated_at = coalesce(activated_at, now()), retired_at = null
      where id = $1`,
    [current.id],
  );
  await db.query(
    `update rules set status = 'active', active_version = $2, updated_at = now() where id = $1`,
    [ruleId, current.version],
  );
  await recordAudit(db, {
    brokerageId: null,
    actorUserId,
    action: 'rule.activated',
    targetType: 'rule',
    targetId: ruleId,
    metadata: { version: current.version },
  });

  const activated = await getRule(db, ruleId);
  if (!activated) throw new Error('rule disappeared after activation');
  return activated;
}

export async function retireRule(
  db: Db,
  ruleId: string,
  actorUserId: string | null,
): Promise<RuleApi> {
  const locked = await db.query<{ id: string }>('select id from rules where id = $1 for update', [
    ruleId,
  ]);
  if (!locked.rows[0]) throw notFound('Rule not found.');

  await db.query(
    `update rule_versions set status = 'retired', retired_at = now()
      where rule_id = $1 and status = 'active'`,
    [ruleId],
  );
  await db.query(
    `update rules set status = 'retired', active_version = null, updated_at = now() where id = $1`,
    [ruleId],
  );
  await recordAudit(db, {
    brokerageId: null,
    actorUserId,
    action: 'rule.retired',
    targetType: 'rule',
    targetId: ruleId,
  });

  const retired = await getRule(db, ruleId);
  if (!retired) throw new Error('rule disappeared after retire');
  return retired;
}
