import { newId } from '../db/ids.js';
import type { Db } from '../db/pool.js';

/**
 * Audit trail. Rows are append-only (enforced by a trigger) and carry no ad contents,
 * tokens or signed URLs — only ids, actions and small metadata.
 */

export interface AuditInput {
  brokerageId: string | null;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(db: Db, input: AuditInput): Promise<void> {
  await db.query(
    `insert into audit_log (id, brokerage_id, actor_user_id, action, target_type, target_id, metadata)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      newId('al'),
      input.brokerageId,
      input.actorUserId,
      input.action,
      input.targetType,
      input.targetId ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}

export interface ApprovalEventInput {
  inspectionId: string;
  actorUserId: string | null;
  action: string;
  comment?: string | null;
}

export async function recordApprovalEvent(db: Db, input: ApprovalEventInput): Promise<string> {
  const id = newId('ae');
  await db.query(
    `insert into approval_events (id, inspection_id, actor_user_id, action, comment)
     values ($1, $2, $3, $4, $5)`,
    [id, input.inspectionId, input.actorUserId, input.action, input.comment ?? null],
  );
  return id;
}

export interface WebhookEventInput {
  provider: 'clerk' | 'stripe';
  eventId: string;
  eventType: string;
}

/**
 * Claims a provider event id. Returns false when the event was already processed, which
 * makes webhook handlers idempotent even when the provider retries for hours.
 */
export async function claimWebhookEvent(db: Db, input: WebhookEventInput): Promise<boolean> {
  const result = await db.query<{ id: string }>(
    `insert into audit_log (id, brokerage_id, actor_user_id, action, target_type, target_id, metadata)
     values ($1, null, null, 'webhook.received', 'webhook_event', $2, $3::jsonb)
     on conflict (target_type, target_id) where target_type = 'webhook_event' do nothing
     returning id`,
    [
      newId('al'),
      `${input.provider}:${input.eventId}`,
      JSON.stringify({ provider: input.provider, type: input.eventType }),
    ],
  );
  return result.rowCount === 1;
}
