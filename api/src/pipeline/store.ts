/**
 * Database access for the pipeline. Every SQL statement the worker needs lives here so
 * `run.ts` stays orchestration-only and the table shapes are in one place.
 *
 * Nothing in this module logs row contents: advertisements, tokens and signed URLs
 * never reach the log.
 */

import { pool, query, withTransaction } from '../db/pool.js';
import { recordApprovalEvent, recordAudit } from '../services/audit.js';
import type { ReferenceDetails } from './compare.js';
import type { CheckResultInput, InspectionStatus, RuleFinding } from './types.js';
import type { AiUsageRecord } from './ai.js';
import type { ReportSnapshot } from './snapshot.js';
import type { InspectionResult } from '../types.js';

export interface LoadedInspection {
  id: string;
  brokerageId: string;
  brokerageName: string;
  uploadId: string;
  createdBy: string;
  status: InspectionStatus;
  stage: string;
  result: InspectionResult | null;
  reference: ReferenceDetails;
  createdAt: string;
  planCode: string | null;
  file: {
    objectKey: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  };
  fileHash: string | null;
}

type InspectionRow = {
  id: string;
  brokerage_id: string;
  brokerage_name: string;
  upload_id: string;
  created_by: string;
  status: InspectionStatus;
  stage: string;
  result: InspectionResult | null;
  reference: ReferenceDetails | null;
  created_at: Date | string;
  plan_code: string | null;
  object_key: string;
  filename: string;
  mime_type: string;
  size_bytes: string | number;
  file_hash: string | null;
};

function toIso(value: Date | string | null): string {
  if (value === null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  return value;
}

export async function loadInspection(inspectionId: string): Promise<LoadedInspection | null> {
  const rows = await query<InspectionRow>(
    `select i.id,
            i.brokerage_id,
            b.name as brokerage_name,
            i.upload_id,
            i.created_by,
            i.status,
            i.stage,
            i.result,
            i.reference,
            i.created_at,
            i.file_hash,
            u.object_key,
            u.filename,
            u.mime_type,
            u.size_bytes,
            p.code as plan_code
       from inspections i
       join brokerages b on b.id = i.brokerage_id
       join uploads u on u.id = i.upload_id
       left join subscriptions s on s.brokerage_id = i.brokerage_id
       left join plans p on p.id = s.plan_id
      where i.id = $1`,
    [inspectionId],
  );
  const row = rows[0];
  if (row === undefined) return null;
  return {
    id: row.id,
    brokerageId: row.brokerage_id,
    brokerageName: row.brokerage_name,
    uploadId: row.upload_id,
    createdBy: row.created_by,
    status: row.status,
    stage: row.stage,
    result: row.result,
    reference: row.reference ?? {},
    createdAt: toIso(row.created_at),
    planCode: row.plan_code,
    file: {
      objectKey: row.object_key,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
    },
    fileHash: row.file_hash,
  };
}

export async function markProcessing(inspectionId: string): Promise<void> {
  await query(
    `update inspections
        set status = 'processing',
            stage = 'validating',
            error_code = null,
            error_message = null,
            completed_at = null,
            updated_at = now()
      where id = $1`,
    [inspectionId],
  );
}

export async function setStage(inspectionId: string, stage: string): Promise<void> {
  await query(
    `update inspections set stage = $2, updated_at = now() where id = $1`,
    [inspectionId, stage],
  );
}

export async function insertAiUsage(
  inspectionId: string,
  brokerageId: string,
  usage: AiUsageRecord,
): Promise<void> {
  await query(
    `insert into ai_usage (inspection_id, brokerage_id, model, tokens_in, tokens_out, cost_usd)
     values ($1, $2, $3, $4, $5, $6)`,
    [inspectionId, brokerageId, usage.model, usage.tokensIn, usage.tokensOut, usage.costUsd],
  );
}

export interface FinishInspectionArgs {
  inspectionId: string;
  status: 'completed' | 'completed_partial';
  result: InspectionResult;
  reason: string;
  findings: RuleFinding[];
  checks: CheckResultInput[];
  extractions: Array<{ kind: string; payload: unknown }>;
  report: { snapshot: ReportSnapshot; pdfObjectKey: string } | null;
  fileHash: string | null;
}

/**
 * Persist the whole outcome in one transaction so a retry never leaves half a result
 * behind. Findings and checks from a previous attempt are replaced; the extraction row
 * is upserted; the report row is insert-only (reports are immutable).
 */
export async function finishInspection(args: FinishInspectionArgs): Promise<void> {
  await withTransactionClient(async (client) => {
    await client.query('delete from findings where inspection_id = $1', [args.inspectionId]);
    await client.query('delete from check_results where inspection_id = $1', [args.inspectionId]);

    for (const finding of args.findings) {
      await client.query(
        `insert into findings
           (inspection_id, severity, confidence, evidence, rule_code, rule_version,
            explanation, correction, needs_external_verification)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          args.inspectionId,
          finding.severity,
          finding.confidence,
          JSON.stringify(finding.evidence ?? { kind: 'text', page: null, timestampSeconds: null, cropKey: null, text: '' }),
          finding.ruleCode,
          finding.ruleVersion,
          finding.explanation,
          finding.correction,
          finding.needsExternalVerification,
        ],
      );
    }

    let sort = 0;
    for (const check of args.checks) {
      await client.query(
        `insert into check_results
           (inspection_id, key, label, status, detail, reason, is_required, sort)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (inspection_id, key) do update
           set label = excluded.label,
               status = excluded.status,
               detail = excluded.detail,
               reason = excluded.reason,
               is_required = excluded.is_required,
               sort = excluded.sort`,
        [
          args.inspectionId,
          check.key,
          check.label,
          check.status,
          check.detail ?? null,
          check.reason ?? null,
          check.required,
          sort,
        ],
      );
      sort += 1;
    }

    for (const extraction of args.extractions) {
      await client.query(
        `insert into extractions (inspection_id, kind, payload)
         values ($1, $2, $3)
         on conflict (inspection_id, kind) do update set payload = excluded.payload`,
        [args.inspectionId, extraction.kind, JSON.stringify(extraction.payload)],
      );
    }

    if (args.report !== null) {
      await client.query(
        `insert into reports (inspection_id, snapshot, pdf_object_key)
         values ($1, $2, $3)
         on conflict (inspection_id) do nothing`,
        [args.inspectionId, JSON.stringify(args.report.snapshot), args.report.pdfObjectKey],
      );
    }

    await client.query(
      `update inspections
          set status = $2,
              stage = 'report',
              result = $3,
              error_code = $4,
              error_message = $5,
              file_hash = coalesce($6, file_hash),
              completed_at = now(),
              updated_at = now()
        where id = $1`,
      [
        args.inspectionId,
        args.status,
        args.result,
        args.status === 'completed_partial' ? 'completed_partial' : null,
        args.status === 'completed_partial' ? args.reason.slice(0, 500) : null,
        args.fileHash,
      ],
    );
  });
}

export async function failInspection(args: {
  inspectionId: string;
  errorCode: string;
  message: string;
}): Promise<void> {
  await query(
    `update inspections
        set status = 'failed',
            error_code = $2,
            error_message = $3,
            updated_at = now()
      where id = $1`,
    [args.inspectionId, args.errorCode, args.message.slice(0, 500)],
  );
}

export interface AuditEntry {
  brokerageId: string | null;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata?: Record<string, unknown>;
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  await recordAudit(pool, {
    brokerageId: entry.brokerageId,
    actorUserId: entry.actorUserId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    metadata: entry.metadata ?? {},
  });
}

export async function writeApprovalEvent(entry: {
  inspectionId: string;
  actorUserId: string | null;
  action: string;
  comment: string | null;
}): Promise<void> {
  await recordApprovalEvent(pool, {
    inspectionId: entry.inspectionId,
    actorUserId: entry.actorUserId,
    action: entry.action,
    comment: entry.comment,
  });
}

type ApprovalRow = {
  approval: string;
  approval_comment: string | null;
  decided_by: string | null;
  decided_at: Date | string | null;
  decided_by_name: string | null;
};

export async function loadApproval(inspectionId: string): Promise<{
  state: string;
  comment: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
}> {
  const rows = await query<ApprovalRow>(
    `select i.approval, i.approval_comment, i.decided_by, i.decided_at, u.name as decided_by_name
       from inspections i
       left join users u on u.id = i.decided_by
      where i.id = $1`,
    [inspectionId],
  );
  const row = rows[0];
  if (row === undefined) {
    return { state: 'not_submitted', comment: null, decidedBy: null, decidedAt: null };
  }
  return {
    state: row.approval,
    comment: row.approval_comment,
    decidedBy: row.decided_by_name ?? row.decided_by,
    decidedAt: row.decided_at === null ? null : toIso(row.decided_at),
  };
}

type AuditTrailRow = {
  id: string;
  actor_name: string | null;
  action: string;
  comment: string | null;
  created_at: Date | string;
};

export async function loadAuditTrail(inspectionId: string): Promise<
  Array<{ id: string; actorName: string | null; action: string; comment: string | null; at: string }>
> {
  const rows = await query<AuditTrailRow>(
    `select ae.id, u.name as actor_name, ae.action, ae.comment, ae.created_at
       from approval_events ae
       left join users u on u.id = ae.actor_user_id
      where ae.inspection_id = $1
      order by ae.created_at asc`,
    [inspectionId],
  );
  return rows.map((row) => ({
    id: row.id,
    actorName: row.actor_name,
    action: row.action,
    comment: row.comment,
    at: toIso(row.created_at),
  }));
}

/** Runs a set of statements in one transaction using the shared pool. */
async function withTransactionClient(
  fn: (client: { query: (sql: string, params?: unknown[]) => Promise<unknown> }) => Promise<void>,
): Promise<void> {
  await withTransaction(async (client) => {
    await fn({ query: (sql, params) => client.query(sql, params ?? []) });
  });
}
