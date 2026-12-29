import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { closePool, pool } from './pool.js';

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

export function migrationsDir(): string {
  const configured = process.env['MIGRATIONS_DIR'];
  return configured && configured.trim().length > 0 ? configured : DEFAULT_MIGRATIONS_DIR;
}

/**
 * Applies `migrations/*.sql` in filename order and records each file in schema_migrations.
 * One transaction per file; a failure rolls that file back and aborts the run.
 */
export async function migrate(log: (message: string) => void = console.log): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('select pg_advisory_lock(hashtext($1))', ['addycheck:migrations']);
    await client.query(
      `create table if not exists schema_migrations (
         filename text primary key,
         applied_at timestamptz not null default now()
       )`,
    );
    const existing = await client.query<{ filename: string }>('select filename from schema_migrations');
    const done = new Set(existing.rows.map((row) => row.filename));
    const files = (await readdir(migrationsDir())).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(migrationsDir(), file), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations (filename) values ($1)', [file]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`migration ${file} failed: ${(error as Error).message}`);
      }
      applied.push(file);
      log(`[migrate] applied ${file}`);
    }
    if (applied.length === 0) log('[migrate] database is up to date');
    return applied;
  } finally {
    try {
      await client.query('select pg_advisory_unlock(hashtext($1))', ['addycheck:migrations']);
    } finally {
      client.release();
    }
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  migrate()
    .then(async () => {
      await closePool();
    })
    .catch(async (error: unknown) => {
      console.error(`[migrate] ${(error as Error).message}`);
      await closePool().catch(() => undefined);
      process.exitCode = 1;
    });
}
