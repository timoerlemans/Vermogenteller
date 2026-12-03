import { DatabaseSync } from 'node:sqlite';
import { sqliteBatch, sqliteExecute, statements } from '../mcp/sources.ts';
import { schema } from '../mcp/tools.ts';
import type { Database } from '../worker/repository.ts';

/** An in-memory D1-like database with the schema from migrations/. */
export function memoryDatabase(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema());
  return { sqlite, prepare: statements(sqliteExecute(sqlite)), batch: sqliteBatch(sqlite) };
}
