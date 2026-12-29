/**
 * Daily retention job (03:00, Asia/Dubai) for Starter brokerages.
 *
 * After 30 days the advertisement itself is removed: the uploaded file, the rendered
 * evidence crops, the report PDF, findings, check results, extractions and reports.
 * What survives is a minimal approval log (actor, action, time, file hash) so the
 * brokerage can still prove that a manager made a decision.
 *
 * The inspection row itself is kept: `GET /inspections` history and the usage ledger
 * must stay intact, and `usage_ledger` is append-only by design.
 */

import type { PgBoss } from 'pg-boss';

import { query, withTransaction } from '../db/pool.js';
import { writeAudit } from '../pipeline/store.js';
import { deleteObject } from '../services/storage.js';

export const RETENTION_QUEUE = 'retention';
export const RETENTION_CRON = '0 3 * * *';
export const RETENTION_TIMEZONE = 'Asia/Dubai';
export const RETENTION_DAYS = 30;

export interface RetentionLogger {
  info: (event: string, fields?: Record<string, unknown>) => void;
  warn: (event: string, fields?: Record<string, unknown>) => void;
}

const defaultLogger: RetentionLogger = {
  info: (event, fields) => {
    console.log(`[retention] ${event} ${JSON.stringify(fields ?? {})}`);
  },
  warn: (event, fields) => {
    console.warn(`[retention] ${event} ${JSON.stringify(fields ?? {})}`);
  },
};

type RetentionRow = {
  id: string;
  brokerage_id: string;
  file_hash: string | null;
  decided_by: string | null;
  approval: string;
  decided_at: Date | string | null;
  upload_id: string;
  object_key: string;
  pdf_object_key: string | null;
};

type CropKeyRow = { key: string | null };

export interface RetentionOptions {
  days?: number;
  now?: Date;
  deleteObject?: (key: string) => Promise<void>;
  logger?: RetentionLogger;
  /** Only purge this brokerage (used by tests and manual runs). */
  brokerageId?: string;
}

export interface RetentionResult {
  days: number;
  cutoff: string;
  brokerages: number;
  inspections: number;
  objectsDeleted: number;
  findingsDeleted: number;
  checkResultsDeleted: number;
  extractionsDeleted: number;
  reportsDeleted: number;
  approvalLogEntries: number;
  failures: string[];
}

async function countDeleted(sql: string, params: unknown[]): Promise<number> {
  const rows = await query<{ count: string }>(sql, params);
  return Number(rows[0]?.count ?? 0);
}

/**
 * Purge advertisement content older than `days` for Starter brokerages.
 * Every step is best-effort and reported: one protected table must not abort the run.
 */
export async function runRetention(options: RetentionOptions = {}): Promise<RetentionResult> {
  const days = Math.max(1, Math.floor(options.days ?? RETENTION_DAYS));
  const logger = options.logger ?? defaultLogger;
  const removeObject = options.deleteObject ?? deleteObject;
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const result: RetentionResult = {
    days,
    cutoff: cutoff.toISOString(),
    brokerages: 0,
    inspections: 0,
    objectsDeleted: 0,
    findingsDeleted: 0,
    checkResultsDeleted: 0,
    extractionsDeleted: 0,
    reportsDeleted: 0,
    approvalLogEntries: 0,
    failures: [],
  };

  const params: unknown[] = [days];
  let brokerageFilter = '';
  if (options.brokerageId) {
    params.push(options.brokerageId);
    brokerageFilter = ` and i.brokerage_id = $${params.length}`;
  }

  const rows = await query<RetentionRow>(
    `select i.id,
            i.brokerage_id,
            i.file_hash,
            i.decided_by,
            i.approval,
            i.decided_at,
            u.id as upload_id,
            u.object_key,
            r.pdf_object_key
       from inspections i
       join subscriptions s on s.brokerage_id = i.brokerage_id
       join plans p on p.id = s.plan_id and p.code = 'starter'
       join uploads u on u.id = i.upload_id
       left join reports r on r.inspection_id = i.id
      where i.created_at < now() - ($1::int * interval '1 day')
        and i.content_purged_at is null${brokerageFilter}
      order by i.created_at asc`,
    params,
  );

  if (rows.length === 0) {
    logger.info('retention.nothing_to_do', { days, cutoff: result.cutoff });
    return result;
  }

  const byBrokerage = new Map<string, RetentionRow[]>();
  for (const row of rows) {
    const list = byBrokerage.get(row.brokerage_id);
    if (list === undefined) byBrokerage.set(row.brokerage_id, [row]);
    else list.push(row);
  }
  result.brokerages = byBrokerage.size;
  result.inspections = rows.length;

  for (const [brokerageId, brokerageRows] of byBrokerage) {
    const ids = brokerageRows.map((row) => row.id);

    const failuresBefore = result.failures.length;

    // ---- storage objects: the advert, the report PDF and the evidence crops.
    const objectKeys = new Set<string>();
    for (const row of brokerageRows) {
      objectKeys.add(row.object_key);
      if (row.pdf_object_key !== null) objectKeys.add(row.pdf_object_key);
    }
    const cropRows = await query<CropKeyRow>(
      `select distinct evidence->>'cropKey' as key
         from findings
        where inspection_id = any($1::text[])
          and evidence ? 'cropKey'`,
      [ids],
    );
    for (const row of cropRows) {
      if (row.key !== null && row.key.length > 0) objectKeys.add(row.key);
    }
    for (const key of objectKeys) {
      try {
        await removeObject(key);
        result.objectsDeleted += 1;
      } catch {
        result.failures.push(`storage:${brokerageId}`);
      }
    }

    // Keep the rows that name these objects, so tomorrow's run can retry the deletion.
    if (result.failures.length > failuresBefore) continue;

    // ---- derived rows that contain advertisement content.
    try {
      result.findingsDeleted += await countDeleted(
        `with d as (delete from findings where inspection_id = any($1::text[]) returning 1)
         select count(*)::text as count from d`,
        [ids],
      );
    } catch {
      result.failures.push(`findings:${brokerageId}`);
    }
    try {
      result.checkResultsDeleted += await countDeleted(
        `with d as (delete from check_results where inspection_id = any($1::text[]) returning 1)
         select count(*)::text as count from d`,
        [ids],
      );
    } catch {
      result.failures.push(`check_results:${brokerageId}`);
    }
    try {
      result.extractionsDeleted += await countDeleted(
        `with d as (delete from extractions where inspection_id = any($1::text[]) returning 1)
         select count(*)::text as count from d`,
        [ids],
      );
    } catch {
      result.failures.push(`extractions:${brokerageId}`);
    }
    try {
      result.reportsDeleted += await withTransaction(async (client) => {
        await client.query(`set local addycheck.retention = 'on'`);
        const deleted = await client.query('delete from reports where inspection_id = any($1::text[])', [ids]);
        return deleted.rowCount ?? 0;
      });
    } catch {
      result.failures.push(`reports:${brokerageId}`);
    }

    // ---- minimal approval log: actor, action, time and the file hash only.
    for (const row of brokerageRows) {
      if (row.approval !== 'approved' && row.approval !== 'rejected') continue;
      try {
        await writeAudit({
          brokerageId,
          actorUserId: row.decided_by,
          action: 'inspection.retention_redacted',
          targetType: 'inspection',
          targetId: row.id,
          metadata: {
            fileHash: row.file_hash,
            approval: row.approval,
            decidedAt:
              row.decided_at instanceof Date
                ? row.decided_at.toISOString()
                : (row.decided_at ?? null),
            retentionDays: days,
          },
        });
        result.approvalLogEntries += 1;
      } catch {
        result.failures.push(`audit:${brokerageId}`);
      }
    }

    if (result.failures.length === failuresBefore) {
      try {
        await query('update inspections set content_purged_at = now() where id = any($1::text[])', [ids]);
      } catch {
        result.failures.push(`inspections:${brokerageId}`);
      }
    }
  }

  logger.info('retention.done', {
    days,
    brokerages: result.brokerages,
    inspections: result.inspections,
    objectsDeleted: result.objectsDeleted,
    findingsDeleted: result.findingsDeleted,
    extractionsDeleted: result.extractionsDeleted,
    reportsDeleted: result.reportsDeleted,
    failures: result.failures.length,
  });

  return result;
}

/**
 * Register the daily 03:00 retention job on the pg-boss `retention` queue.
 * Called once from the worker at start-up.
 */
export async function registerRetentionSchedule(boss: PgBoss): Promise<void> {
  await boss.createQueue(RETENTION_QUEUE, {
    retryLimit: 1,
    retryDelay: 300,
    expireInSeconds: 3_600,
    deleteAfterSeconds: 7 * 24 * 3_600,
  });
  await boss.work(RETENTION_QUEUE, { batchSize: 1 }, async () => {
    await runRetention();
  });
  await boss.schedule(RETENTION_QUEUE, RETENTION_CRON, {}, {
    tz: RETENTION_TIMEZONE,
    singletonKey: 'daily',
  });
}
