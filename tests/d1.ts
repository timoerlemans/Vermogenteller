import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database, Statement } from '../worker/repository.ts';

/** An in-memory D1-like database with the schema from migrations/. */
export function memoryDatabase(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  const statement = (sql: string, values: unknown[] = []): Statement & { run(): void } => ({
    bind: (...next) => statement(sql, next),
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values as SQLInputValue[]) as T[] }),
    first: async <T>() => (sqlite.prepare(sql).get(...values as SQLInputValue[]) ?? null) as T | null,
    run: () => { sqlite.prepare(sql).run(...values as SQLInputValue[]); },
  });
  return {
    sqlite,
    prepare: sql => statement(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        for (const item of statements) { (item as ReturnType<typeof statement>).run(); }
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
      return statements.map(() => ({ success: true }));
    },
  };
}
