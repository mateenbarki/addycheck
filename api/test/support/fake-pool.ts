import type { Db } from '../../src/db/pool.js';

/**
 * Tiny in-memory stand-in for the pg pool / transaction client. Tests describe the rows a
 * given statement should return; every statement is recorded so tests can assert on the SQL
 * that was (or was not) issued. No database is involved.
 */

export interface FakeResult {
  rows: Record<string, unknown>[];
  rowCount?: number;
}

export type FakeHandler = (sql: string, params: unknown[]) => FakeResult | undefined;

export interface RecordedQuery {
  sql: string;
  params: unknown[];
}

export interface FakeDb {
  query: Db['query'];
  queries: RecordedQuery[];
  /** How many statements matched `pattern`. */
  count(pattern: RegExp): number;
  /** SQL of the statements that matched, in order. */
  matching(pattern: RegExp): string[];
  /** Parameters of the first statement matching `pattern`. */
  paramsFor(pattern: RegExp): unknown[];
  /** A connection-compatible client for withTransaction(). */
  connect(): Promise<FakeDb & { release: () => void }>;
  end(): Promise<void>;
}

export function createFakeDb(handler: FakeHandler = () => undefined): FakeDb {
  const queries: RecordedQuery[] = [];

  const db: FakeDb = {
    query: (async (sql: string, params?: unknown[]) => {
      const text = typeof sql === 'string' ? sql : String(sql);
      const values = params ?? [];
      queries.push({ sql: text, params: values });
      const result = handler(text, values) ?? { rows: [] };
      return {
        rows: result.rows,
        rowCount: result.rowCount ?? result.rows.length,
        command: 'SELECT',
        oid: 0,
        fields: [],
      };
    }) as Db['query'],
    queries,
    count: (pattern) => queries.filter((entry) => pattern.test(entry.sql)).length,
    matching: (pattern) => queries.filter((entry) => pattern.test(entry.sql)).map((entry) => entry.sql),
    paramsFor: (pattern) => queries.find((entry) => pattern.test(entry.sql))?.params ?? [],
    connect: async () => Object.assign(db, { release: () => undefined }),
    end: async () => undefined,
  };

  return db;
}
