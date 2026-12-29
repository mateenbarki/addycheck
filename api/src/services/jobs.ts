import { newId } from '../db/ids.js';
import type { Db } from '../db/pool.js';

/**
 * Job queue rows read by the worker (src/worker). The API only enqueues.
 *
 * Worker claim (single statement, safe with several workers):
 *   update jobs set status = 'running', attempts = attempts + 1, locked_at = now()
 *    where id = (select id from jobs
 *                 where status = 'queued' and available_at <= now()
 *                 order by created_at
 *                 for update skip locked
 *                 limit 1)
 *   returning id, inspection_id, attempts;
 */

export async function enqueueInspection(db: Db, inspectionId: string): Promise<void> {
  await db.query(
    `insert into jobs (id, inspection_id, status, attempts, available_at)
     values ($1, $2, 'queued', 0, now())
     on conflict (inspection_id) do nothing`,
    [newId('job'), inspectionId],
  );
}

/** Puts an existing job back on the queue (retry). */
export async function requeueInspection(db: Db, inspectionId: string): Promise<void> {
  await db.query(
    `update jobs
        set status = 'queued', attempts = 0, locked_at = null, available_at = now(),
            last_error = null, updated_at = now()
      where inspection_id = $1`,
    [inspectionId],
  );
}
