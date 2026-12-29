import { randomUUID } from 'node:crypto';

/**
 * Prefixed, URL-safe identifiers (`ins_1f0c...`). The database has the same defaults;
 * generating them in the application lets us reference a row (for example the usage
 * reservation) before it is inserted.
 */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

/** Rejects empty/oversized client supplied keys before they reach the database. */
export function isPlausibleKey(value: string, maxLength = 200): boolean {
  return value.length > 0 && value.length <= maxLength && /^[\x21-\x7e]+$/.test(value);
}
