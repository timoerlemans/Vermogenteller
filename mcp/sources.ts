import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database, Statement } from '../worker/repository.ts';

/** A database source that the Worker storage layer can read from and that can run raw SQL. */
export type Source = Database & { query(sql: string): Promise<Record<string, unknown>[]> };

/** A statement that remembers its SQL and bound values, so a batch can run it later. */
export type BoundStatement = Statement & { sql: string; values: unknown[] };
type Execute = <T>(sql: string, values: unknown[]) => Promise<T[]>;
type Batch = Database['batch'];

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
function asBound(batch: Statement[]) {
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

const readOnly = 'De MCP-server leest alleen; schrijven kan via de app.';

/**
 * Without the write flag a source still runs a batch of reads, since the storage layer reads a ledger in one batch;
 * any other statement is refused. Only the storage layer builds batches: raw SQL from the sql tool goes through query.
 */
function readingOnly(batch: Batch): Batch {
  return async statements => {
    if (!readsOnly(statements)) { throw new Error(readOnly); }
    return batch(statements);
  };
}

/**
 * Whether every statement is a single SELECT. A semicolon is refused anywhere in the SQL, since Wrangler runs the
 * statements as one command with write access, where a second statement after a SELECT would write. Values are bound
 * apart from the SQL, so a semicolon in a value does not count.
 */
function readsOnly(statements: Statement[]) {
  return asBound(statements).every(({ sql }) => /^\s*SELECT\b[^;]*$/i.test(sql));
}

/** A source on top of a function that runs SQL and one that runs a batch; without write it only reads. */
function source(execute: Execute, batch: Batch, write: boolean): Source {
  return { prepare: statements(execute), batch: write ? batch : readingOnly(batch), query: sql => execute(sql, []) };
}

/**
 * The local D1 of `wrangler dev`, opened read-only unless write is set.
 * With write set, raw SQL still goes through a separate read-only connection, so the sql tool cannot write.
 * A batch is one SQLite transaction on a single connection, so its reads come from one snapshot.
 */
export function localSource(file: string, write = false): Source {
  const readerDatabase = new DatabaseSync(file, { readOnly: true });
  const reader = sqliteExecute(readerDatabase);
  // query and a batch share the read-only connection; a batch runs synchronously, so no query can come in between.
  if (!write) { return source(reader, sqliteBatch(readerDatabase), false); }
  const writer = new DatabaseSync(file);
  return { ...source(sqliteExecute(writer), sqliteBatch(writer), true), query: sql => reader(sql, []) };
}

/** Finds the SQLite file that Wrangler uses for the local D1. */
export function localFile(root: string) {
  const directory = join(root, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
  const files = readdirSync(directory).filter(name => name.endsWith('.sqlite') && name !== 'metadata.sqlite');
  if (files.length !== 1) { throw new Error('Geen lokale D1 gevonden. Draai eerst `npm run db:migrate:local`.'); }
  return join(directory, files[0]);
}

type D1Response<T> = { success: boolean; errors?: { message: string }[]; result?: { results: T[] }[] };

/**
 * The real D1 via the Cloudflare REST API. Reading needs an API token with D1 Read, writing one with D1 Edit.
 * A batch goes to the query endpoint as one batch request, which D1 runs as one transaction: on a temporary D1 a batch
 * that ends in a failing CHECK left nothing behind, and a batch of reads sees one version.
 */
export function remoteSource({ accountId, databaseId, token }: { accountId: string; databaseId: string; token: string }, write = false): Source {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  const post = async <T>(body: unknown) => {
    const response = await fetch(url, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json() as D1Response<T>;
    if (!response.ok || !result.success) { throw new Error('D1 weigerde de query: ' + (result.errors?.map(error => error.message).join('; ') || response.status)); }
    return result.result ?? [];
  };
  const batch: Batch = async statements => {
    const parts = await post({ batch: asBound(statements).map(({ sql, values }) => ({ sql, params: values })) });
    return parts.map(part => ({ results: part.results ?? [] }));
  };
  return source(async <T>(sql: string, params: unknown[]) => (await post<T>({ sql, params })).at(-1)?.results ?? [], batch, write);
}

/** Inlines parameters as SQL literals, for sources without bound parameters. */
export function inline(sql: string, values: unknown[]) {
  let index = 0;
  return sql.replace(/\?/g, () => {
    if (index >= values.length) { throw new Error('Te weinig parameters voor de query.'); }
    const value = values[index++];
    if (value === null || value === undefined) { return 'NULL'; }
    if (typeof value === 'number' && Number.isFinite(value)) { return String(value); }
    if (typeof value === 'boolean') { return value ? '1' : '0'; }
    return "'" + String(value).replaceAll("'", "''") + "'";
  });
}

/** Runs Wrangler and returns its standard output; a failure keeps stdout and stderr, where D1 reports the cause. */
async function wrangler(root: string, args: string[]) {
  const { execFile } = await import('node:child_process');
  return new Promise<string>((resolve, reject) => execFile(
    join(root, 'node_modules/.bin/wrangler'), ['d1', 'execute', 'DB', '--remote', ...args],
    { cwd: root, maxBuffer: 50_000_000 },
    (error, stdout, stderr) => error
      ? reject(new Error('Wrangler kon de query niet uitvoeren: ' + [stderr, stdout, error.message].filter(Boolean).join('\n').slice(0, 2000)))
      : resolve(stdout)));
}

/**
 * The deployed D1 via the logged-in Wrangler (`wrangler login`), without a separate API token.
 * With write set, a batch becomes a temporary SQL file that Wrangler imports with --file, which D1 applies all or nothing.
 * Without it, a batch of reads goes as one --command, which Wrangler sends to the query endpoint as one request with
 * the rows of each statement in order; D1 runs that request without other writes in between. This follows from the
 * source of Wrangler and the D1 documentation; the tests use a fake Wrangler, not a remote D1.
 */
export function wranglerSource(root: string, write = false): Source {
  const run = async <T>(sql: string) => {
    const body = JSON.parse(await wrangler(root, ['--json', '--command', sql])) as { results: T[]; success: boolean }[];
    if (!body.every(part => part.success)) { throw new Error('D1 weigerde de query.'); }
    return body;
  };
  const read: Batch = async statements => {
    const parts = await run(asBound(statements).map(({ sql, values }) => inline(sql, values) + ';').join('\n'));
    if (parts.length !== statements.length) { throw new Error('D1 gaf niet voor elke query een antwoord.'); }
    return parts.map(part => ({ results: part.results ?? [] }));
  };
  const batch: Batch = async statements => {
    const directory = mkdtempSync(join(tmpdir(), 'vermogenteller-'));
    try {
      const file = join(directory, 'batch.sql');
      writeFileSync(file, asBound(statements).map(({ sql, values }) => inline(sql, values) + ';\n').join(''));
      await wrangler(root, ['--file=' + file, '--yes']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
    return statements.map(() => ({ results: [] }));
  };
  return source(async <T>(sql: string, values: unknown[]): Promise<T[]> => (await run<T>(inline(sql, values))).at(-1)?.results ?? [],
    // An imported file returns no rows, so a batch of reads goes as a command, with or without the write flag.
    write ? async statements => (readsOnly(statements) ? read : batch)(statements) : read, write);
}
