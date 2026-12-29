import { newId } from '../db/ids.js';
import type { Db } from '../db/pool.js';
import { queryOne, withTransaction } from '../db/pool.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import type { ApprovalState, InspectionStatus, Role } from '../types.js';
import { recordApprovalEvent, recordAudit } from './audit.js';
import { canAccessInspection } from './inspection-detail.js';
import { enqueueInspection, requeueInspection } from './jobs.js';
import { releaseQuota, reserveQuota } from './quota.js';

export interface CreateInspectionInput {
  brokerageId: string;
  userId: string;
  uploadId: string;
  reference: Record<string, unknown>;
  idempotencyKey: string;
}

export interface CreateInspectionResult {
  inspection: { id: string; status: InspectionStatus };
  created: boolean;
}

interface InspectionKeyRow {
  id: string;
  upload_id: string;
  status: InspectionStatus;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === '23505'
  );
}

async function findByIdempotencyKey(
  db: Db,
  brokerageId: string,
  idempotencyKey: string,
): Promise<InspectionKeyRow | null> {
  const result = await db.query<InspectionKeyRow>(
    `select id, upload_id, status from inspections where brokerage_id = $1 and idempotency_key = $2`,
    [brokerageId, idempotencyKey],
  );
  return result.rows[0] ?? null;
}

/**
 * Creates an inspection and its quota reservation in ONE transaction:
 * lock the subscription row, re-count the period, reject at the limit, reserve, insert,
 * enqueue. A repeated Idempotency-Key returns the existing inspection and never creates a
 * second job or reservation.
 */
export async function createInspection(
  input: CreateInspectionInput,
): Promise<CreateInspectionResult> {
  const replay = async (): Promise<CreateInspectionResult> => {
    const existing = await queryOne<InspectionKeyRow>(
      `select id, upload_id, status from inspections where brokerage_id = $1 and idempotency_key = $2`,
      [input.brokerageId, input.idempotencyKey],
    );
    if (!existing) throw conflict('This Idempotency-Key could not be replayed.');
    if (existing.upload_id !== input.uploadId) {
      throw conflict('This Idempotency-Key was already used for a different upload.');
    }
    return { inspection: { id: existing.id, status: existing.status }, created: false };
  };

  try {
    return await withTransaction(async (client) => {
      const existing = await findByIdempotencyKey(client, input.brokerageId, input.idempotencyKey);
      if (existing) {
        if (existing.upload_id !== input.uploadId) {
          throw conflict('This Idempotency-Key was already used for a different upload.');
        }
        return { inspection: { id: existing.id, status: existing.status }, created: false };
      }

      const upload = await client.query<{ id: string; status: string }>(
        `select id, status from uploads where id = $1 and brokerage_id = $2`,
        [input.uploadId, input.brokerageId],
      );
      const uploadRow = upload.rows[0];
      if (!uploadRow) throw notFound('Upload not found.');
      if (uploadRow.status === 'rejected') {
        throw validationFailed('This upload was rejected and cannot be inspected.');
      }

      const inspectionId = newId('ins');
      await reserveQuota(client, {
        brokerageId: input.brokerageId,
        inspectionId,
        idempotencyKey: input.idempotencyKey,
      });
      await client.query(
        `insert into inspections
           (id, brokerage_id, upload_id, reference, status, stage, created_by, idempotency_key)
         values ($1, $2, $3, $4::jsonb, 'queued', 'validating', $5, $6)`,
        [
          inspectionId,
          input.brokerageId,
          input.uploadId,
          JSON.stringify(input.reference),
          input.userId,
          input.idempotencyKey,
        ],
      );
      await recordApprovalEvent(client, {
        inspectionId,
        actorUserId: input.userId,
        action: 'inspection.submitted',
      });
      await enqueueInspection(client, inspectionId);
      return { inspection: { id: inspectionId, status: 'queued' as const }, created: true };
    });
  } catch (error) {
    // Two requests with the same key raced: the loser replays the winner's inspection.
    if (isUniqueViolation(error)) return replay();
    throw error;
  }
}

export interface RetryInput {
  brokerageId: string;
  inspectionId: string;
  userId: string;
  role: Role;
}

/** Only a failed inspection can be retried, and a retry takes a fresh check. */
export async function retryInspection(input: RetryInput): Promise<{ id: string; status: string }> {
  return withTransaction(async (client) => {
    const result = await client.query<{
      id: string;
      status: InspectionStatus;
      created_by: string;
      idempotency_key: string;
    }>(
      `select id, status, created_by, idempotency_key from inspections
        where id = $1 and brokerage_id = $2 for update`,
      [input.inspectionId, input.brokerageId],
    );
    const row = result.rows[0];
    if (!row || !canAccessInspection({ role: input.role, userId: input.userId }, row.created_by)) {
      throw notFound('Inspection not found.');
    }
    if (row.status !== 'failed') throw conflict('Only a failed inspection can be retried.');

    // Refund the failed attempt (no-op if the pipeline already released it), then reserve.
    await releaseQuota(row.id, client);
    await reserveQuota(client, {
      brokerageId: input.brokerageId,
      inspectionId: row.id,
      idempotencyKey: `retry:${row.id}`,
    });
    await client.query(
      `update inspections
          set status = 'queued', stage = 'validating', result = null, error_code = null,
              error_message = null, completed_at = null, updated_at = now()
        where id = $1`,
      [row.id],
    );
    await requeueInspection(client, row.id);
    await recordApprovalEvent(client, {
      inspectionId: row.id,
      actorUserId: input.userId,
      action: 'inspection.retried',
    });
    return { id: row.id, status: 'queued' };
  });
}

export type Decision = 'submit' | 'approve' | 'reject';

export interface DecisionInput {
  brokerageId: string;
  inspectionId: string;
  userId: string;
  role: Role;
  decision: Decision;
  comment?: string | null;
}

const DECISION_ACTIONS: Record<Decision, string> = {
  submit: 'inspection.submitted',
  approve: 'inspection.approved',
  reject: 'inspection.rejected',
};

const DECISION_STATES: Record<Decision, ApprovalState> = {
  submit: 'pending',
  approve: 'approved',
  reject: 'rejected',
};

/**
 * submit / approve / reject. Approval decisions are recorded in approval_events (append-only)
 * and mirrored on the inspection row for cheap reads.
 */
export async function decideInspection(
  input: DecisionInput,
): Promise<{ id: string; approval: ApprovalState }> {
  const comment = input.comment?.trim() ?? '';

  return withTransaction(async (client) => {
    const result = await client.query<{
      id: string;
      status: InspectionStatus;
      result: string | null;
      approval: ApprovalState;
      created_by: string;
    }>(
      `select id, status, result, approval, created_by from inspections
        where id = $1 and brokerage_id = $2 for update`,
      [input.inspectionId, input.brokerageId],
    );
    const row = result.rows[0];
    if (!row || !canAccessInspection({ role: input.role, userId: input.userId }, row.created_by)) {
      throw notFound('Inspection not found.');
    }

    if (input.decision === 'submit') {
      if (row.status !== 'completed' && row.status !== 'completed_partial') {
        throw conflict('Only a completed inspection can be submitted for approval.');
      }
      if (row.approval !== 'not_submitted') {
        throw conflict('This inspection has already been submitted for approval.');
      }
    } else {
      if (row.approval !== 'pending') {
        throw conflict('This inspection is not waiting for a decision.');
      }
      if (input.decision === 'reject' && comment.length === 0) {
        throw validationFailed('A comment is required when rejecting an inspection.');
      }
      if (
        input.decision === 'approve' &&
        comment.length === 0 &&
        (row.result === 'high_risk' || row.result === 'needs_review')
      ) {
        throw validationFailed(
          'A comment is required when approving a high risk or needs review inspection.',
        );
      }
    }

    const approval = DECISION_STATES[input.decision];
    await client.query(
      `update inspections
          set approval = $2::approval_state,
              approval_comment = case when $2::approval_state = 'pending' then null else $3 end,
              decided_by = case when $2::approval_state = 'pending' then null else $4 end,
              decided_at = case when $2::approval_state = 'pending' then null else now() end,
              updated_at = now()
        where id = $1`,
      [row.id, approval, comment.length > 0 ? comment : null, input.userId],
    );
    await recordApprovalEvent(client, {
      inspectionId: row.id,
      actorUserId: input.userId,
      action: DECISION_ACTIONS[input.decision],
      comment: comment.length > 0 ? comment : null,
    });
    await recordAudit(client, {
      brokerageId: input.brokerageId,
      actorUserId: input.userId,
      action: DECISION_ACTIONS[input.decision] ?? 'inspection.decision',
      targetType: 'inspection',
      targetId: row.id,
      metadata: { approval },
    });

    return { id: row.id, approval };
  });
}

/** Object key of the immutable report PDF, if the pipeline has produced one. */
export async function getReportKey(
  db: Db,
  brokerageId: string,
  inspectionId: string,
  viewer: { role: Role; userId: string },
): Promise<string | null> {
  const result = await db.query<{ pdf_object_key: string; created_by: string }>(
    `select r.pdf_object_key, i.created_by
       from reports r
       join inspections i on i.id = r.inspection_id
      where r.inspection_id = $1 and i.brokerage_id = $2`,
    [inspectionId, brokerageId],
  );
  const row = result.rows[0];
  if (!row || !canAccessInspection(viewer, row.created_by)) return null;
  return row.pdf_object_key;
}
