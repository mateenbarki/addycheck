/**
 * pg-boss worker process (`npm run worker`, same image as the API).
 *
 * One queue: `inspection`. Concurrency comes from WORKER_CONCURRENCY (default 2).
 * Temporary failures are retried 3 times with backoff (queue policy); inspections
 * stuck in `processing` for more than 15 minutes are failed by a sweeper interval and
 * their quota is released. SIGTERM/SIGINT stop gracefully.
 */

import { pathToFileURL } from 'node:url';

import { PgBoss, type Job } from 'pg-boss';

import { env } from '../config/env.js';
import { closePool, query } from '../db/pool.js';
import {
  TemporaryInspectionError,
  defaultLogger,
  runInspection,
  type PipelineLogger,
} from '../pipeline/run.js';
import { failInspection, writeAudit } from '../pipeline/store.js';
import { releaseQuota } from '../services/quota.js';
import { registerRetentionSchedule } from './retention.js';

export const INSPECTION_QUEUE = 'inspection';
export const DEFAULT_CONCURRENCY = 2;
export const MAX_CONCURRENCY = 16;
export const TEMPORARY_RETRIES = 3;
export const RETRY_DELAY_SECONDS = 60;
export const STUCK_INSPECTION_MINUTES = 15;
export const SWEEP_INTERVAL_MS = 60_000;
export const JOBS_POLL_INTERVAL_MS = 2_000;

/**
 * The API enqueues by inserting into `jobs` (services/jobs.ts) and may also publish to
 * the pg-boss `inspection` queue. The worker drains both so either path runs.
 */
export function shouldDrainJobsTable(): boolean {
  return (process.env['WORKER_DRAIN_JOBS_TABLE'] ?? 'true').toLowerCase() !== 'false';
}

export interface InspectionJobData {
  inspectionId: string;
}

/** Accept `{ inspectionId }` (canonical) plus a couple of forgiving aliases. */
export function parseInspectionJob(data: unknown): string | null {
  if (typeof data === 'string') {
    const trimmed = data.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (data !== null && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    for (const key of ['inspectionId', 'inspection_id', 'id']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim().length > 0) return value.trim();
    }
  }
  return null;
}

export function workerConcurrency(): number {
  const raw = process.env['WORKER_CONCURRENCY'];
  const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, parsed);
}

/**
 * Fail inspections that have been `processing` for too long (worker crash, killed
 * pod, lost job) and release their reserved quota. Returns the number failed.
 */
export async function sweepStuckInspections(
  options: { minutes?: number; logger?: PipelineLogger } = {},
): Promise<number> {
  const minutes = options.minutes ?? STUCK_INSPECTION_MINUTES;
  const logger = options.logger ?? defaultLogger;

  const stuck = await query<{ id: string; brokerage_id: string }>(
    `update inspections
        set status = 'failed',
            error_code = 'timeout',
            error_message = 'Processing did not finish in time.',
            updated_at = now()
      where status = 'processing'
        and updated_at < now() - ($1::int * interval '1 minute')
      returning id, brokerage_id`,
    [minutes],
  );
  if (stuck.length === 0) return 0;

  const ids = stuck.map((row) => row.id);
  try {
    await query(
      `update jobs
          set status = 'failed',
              last_error = 'stuck',
              updated_at = now()
        where inspection_id = any($1::text[])
          and status in ('queued', 'running')`,
      [ids],
    );
  } catch {
    logger.warn('worker.job_marker_failed', { count: ids.length });
  }

  for (const row of stuck) {
    try {
      await releaseQuota(row.id);
    } catch {
      logger.warn('worker.release_quota_failed', { inspectionId: row.id });
    }
    try {
      await writeAudit({
        brokerageId: row.brokerage_id,
        actorUserId: null,
        action: 'inspection.failed',
        targetType: 'inspection',
        targetId: row.id,
        metadata: { errorCode: 'timeout', stuckMinutes: minutes },
      });
    } catch {
      logger.warn('worker.audit_failed', { inspectionId: row.id });
    }
  }

  logger.warn('worker.stuck_failed', { count: stuck.length, minutes });
  return stuck.length;
}

async function handleInspectionJob(
  job: Job<InspectionJobData>,
  logger: PipelineLogger,
): Promise<void> {
  const inspectionId = parseInspectionJob(job.data);
  if (inspectionId === null) {
    logger.error('worker.bad_payload', { jobId: job.id });
    return;
  }

  try {
    const outcome = await runInspection(inspectionId);
    logger.info('worker.job_done', {
      inspectionId,
      status: outcome.status,
      result: outcome.result,
      findings: outcome.findings,
    });
  } catch (error) {
    if (!(error instanceof TemporaryInspectionError)) throw error;

    if (job.retryCount < TEMPORARY_RETRIES) {
      logger.warn('worker.retry', {
        inspectionId,
        attempt: job.retryCount + 1,
        code: error.code,
      });
      throw error;
    }

    // Last attempt: stop the inspection here instead of leaving it `processing`.
    logger.error('worker.retries_exhausted', { inspectionId, code: error.code });
    try {
      await failInspection({
        inspectionId,
        errorCode: error.code,
        message: error.message,
      });
    } catch {
      logger.warn('worker.fail_write_failed', { inspectionId });
    }
    try {
      await releaseQuota(inspectionId);
    } catch {
      logger.warn('worker.release_quota_failed', { inspectionId });
    }
  }
}

interface JobRow {
  id: string;
  inspection_id: string;
  attempts: number;
}

/**
 * Claim one queued row from the `jobs` table. Single statement, safe with several
 * workers (`for update skip locked`), as documented in services/jobs.ts.
 */
export async function claimJobRow(): Promise<JobRow | null> {
  const rows = await query<JobRow>(
    `update jobs
        set status = 'running', attempts = attempts + 1, locked_at = now(), updated_at = now()
      where id = (
        select id from jobs
         where status = 'queued' and available_at <= now()
         order by created_at
         for update skip locked
         limit 1
      )
      returning id, inspection_id, attempts`,
  );
  return rows[0] ?? null;
}

async function runJobRow(row: JobRow, logger: PipelineLogger): Promise<void> {
  try {
    const outcome = await runInspection(row.inspection_id);
    await query(
      `update jobs set status = 'done', locked_at = null, last_error = null, updated_at = now()
        where id = $1`,
      [row.id],
    );
    logger.info('worker.job_row_done', {
      inspectionId: row.inspection_id,
      status: outcome.status,
      result: outcome.result,
    });
  } catch (error) {
    const temporary = error instanceof TemporaryInspectionError;
    const message = error instanceof Error ? error.message : String(error);
    if (temporary && row.attempts < TEMPORARY_RETRIES) {
      const delaySeconds = RETRY_DELAY_SECONDS * 2 ** Math.max(0, row.attempts - 1);
      await query(
        `update jobs
            set status = 'queued',
                available_at = now() + ($2::int * interval '1 second'),
                locked_at = null,
                last_error = $3,
                updated_at = now()
          where id = $1`,
        [row.id, delaySeconds, message.slice(0, 500)],
      );
      logger.warn('worker.job_row_retry', {
        inspectionId: row.inspection_id,
        attempt: row.attempts,
      });
      return;
    }
    await query(
      `update jobs set status = 'failed', locked_at = null, last_error = $2, updated_at = now()
        where id = $1`,
      [row.id, message.slice(0, 500)],
    );
    try {
      await failInspection({
        inspectionId: row.inspection_id,
        errorCode: temporary ? 'timeout' : 'internal_error',
        message,
      });
      await releaseQuota(row.inspection_id);
    } catch {
      logger.warn('worker.job_row_fail_write_failed', { inspectionId: row.inspection_id });
    }
    logger.error('worker.job_row_failed', { inspectionId: row.inspection_id });
  }
}

export interface WorkerHandle {
  boss: PgBoss;
  stop: () => Promise<void>;
}

export interface StartWorkerOptions {
  logger?: PipelineLogger;
  concurrency?: number;
  connectionString?: string;
}

/** Start pg-boss, register the inspection queue, the retention cron and the sweeper. */
export async function startWorker(options: StartWorkerOptions = {}): Promise<WorkerHandle> {
  const logger = options.logger ?? defaultLogger;
  const connectionString = options.connectionString ?? env.databaseUrl;
  if (connectionString === null || connectionString === undefined || connectionString.length === 0) {
    throw new Error('DATABASE_URL is not configured, so the worker cannot start.');
  }
  const concurrency = options.concurrency ?? workerConcurrency();

  const boss = new PgBoss({ connectionString, max: concurrency + 4 });
  boss.on('error', (error: Error) => {
    logger.error('worker.pgboss_error', { message: error.message });
  });

  await boss.start();
  await boss.createQueue(INSPECTION_QUEUE, {
    retryLimit: TEMPORARY_RETRIES,
    retryDelay: RETRY_DELAY_SECONDS,
    retryBackoff: true,
    expireInSeconds: STUCK_INSPECTION_MINUTES * 60,
    deleteAfterSeconds: 7 * 24 * 3_600,
  });

  await boss.work<InspectionJobData>(
    INSPECTION_QUEUE,
    { batchSize: 1, localConcurrency: concurrency, pollingIntervalSeconds: 2 },
    async (jobs) => {
      for (const job of jobs) {
        await handleInspectionJob(job, logger);
      }
    },
  );

  await registerRetentionSchedule(boss);

  // Drain the `jobs` table the API writes to (services/jobs.ts enqueueInspection).
  let jobsPollerStopped = false;
  const inFlight = new Set<string>();
  const drainJobsTable = async (): Promise<void> => {
    if (jobsPollerStopped) return;
    try {
      while (inFlight.size < concurrency) {
        const row = await claimJobRow();
        if (row === null) break;
        inFlight.add(row.inspection_id);
        void runJobRow(row, logger)
          .catch((error: unknown) => {
            logger.error('worker.job_row_crashed', {
              message: error instanceof Error ? error.message : String(error),
            });
          })
          .finally(() => {
            inFlight.delete(row.inspection_id);
          });
      }
    } catch (error) {
      logger.warn('worker.jobs_poll_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (!jobsPollerStopped) {
        setTimeout(() => {
          void drainJobsTable();
        }, JOBS_POLL_INTERVAL_MS).unref?.();
      }
    }
  };
  const jobsPollerEnabled = shouldDrainJobsTable();
  if (jobsPollerEnabled) void drainJobsTable();

  const sweeper = setInterval(() => {
    void sweepStuckInspections({ logger }).catch((error: unknown) => {
      logger.error('worker.sweep_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }, SWEEP_INTERVAL_MS);
  sweeper.unref?.();

  // Catch anything left over from a previous crashed process at boot.
  await sweepStuckInspections({ logger }).catch(() => 0);

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    jobsPollerStopped = true;
    clearInterval(sweeper);
    logger.info('worker.stopping');
    try {
      await boss.stop({ graceful: true, timeout: 30_000 });
    } catch {
      logger.warn('worker.stop_failed');
    }
    await closePool().catch(() => undefined);
  };

  logger.info('worker.started', { queue: INSPECTION_QUEUE, concurrency });
  return { boss, stop };
}

async function main(): Promise<void> {
  const handle = await startWorker();
  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    defaultLogger.info('worker.signal', { signal });
    void handle
      .stop()
      .then(() => {
        process.exit(0);
      })
      .catch(() => {
        process.exit(1);
      });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && import.meta.url === pathToFileURL(entryPoint).href) {
  main().catch((error: unknown) => {
    defaultLogger.error('worker.start_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  });
}
