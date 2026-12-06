// The D1 interface of the repository on top of node:sqlite. The Worker tests, the MCP server and local use share it,
// so the repository has a second adapter besides the real D1. A batch only takes statements built by statements(),
// since it reads their SQL and values back (asBound).
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database, Statement } from '../worker/repository.ts';

/** A statement that remembers its SQL and bound values, so a batch can run it later. */
export type BoundStatement = Statement & { sql: string; values: unknown[] };
export type Execute = <T>(sql: string, values: unknown[]) => Promise<T[]>;
export type Batch = Database['batch'];

/** Builds the D1 statement interface on top of a function that runs SQL with values and returns the rows. */
export function statements(execute: Execute) {
  const statement = (sql: string, values: unknown[] = []): BoundStatement => ({
    sql, values,
    bind: (...next) => statement(sql, next),
    all: async <T>() => ({ results: await execute<T>(sql, values) }),
    first: async <T>() => (await execute<T>(sql, values))[0] ?? null,
  });
  return (sql: string) => statement(sql);
}

/** The statements of a batch with their SQL and values; every source builds them with statements(). */
export function asBound(batch: Statement[]) {
  return batch as BoundStatement[];
}

/** Runs SQL on a node:sqlite database. */
export function sqliteExecute(sqlite: DatabaseSync): Execute {
  return async <T>(sql: string, values: unknown[]) => sqlite.prepare(sql).all(...values as SQLInputValue[]) as T[];
}

/**
 * Runs statements on a node:sqlite database in one transaction, like a D1 batch, and returns the rows of each.
 * Within the transaction SQLite reads one snapshot, so a batch of reads is consistent.
 */
export function sqliteBatch(sqlite: DatabaseSync): Batch {
  return async batch => {
    const results: { results: unknown[] }[] = [];
    sqlite.exec('BEGIN');
    try {
      for (const { sql, values } of asBound(batch)) {
        results.push({ results: sqlite.prepare(sql).all(...values as SQLInputValue[]) });
      }
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
    return results;
  };
}

const migrations = new URL('../migrations/', import.meta.url);

/** All migrations in name order, which together describe the current schema. */
export function schema() {
  return readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()
    .map(name => readFileSync(new URL(name, migrations), 'utf8')).join('\n');
}

/** An in-memory D1-like database with the schema from migrations/. */
export function memoryDatabase(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema());
  return { sqlite, prepare: statements(sqliteExecute(sqlite)), batch: sqliteBatch(sqlite) };
}
