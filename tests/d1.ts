import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { sqliteExecute, statements, type BoundStatement } from '../mcp/sources.ts';
import type { Database } from '../worker/repository.ts';

/** An in-memory D1-like database with the schema from migrations/. */
export function memoryDatabase(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  return {
    sqlite,
    prepare: statements(sqliteExecute(sqlite)),
    async batch(batch) {
      sqlite.exec('BEGIN');
      try {
        for (const { sql, values } of batch as BoundStatement[]) {
          sqlite.prepare(sql).run(...values as SQLInputValue[]);
        }
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
      return batch.map(() => ({ success: true }));
    },
  };
}
