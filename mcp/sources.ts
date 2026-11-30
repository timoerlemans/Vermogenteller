import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { Database, Statement } from '../worker/repository.ts'

/** Een databasebron die de opslaglaag van de Worker kan lezen en ruwe SQL kan uitvoeren. */
export type Source = Database & { query(sql: string): Promise<Record<string, unknown>[]> }

const readOnly = 'De MCP-server leest alleen; schrijven kan via de app.'
function refuseBatch(): never { throw new Error(readOnly) }

/** De lokale D1 van `wrangler dev`, alleen-lezen geopend. */
export function localSource(file: string): Source {
  const sqlite = new DatabaseSync(file, { readOnly: true })
  const statement = (sql: string, values: unknown[] = []): Statement => ({
    bind: (...next) => statement(sql, next),
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values as SQLInputValue[]) as T[] }),
    first: async <T>() => (sqlite.prepare(sql).get(...values as SQLInputValue[]) ?? null) as T | null,
  })
  return {
    prepare: sql => statement(sql),
    batch: refuseBatch,
    query: async sql => sqlite.prepare(sql).all() as Record<string, unknown>[],
  }
}

/** Zoekt het SQLite-bestand dat Wrangler voor de lokale D1 gebruikt. */
export function localFile(root: string) {
  const directory = join(root, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject')
  const files = readdirSync(directory).filter(name => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
  if (files.length !== 1) throw new Error('Geen lokale D1 gevonden. Draai eerst `npm run db:migrate:local`.')
  return join(directory, files[0])
}

/** De echte D1 via de Cloudflare REST API. Gebruik een API-token met alleen het recht D1 Read. */
export function remoteSource({ accountId, databaseId, token }: { accountId: string; databaseId: string; token: string }): Source {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`
  async function run<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const response = await fetch(url, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    })
    const body = await response.json() as { success: boolean; errors?: { message: string }[]; result?: { results: T[] }[] }
    if (!response.ok || !body.success) throw new Error('D1 weigerde de query: ' + (body.errors?.map(error => error.message).join('; ') || response.status))
    return body.result?.at(-1)?.results ?? []
  }
  const statement = (sql: string, values: unknown[] = []): Statement => ({
    bind: (...next) => statement(sql, next),
    all: async <T>() => ({ results: await run<T>(sql, values) }),
    first: async <T>() => (await run<T>(sql, values))[0] ?? null,
  })
  return { prepare: sql => statement(sql), batch: refuseBatch, query: sql => run(sql) }
}
