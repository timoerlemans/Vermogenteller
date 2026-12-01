import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from '../src/ledger.ts';
import { saveLedger, userId } from '../worker/repository.ts';
import { inline, type Source } from '../mcp/sources.ts';
import { ledgerInfo, openAccount, performance, sql, userTables, wealth } from '../mcp/tools.ts';
import { memoryDatabase } from './d1.ts';
import { sample } from './fixtures.ts';

async function source(): Promise<Source> {
  const db = memoryDatabase();
  await saveLedger(db, await userId(db, 'Ann@example.nl'), 0, sample());
  await saveLedger(db, await userId(db, 'bob@example.nl'), 0, { ...sample(), notes: [{ date: '2026-01-31', text: 'van Bob' }] });
  return { ...db, query: async text => db.sqlite.prepare(text).all().map(row => ({ ...row })) };
}

test('de MCP-tools rekenen hetzelfde als de app', async () => {
  const db = await source();
  const ann = await openAccount(db, 'ANN@example.nl');
  const info = { ...await ledgerInfo(ann) };
  assert.deepEqual([info.email, info.revision, info.assets], ['ann@example.nl', 1, sample().assets.length]);
  const date = sample().measurements.map(row => row.date).sort().at(-1)!;
  const result = await wealth(ann, date);
  assert.equal(result.total, snapshot(sample(), date).total);
  assert.equal(result.rows.length, snapshot(sample(), date).rows.length);
  assert.ok(Array.isArray((await performance(ann, date)).months));
  await assert.rejects(openAccount(db, 'carol@example.nl'), /geen gebruiker/);
});

test('de SQL-tool staat alleen één leesquery toe', async () => {
  const ann = await openAccount(await source(), 'ann@example.nl');
  const { rows } = await sql(ann, 'SELECT COUNT(*) AS n FROM assets;');
  assert.equal(rows[0].n, sample().assets.length);
  assert.ok((await sql(ann, 'with x as (select 1 as a) select a from x')).rows.length);
  await assert.rejects(sql(ann, 'DELETE FROM assets'), /Alleen/);
  await assert.rejects(sql(ann, 'SELECT 1; DROP TABLE assets'), /Alleen/);
  for (const write of [
    'WITH x AS (SELECT 1) DELETE FROM assets',
    'WITH x AS (SELECT 1) UPDATE assets SET name = 1',
    'with x as (select 1) insert into notes select * from notes',
    'WITH x AS (SELECT 1) REPLACE INTO notes SELECT * FROM notes',
    'SELECT 1 /* x */ ; DELETE FROM assets',
    "WITH x AS (SELECT 'a') DELETE FROM assets -- ;",
  ]) {
    await assert.rejects(sql(ann, write), /Alleen/, write);
  }
  assert.equal((await sql(ann, 'SELECT COUNT(*) AS n FROM assets')).rows[0].n, sample().assets.length);
  assert.ok((await sql(ann, "SELECT replace(name, 'a', 'b') AS r, 'delete' AS woord, updated_at FROM ledgers JOIN assets USING (user_id)")).rows.length);
});

test('de SQL-tool ziet alleen de gegevens van de eigen gebruiker', async () => {
  const db = await source();
  const ann = await openAccount(db, 'ann@example.nl');
  for (const table of ['users', ...userTables]) {
    const column = table === 'users' ? 'id' : 'user_id';
    const { rows } = await sql(ann, `SELECT DISTINCT ${column} AS id FROM ${table}`);
    assert.ok(rows.every(row => row.id === ann.userId), table);
  }
  assert.deepEqual((await sql(ann, 'SELECT email FROM users')).rows, [{ email: 'ann@example.nl' }]);
  assert.deepEqual((await sql(ann, "SELECT COUNT(*) AS n FROM notes WHERE text = 'van Bob'")).rows, [{ n: 0 }]);
  assert.deepEqual((await sql(ann, '/* eerst */ WITH x AS (SELECT email FROM users) SELECT * FROM x')).rows, [{ email: 'ann@example.nl' }]);
  assert.deepEqual((await sql(ann, 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3) SELECT COUNT(*) AS c FROM n, users')).rows, [{ c: 3 }]);
  assert.deepEqual((await sql(ann, 'SELECT (SELECT COUNT(*) FROM users) AS n FROM (SELECT * FROM users)')).rows, [{ n: 1 }]);
  await assert.rejects(sql(ann, 'WITH users AS (SELECT * FROM users) SELECT * FROM users'), /duplicate/);
  for (const escape of [
    'SELECT email FROM main.users',
    'SELECT email FROM "main"."users"',
    'SELECT email FROM MAIN . users',
    'SELECT email FROM [main].users',
    'SELECT email FROM `main`.users',
    'SELECT * FROM temp.sqlite_master',
    'SELECT * FROM dbstat',
  ]) {
    await assert.rejects(sql(ann, escape), /zonder schema/, escape);
  }
  assert.ok((await sql(ann, 'SELECT a.name, m.cents FROM assets a JOIN measurements m ON m.asset_id = a.id')).rows.length);
});

test('elke tabel met gebruikersgegevens is afgeschermd in de SQL-tool', async () => {
  const db = memoryDatabase();
  const tables = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(row => row.name);
  assert.deepEqual(tables.toSorted(), ['users', ...userTables].toSorted());
});

test('parameters worden veilig als SQL-literals ingevoegd', () => {
  assert.equal(inline('SELECT ? , ?, ?, ?', ["o'brien", 12, null, true]), "SELECT 'o''brien' , 12, NULL, 1");
  assert.throws(() => inline('SELECT ?', []), /Te weinig/);
});
