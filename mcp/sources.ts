import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database, Statement } from '../worker/repository.ts';

/** A database source that the Worker storage layer can read from and that can run raw SQL. */
export type Source = Database & { query(sql: string): Promise<Record<string, unknown>[]> };

/** A statement that remembers its SQL and bound values, so a batch can run it later. */
export type BoundStatement = Statement & { sql: string; values: unknown[] };
type Execute = <T>(sql: string, values: unknown[]) => Promise<T[]>;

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

/** Runs SQL on a node:sqlite database. */
export function sqliteExecute(sqlite: DatabaseSync): Execute {
  return async <T>(sql: string, values: unknown[]) => sqlite.prepare(sql).all(...values as SQLInputValue[]) as T[];
}

const readOnly = 'De MCP-server leest alleen; schrijven kan via de app.';
function refuseBatch(): never { throw new Error(readOnly); }

/** A read-only source on top of a function that runs SQL. */
function source(execute: Execute): Source {
  return { prepare: statements(execute), batch: refuseBatch, query: sql => execute(sql, []) };
}

/** The local D1 of `wrangler dev`, opened read-only. */
export function localSource(file: string): Source {
  return source(sqliteExecute(new DatabaseSync(file, { readOnly: true })));
}

/** Finds the SQLite file that Wrangler uses for the local D1. */
export function localFile(root: string) {
  const directory = join(root, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
  const files = readdirSync(directory).filter(name => name.endsWith('.sqlite') && name !== 'metadata.sqlite');
  if (files.length !== 1) { throw new Error('Geen lokale D1 gevonden. Draai eerst `npm run db:migrate:local`.'); }
  return join(directory, files[0]);
}

/** The real D1 via the Cloudflare REST API. Use an API token with only the D1 Read permission. */
export function remoteSource({ accountId, databaseId, token }: { accountId: string; databaseId: string; token: string }): Source {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  return source(async <T>(sql: string, params: unknown[]): Promise<T[]> => {
    const response = await fetch(url, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    });
    const body = await response.json() as { success: boolean; errors?: { message: string }[]; result?: { results: T[] }[] };
    if (!response.ok || !body.success) { throw new Error('D1 weigerde de query: ' + (body.errors?.map(error => error.message).join('; ') || response.status)); }
    return body.result?.at(-1)?.results ?? [];
  });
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

/** The deployed D1 via the logged-in Wrangler (`wrangler login`), without a separate API token. */
export function wranglerSource(root: string): Source {
  return source(async <T>(sql: string, values: unknown[]): Promise<T[]> => {
    const { execFile } = await import('node:child_process');
    const output = await new Promise<string>((resolve, reject) => execFile(
      join(root, 'node_modules/.bin/wrangler'), ['d1', 'execute', 'DB', '--remote', '--json', '--command', inline(sql, values)],
      { cwd: root, maxBuffer: 50_000_000 },
      (error, stdout, stderr) => error ? reject(new Error('Wrangler kon de query niet uitvoeren: ' + (stderr || error.message).slice(0, 500))) : resolve(stdout)));
    const body = JSON.parse(output) as { results: T[]; success: boolean }[];
    if (!body.every(part => part.success)) { throw new Error('D1 weigerde de query.'); }
    return body.at(-1)?.results ?? [];
  });
}
