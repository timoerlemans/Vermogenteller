import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { sqliteBatch, sqliteExecute, statements } from '../mcp/sources.ts';
import type { Database } from '../worker/repository.ts';

/** An in-memory D1-like database with the schema from migrations/. */
export function memoryDatabase(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  return { sqlite, prepare: statements(sqliteExecute(sqlite)), batch: sqliteBatch(sqlite) };
}
