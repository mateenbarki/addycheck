import type { Db } from '../db/pool.js';
import type {
  ApprovalState,
  CheckStatus,
  FileType,
  InspectionResult,
  InspectionStatus,
  Role,
  Severity,
} from '../types.js';
import { fileTypeFromMime, stageLabel } from '../types.js';
import { createDownloadUrlOrNull } from './storage.js';

/**
 * Read model for GET /inspections/:id. Every query is scoped to the brokerage; agents are
 * additionally limited to inspections they created (checked by the caller).
 */

interface DetailRow {
  id: string;
  status: InspectionStatus;
  stage: string | null;
  result: InspectionResult | null;
  error_code: string | null;
  error_message: string | null;
  reference: Record<string, unknown>;
  created_at: string | Date;
  completed_at: string | Date | null;
  created_by: string;
  approval: ApprovalState;
  approval_comment: string | null;
  decided_by: string | null;
  decided_at: string | Date | null;
  upload_id: string;
  filename: string;
  mime_type: string;
  size_bytes: string | number;
  object_key: string;
  submitter_name: string | null;
  decider_name: string | null;
}

interface FindingRow {
  id: string;
  severity: Severity;
  confidence: string | number;
  evidence: Record<string, unknown>;
  explanation: string;
  correction: string | null;
  needs_external_verification: boolean;
  rule_code: string;
  rule_version: number;
  rule_title: string | null;
  rule_authority: string | null;
  rule_source_url: string | null;
}

interface CheckRow {
  key: string;
  label: string;
  status: CheckStatus;
  detail: string | null;
  reason: string | null;
  is_required: boolean;
}

interface EventRow {
  id: string;
  action: string;
  comment: string | null;
  created_at: string | Date;
  actor_name: string | null;
}

interface ExtractionRow {
  kind: string;
  payload: Record<string, unknown>;
}

export interface InspectionDetail {
  id: string;
  status: InspectionStatus;
  stage: string;
  stageLabel: string;
  result: InspectionResult | null;
  error: { code: string; message: string } | null;
  file: {
    name: string;
    mimeType: string;
    type: FileType;
    sizeBytes: number;
    pages: number | null;
    durationSeconds: number | null;
    url: string | null;
    thumbnailUrl: string | null;
  };
  reference: Record<string, unknown>;
  findings: Array<{
    id: string;
    severity: Severity;
    confidence: number;
    evidence: {
      kind: string | null;
      page: number | null;
      timestampSeconds: number | null;
      cropUrl: string | null;
      text: string | null;
    };
    rule: {
      code: string;
      title: string;
      authority: string;
      sourceUrl: string | null;
      version: number;
    };
    explanation: string;
    correction: string | null;
    needsExternalVerification: boolean;
  }>;
  checks: {
    passed: Array<{
      key: string;
      label: string;
      status: CheckStatus;
      detail: string | null;
      reason: string | null;
    }>;
    notCompleted: Array<{
      key: string;
      label: string;
      status: CheckStatus;
      detail: string | null;
      reason: string | null;
    }>;
  };
  approval: {
    state: ApprovalState;
    comment: string | null;
    decidedBy: string | null;
    decidedAt: string | null;
  };
  audit: Array<{
    id: string;
    actorName: string | null;
    action: string;
    comment: string | null;
    at: string;
  }>;
  createdAt: string;
  completedAt: string | null;
  actions: { canRetry: boolean; canSubmit: boolean; canApprove: boolean; canReject: boolean };
}

function iso(value: string | Date | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Agents only ever see their own inspections; managers and owners see the brokerage. */
export function canAccessInspection(
  viewer: { role: Role; userId: string },
  createdBy: string,
): boolean {
  return viewer.role !== 'agent' || viewer.userId === createdBy;
}

export async function loadInspectionDetail(
  db: Db,
  brokerageId: string,
  inspectionId: string,
  viewer: { role: Role; userId: string },
): Promise<InspectionDetail | null> {
  const detail = await db.query<DetailRow>(
    `select i.id, i.status, i.stage, i.result, i.error_code, i.error_message, i.reference,
            i.created_at, i.completed_at, i.created_by, i.approval, i.approval_comment,
            i.decided_by, i.decided_at,
            u.id as upload_id, u.filename, u.mime_type, u.size_bytes, u.object_key,
            submitter.name as submitter_name, decider.name as decider_name
       from inspections i
       join uploads u on u.id = i.upload_id
       left join users submitter on submitter.id = i.created_by
       left join users decider on decider.id = i.decided_by
      where i.id = $1 and i.brokerage_id = $2`,
    [inspectionId, brokerageId],
  );
  const row = detail.rows[0];
  if (!row) return null;
  if (!canAccessInspection(viewer, row.created_by)) return null;

  const [findings, checks, events, extractions] = await Promise.all([
    db.query<FindingRow>(
      `select f.id, f.severity, f.confidence, f.evidence, f.explanation, f.correction,
              f.needs_external_verification, f.rule_code, f.rule_version,
              v.title as rule_title, v.authority as rule_authority, v.source_url as rule_source_url
         from findings f
         left join rule_versions v
                on v.rule_id = (select id from rules where code = f.rule_code)
               and v.version = f.rule_version
        where f.inspection_id = $1
        order by case f.severity when 'high' then 0 when 'medium' then 1 when 'low' then 2 else 3 end,
                 f.created_at`,
      [inspectionId],
    ),
    db.query<CheckRow>(
      `select key, label, status, detail, reason, is_required
         from check_results where inspection_id = $1 order by sort, key`,
      [inspectionId],
    ),
    db.query<EventRow>(
      `select ae.id, ae.action, ae.comment, ae.created_at, actor.name as actor_name
         from approval_events ae
         left join users actor on actor.id = ae.actor_user_id
        where ae.inspection_id = $1
        order by ae.created_at`,
      [inspectionId],
    ),
    db.query<ExtractionRow>('select kind, payload from extractions where inspection_id = $1', [
      inspectionId,
    ]),
  ]);

  const metadata = extractions.rows.find((item) => item.kind === 'file_metadata')?.payload ?? {};
  const [fileUrl, thumbnailUrl] = await Promise.all([
    createDownloadUrlOrNull(row.object_key),
    createDownloadUrlOrNull(asString(metadata['thumbnailKey'])),
  ]);

  const mappedFindings = await Promise.all(
    findings.rows.map(async (finding) => {
      const evidence = finding.evidence ?? {};
      const cropUrl =
        (await createDownloadUrlOrNull(asString(evidence['cropKey']))) ??
        asString(evidence['cropUrl']);
      return {
        id: finding.id,
        severity: finding.severity,
        confidence: Number(finding.confidence),
        evidence: {
          kind: asString(evidence['kind']),
          page: asNumber(evidence['page']),
          timestampSeconds: asNumber(evidence['timestampSeconds']),
          cropUrl,
          text: asString(evidence['text']),
        },
        rule: {
          code: finding.rule_code,
          title: finding.rule_title ?? finding.rule_code,
          authority: finding.rule_authority ?? '',
          sourceUrl: finding.rule_source_url,
          version: finding.rule_version,
        },
        explanation: finding.explanation,
        correction: finding.correction,
        needsExternalVerification: finding.needs_external_verification,
      };
    }),
  );

  const toCheck = (check: CheckRow) => ({
    key: check.key,
    label: check.label,
    status: check.status,
    detail: check.detail,
    reason: check.reason,
  });
  const isApprover = viewer.role === 'owner' || viewer.role === 'manager';

  return {
    id: row.id,
    status: row.status,
    stage: row.stage ?? 'validating',
    stageLabel: stageLabel(row.stage),
    result: row.result,
    error:
      row.error_code === null
        ? null
        : { code: row.error_code, message: row.error_message ?? 'Processing failed.' },
    file: {
      name: row.filename,
      mimeType: row.mime_type,
      type: fileTypeFromMime(row.mime_type),
      sizeBytes: Number(row.size_bytes),
      pages: asNumber(metadata['pages']),
      durationSeconds: asNumber(metadata['durationSeconds']),
      url: fileUrl,
      thumbnailUrl,
    },
    reference: row.reference ?? {},
    findings: mappedFindings,
    checks: {
      passed: checks.rows.filter((check) => check.status === 'passed').map(toCheck),
      notCompleted: checks.rows.filter((check) => check.status !== 'passed').map(toCheck),
    },
    approval: {
      state: row.approval,
      comment: row.approval_comment,
      decidedBy: row.decider_name,
      decidedAt: iso(row.decided_at),
    },
    audit: events.rows.map((event) => ({
      id: event.id,
      actorName: event.actor_name,
      action: event.action,
      comment: event.comment,
      at: new Date(event.created_at).toISOString(),
    })),
    createdAt: new Date(row.created_at).toISOString(),
    completedAt: iso(row.completed_at),
    actions: {
      canRetry: row.status === 'failed',
      canSubmit:
        (row.status === 'completed' || row.status === 'completed_partial') &&
        row.approval === 'not_submitted',
      canApprove: isApprover && row.approval === 'pending',
      canReject: isApprover && row.approval === 'pending',
    },
  };
}
