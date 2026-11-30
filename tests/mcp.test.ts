import test from 'node:test'
import assert from 'node:assert/strict'
import { snapshot } from '../src/ledger.ts'
import { saveLedger, userId } from '../worker/repository.ts'
import { inline, type Source } from '../mcp/sources.ts'
import { performance, sql, users, wealth } from '../mcp/tools.ts'
import { memoryDatabase } from './d1.ts'
import { sample } from './fixtures.ts'

async function source(): Promise<Source> {
  const db = memoryDatabase()
  await saveLedger(db, await userId(db, 'Ann@example.nl'), 0, sample())
  return { ...db, query: async text => db.sqlite.prepare(text).all() as Record<string, unknown>[] }
}

test('de MCP-tools rekenen hetzelfde als de app', async () => {
  const db = await source()
  assert.deepEqual((await users(db)).map(row => [row.email, row.revision]), [['ann@example.nl', 1]])
  const date = sample().measurements.map(row => row.date).sort().at(-1)!
  const result = await wealth(db, 'ANN@example.nl', date)
  assert.equal(result.total, snapshot(sample(), date).total)
  assert.equal(result.rows.length, snapshot(sample(), date).rows.length)
  assert.ok(Array.isArray((await performance(db, 'ann@example.nl', date)).months))
  await assert.rejects(wealth(db, 'bob@example.nl'), /geen gebruiker/)
})

test('de SQL-tool staat alleen één leesquery toe', async () => {
  const db = await source()
  const { rows } = await sql(db, 'SELECT COUNT(*) AS n FROM assets;')
  assert.equal(rows[0].n, sample().assets.length)
  assert.ok((await sql(db, 'with x as (select 1 as a) select a from x')).rows.length)
  await assert.rejects(sql(db, 'DELETE FROM assets'), /Alleen/)
  await assert.rejects(sql(db, 'SELECT 1; DROP TABLE assets'), /Alleen/)
})

test('parameters worden veilig als SQL-literals ingevoegd', () => {
  assert.equal(inline('SELECT ? , ?, ?, ?', ["o'brien", 12, null, true]), "SELECT 'o''brien' , 12, NULL, 1")
  assert.throws(() => inline('SELECT ?', []), /Te weinig/)
})
