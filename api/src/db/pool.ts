import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

import { env } from '../config/env.js';

const DEFAULT_DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/addycheck';

/** Anything that can run a parameterised query: the pool, a transaction client or a fake in tests. */
export type Db = Pick<PoolClient, 'query'>;

function createPool(): Pool {
  const created = new Pool({
    connectionString: env.databaseUrl ?? DEFAULT_DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'addycheck-api',
  });
  // Never log the connection string or query parameters: they contain tenant data.
  created.on('error', (error: Error) => {
    console.error(`[db] idle client error: ${error.message}`);
  });
  return created;
}

/**
 * Live binding: `setPool` swaps the pool for the process (used by tests). Production code
 * always uses the pool created here, which connects lazily on the first query.
 */
export let pool: Pool = createPool();

export function setPool(next: Pool | null): void {
  pool = next ?? createPool();
}

export async function closePool(): Promise<void> {
  await pool.end();
}

export async function query<T extends QueryResultRow>(
  sql: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const result: QueryResult<T> = await pool.query<T>(sql, params as unknown[]);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow>(
  sql: string,
  params: readonly unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

/**
 * Runs `fn` in a single transaction on one connection. Rolls back on any throw, including
 * ApiError, so a rejected request never leaves a reservation or a half-written inspection.
 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch (rollbackError) {
      console.error(`[db] rollback failed: ${(rollbackError as Error).message}`);
    }
    throw error;
  } finally {
    client.release();
  }
}
