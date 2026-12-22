import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { history, snapshot } from '../src/ledger/queries.ts';
import { loadLedger, saveLedger, userId, userTables } from '../worker/repository.ts';
import { createServer, writeEnabled } from '../mcp/app.ts';
import { inline, localSource, remoteSource, wranglerSource } from '../mcp/sources.ts';
import { addBalances, findAsset } from '../mcp/balances.ts';
import { ledgerInfo, openAccount, performance, wealth } from '../mcp/queries.ts';
import { assertReadOnly, maxResultBytes, maxRows, sql } from '../mcp/sql.ts';
import { memoryDatabase, schema } from '../db/sqlite.ts';
import { sample } from './fixtures.ts';
import type { Source } from '../mcp/types/sources.ts';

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
  // A parenthesis too many may not close the subquery around the query, which would leave the rest outside the scope.
  for (const escape of ['SELECT text FROM notes) UNION SELECT text FROM (SELECT text FROM notes',
    'SELECT email FROM users) UNION ALL SELECT email FROM (SELECT email FROM users WHERE (1',
    "SELECT text FROM notes WHERE text = ')' ) UNION SELECT text FROM (SELECT text FROM notes",
    "SELECT text FROM notes WHERE text = 'x", 'SELECT text FROM notes /* ) UNION']) {
    await assert.rejects(sql(ann, escape), /niet goed zijn afgesloten/, escape);
  }
  assert.deepEqual((await sql(ann, "SELECT (1 + (2)) AS n, ')' AS p, '(' AS q -- )")).rows, [{ n: 3, p: ')', q: '(' }]);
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
  // SQLite reads $a(') as one parameter; read as the start of a string, it would hide the schema name from the check.
  for (const escape of [
    "SELECT user_id, name, $a(') FROM main.assets WHERE $b(') IS NULL",
    "SELECT email, @a(') FROM main.users WHERE @b(') IS NULL",
    "SELECT email, :a(') FROM main.users WHERE :b(') IS NULL",
    "SELECT email, #a(') FROM main.users WHERE #b(') IS NULL",
    'SELECT email, #a(") FROM main.users WHERE #b(") IS NULL',
    'SELECT email, #a(`) FROM main.users WHERE #b(`) IS NULL',
    'SELECT email, #a([) FROM main.users WHERE #b(]) IS NULL',
    'SELECT email, #a(/*) FROM main.users WHERE #b(*/) IS NULL',
    "SELECT email, $a::b(') FROM main.users WHERE $c(') IS NULL",
    'SELECT email, $a(") FROM main.users WHERE $b(") IS NULL',
    'SELECT email, $a(`) FROM main.users WHERE $b(`) IS NULL',
    'SELECT email, $a([) FROM main.users WHERE $b(]) IS NULL',
    'SELECT email, $a(/*) FROM main.users WHERE $b(*/) IS NULL',
    'SELECT email FROM users WHERE id = ?',
    'SELECT email FROM users WHERE id = ?1',
  ]) {
    await assert.rejects(sql(ann, escape), /Parameters/, escape);
  }
  assert.deepEqual((await sql(ann, "SELECT strftime('%H:%M', '2026-01-31 12:30') AS tijd, 'a@b.nl? $1 #2' AS tekst -- :x #y")).rows,
    [{ tijd: '12:30', tekst: 'a@b.nl? $1 #2' }]);
  assert.deepEqual((await sql(ann, 'SELECT (7 % 4) | 8 AS "één", 1 <> 2 AND NOT 1 != 1 AS privé')).rows, [{ één: 11, privé: 1 }]);
  assert.ok((await sql(ann, 'SELECT a.name, m.cents FROM assets a JOIN measurements m ON m.asset_id = a.id')).rows.length);
});

test('SQLite zelf weigert een schrijvende query, ook als de denylist hem zou missen', () => {
  for (const write of ["INSERT INTO notes (user_id, text) VALUES ('x', 'y')", 'UPDATE assets SET name = 1', 'DELETE FROM measurements',
    "REPLACE INTO notes (user_id, text) VALUES ('x', 'y')", 'WITH x AS (SELECT 1) DELETE FROM assets', 'DROP TABLE assets',
    'CREATE TABLE t (a)', 'PRAGMA user_version = 3', 'VACUUM']) {
    assert.throws(() => assertReadOnly(write), /alleen lezen/, write);
  }
  for (const read of ['SELECT * FROM assets', 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3) SELECT * FROM n',
    'SELECT name FROM assets ORDER BY name LIMIT 3', 'SELECT kind, COUNT(*) FROM assets GROUP BY kind']) {
    assert.doesNotThrow(() => assertReadOnly(read), read);
  }
  assert.throws(() => assertReadOnly('SELECT * FROM bestaat_niet'), /lokale controle.*bestaat_niet/);
  for (const tail of ['SELECT 1; DELETE FROM assets', 'SELECT 1 /* x */ ; DROP TABLE assets', 'SELECT 1;SELECT 2']) {
    assert.throws(() => assertReadOnly(tail), /alleen lezen/, tail);
  }
  assert.doesNotThrow(() => assertReadOnly("SELECT ';' AS teken -- slot"));
});

test('de SQL-tool laat SQLite de query controleren voordat hij de database bereikt', async () => {
  const queries: string[] = [];
  const db = { query: async (text: string) => { queries.push(text); return []; } } as unknown as Source;
  await assert.rejects(sql({ db, userId: 'ann', email: 'ann@example.nl' }, 'SELECT * FROM bestaat_niet'), /lokale controle/);
  assert.deepEqual(queries, []);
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

async function connect(db: Source, write: boolean) {
  const server = createServer(db, { email: 'ann@example.nl', write });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function text(result: Awaited<ReturnType<Client['callTool']>>) {
  return (result.content as { type: string; text: string }[])[0].text;
}

test('vermogen en rendement gebruiken de lokale datum als geen peildatum is opgegeven', async t => {
  const db = await source();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 1, 28, 12) });
  const client = await connect(db, false);
  t.after(() => client.close());

  const wealthToday = await client.callTool({ name: 'vermogen', arguments: {} });
  assert.ok(!wealthToday.isError);
  assert.equal(JSON.parse(text(wealthToday)).date, '2026-02-28');

  const wealthLater = await client.callTool({ name: 'vermogen', arguments: { datum: '2026-03-31' } });
  assert.ok(!wealthLater.isError);
  assert.equal(JSON.parse(text(wealthLater)).date, '2026-03-31');

  const performanceToday = await client.callTool({ name: 'rendement', arguments: {} });
  const performanceSameDay = await client.callTool({ name: 'rendement', arguments: { tot: '2026-02-28' } });
  const performanceLater = await client.callTool({ name: 'rendement', arguments: { tot: '2026-03-31' } });
  assert.ok(!performanceToday.isError && !performanceSameDay.isError && !performanceLater.isError);
  const performance = JSON.parse(text(performanceToday));
  assert.deepEqual(performance, JSON.parse(text(performanceSameDay)));
  assert.notDeepEqual(performance, JSON.parse(text(performanceLater)));
});

test('alleen VERMOGENTELLER_WRITE=1 zet schrijven aan', () => {
  assert.equal(writeEnabled({ VERMOGENTELLER_WRITE: '1' }), true);
  for (const value of [undefined, '', '0', 'true', 'ja', ' 1']) {
    assert.equal(writeEnabled({ VERMOGENTELLER_WRITE: value }), false, String(value));
  }
});

test('zonder schrijfvlag blijft de MCP-server alleen-lezen', async () => {
  const client = await connect(await source(), false);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).toSorted(), ['administratie', 'rendement', 'schema', 'sql', 'vermogen']);
  assert.ok(tools.every(tool => tool.annotations?.readOnlyHint === true));
  assert.doesNotMatch(client.getInstructions() ?? '', /standen_toevoegen/);

  const directory = mkdtempSync(join(tmpdir(), 'vermogenteller-test-'));
  try {
    const file = join(directory, 'd1.sqlite');
    new DatabaseSync(file).exec('CREATE TABLE t (x INTEGER CHECK (x > 0))');
    const readOnly = localSource(file);
    await assert.rejects(readOnly.batch([readOnly.prepare('INSERT INTO t VALUES (1)')]), /leest alleen/);
    await assert.rejects(readOnly.batch([readOnly.prepare('SELECT 1; INSERT INTO t VALUES (1)')]), /leest alleen/);
    assert.deepEqual(await readOnly.batch([readOnly.prepare('SELECT COUNT(*) AS n FROM t')]), [{ results: [{ __proto__: null, n: 0 }] }]);
    await assert.rejects(readOnly.query('INSERT INTO t VALUES (1)'), /readonly/);
    const writable = localSource(file, true);
    await writable.batch([writable.prepare('INSERT INTO t VALUES (?)').bind(1)]);
    await assert.rejects(writable.batch([writable.prepare('INSERT INTO t VALUES (?)').bind(2), writable.prepare('INSERT INTO nope VALUES (1)')]));
    // A failing CHECK after a successful insert rolls back the whole batch, like the revision guard does.
    await assert.rejects(writable.batch([writable.prepare('INSERT INTO t VALUES (?)').bind(2), writable.prepare('INSERT INTO t VALUES (?)').bind(-1)]), /CHECK constraint failed/);
    assert.deepEqual((await writable.query('SELECT x FROM t')).map(row => row.x), [1]);
    // The sql tool runs through query, which stays read-only even with the write flag.
    await assert.rejects(writable.query('INSERT INTO t VALUES (3)'), /readonly/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('met schrijfvlag voegt standen_toevoegen standen toe na een voorvertoning', async () => {
  const db = await source();
  const client = await connect(db, true);
  const tools = (await client.listTools()).tools;
  const tool = tools.find(item => item.name === 'standen_toevoegen')!;
  assert.equal(tool.annotations?.readOnlyHint, false);
  // With overschrijven the tool changes stored balances and removes contributions, so a client should warn about it.
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
  assert.match(tool.description ?? '', /Let op: met overschrijven wijzig je bestaande bedragen en kun je inleg verwijderen\./);
  assert.match(client.getInstructions() ?? '', /overschrijven alleen aan als de gebruiker/);
  assert.ok(tools.filter(item => item !== tool).every(item => item.annotations?.readOnlyHint === true));
  assert.match(client.getInstructions() ?? '', /standen_toevoegen/);

  const standen = [{ datum: '2025-12-31', centen: 450_000 }, { datum: '2026-01-31', centen: 1 }, { datum: '2026-04-30', centen: 800_000, inleg: 20_000 }];
  const preview = JSON.parse(text(await client.callTool({ name: 'standen_toevoegen', arguments: { post: 'SPAARREKENING', standen } })));
  assert.equal(preview.saved, false);
  assert.equal(preview.post.id, 'save');
  assert.deepEqual(preview.counts, { new: 2, overwrite: 0, skip: 1, invalid: 0 });
  assert.deepEqual(preview.rows.map((row: { status: string }) => row.status), ['new', 'skip', 'new']);
  assert.equal(preview.rows[1].existing, 500_000);
  assert.equal(preview.rows[2].contributionFrom, '2026-03-31');
  const { userId: ann } = await openAccount(db, 'ann@example.nl');
  assert.equal((await loadLedger(db, ann)).revision, 1);

  const missing = await client.callTool({ name: 'standen_toevoegen', arguments: { post: 'save', standen, opslaan: true } });
  assert.equal(missing.isError, true);
  assert.match(text(missing), /revisie/);
  assert.equal((await loadLedger(db, ann)).revision, 1);

  const saved = JSON.parse(text(await client.callTool({ name: 'standen_toevoegen', arguments: { post: 'save', standen, opslaan: true, revisie: preview.revisie } })));
  assert.deepEqual([saved.saved, saved.revisie, saved.added, saved.overwritten, saved.skipped], [true, 2, 2, 0, 1]);
  assert.deepEqual(saved.latest, { date: '2026-04-30', cents: 800_000 });
  const stored = await loadLedger(db, ann);
  assert.equal(stored.revision, 2);
  assert.deepEqual(history(stored.data, 'save').map(row => [row.date, row.cents]),
    [['2025-12-31', 450_000], ['2026-01-31', 500_000], ['2026-02-28', 560_000], ['2026-03-31', 770_050], ['2026-04-30', 800_000]]);
  assert.ok(stored.data.contributions.some(row => row.assetId === 'save' && row.from === '2026-03-31' && row.to === '2026-04-30' && row.cents === 20_000));
  const bob = await openAccount(db, 'bob@example.nl');
  assert.equal((await loadLedger(db, bob.userId)).revision, 1);
});

test('standen_toevoegen schrijft niets bij een conflict of een ongeldige regel', async () => {
  const db = await source();
  const ann = await openAccount(db, 'ann@example.nl');
  const now = '2026-12-01';
  const conflict = addBalances(ann, { post: 'save', standen: [{ datum: '2026-04-30', centen: 1 }], opslaan: true, revisie: 0 }, now);
  await assert.rejects(conflict, /gewijzigd.*Vraag een nieuwe voorvertoning op\./s);

  const standen = [{ datum: '2026-04-30', centen: 1 }, { datum: '2027-01-31', centen: 2 }, { datum: '2026-05-31', centen: 1.5 }, { datum: '2026-04-30', centen: 3 }];
  const preview = await addBalances(ann, { post: 'save', standen }, now);
  assert.equal(preview.counts.invalid, 3);
  assert.deepEqual(preview.rows.filter(row => row.status === 'invalid').map(row => row.error),
    ['Deze datum ligt in de toekomst.', 'Ongeldig bedrag.', 'Deze datum komt vaker voor.']);
  await assert.rejects(addBalances(ann, { post: 'save', standen, opslaan: true, revisie: 1 }, now), {
    message: [
      'Er is niets opgeslagen, want 3 regels zijn ongeldig:',
      '2027-01-31: Deze datum ligt in de toekomst.',
      '2026-05-31: Ongeldig bedrag.',
      '2026-04-30: Deze datum komt vaker voor.',
    ].join('\n'),
  });

  const debt = await addBalances(ann, { post: 'loan', standen: [{ datum: '2026-04-30', centen: -5 }] }, now);
  assert.match(String(debt.rows[0].error), /positief/);
  assert.equal((await loadLedger(db, ann.userId)).revision, 1);

  // A save that loses the race against another write is refused by saveLedger itself.
  const raced: Source = { ...db, batch: async statements => {
    await saveLedger(db, ann.userId, 1, (await loadLedger(db, ann.userId)).data);
    return db.batch(statements);
  } };
  await assert.rejects(addBalances({ ...ann, db: raced }, { post: 'save', standen: [{ datum: '2026-04-30', centen: 1 }], opslaan: true, revisie: 1 }, now), /Vraag een nieuwe voorvertoning op/);
  assert.equal((await loadLedger(db, ann.userId)).revision, 2);
  assert.equal(history((await loadLedger(db, ann.userId)).data, 'save').at(-1)!.date, '2026-03-31');
});

test('standen_toevoegen overschrijft alleen met overschrijven en vindt posten op id of naam', async () => {
  const db = await source();
  const ann = await openAccount(db, 'ann@example.nl');
  const standen = [{ datum: '2026-02-28', centen: 555_000 }];
  assert.equal((await addBalances(ann, { post: 'save', standen, opslaan: true, revisie: 1 }, '2026-04-30')).added, 0);
  assert.equal((await loadLedger(db, ann.userId)).revision, 1);
  const saved = await addBalances(ann, { post: ' spaarrekening ', standen, overschrijven: true, opslaan: true, revisie: 1 }, '2026-04-30');
  assert.deepEqual([saved.overwritten, saved.revisie], [1, 2]);
  assert.equal(history((await loadLedger(db, ann.userId)).data, 'save').find(row => row.date === '2026-02-28')!.cents, 555_000);

  const data = (await loadLedger(db, ann.userId)).data;
  assert.equal(findAsset(data, 'loan').name, '=Studieschuld');
  assert.throws(() => findAsset(data, 'Hypotheek'), /geen post Hypotheek.*Spaarrekening \(save\)/);
  const twice = { ...data, assets: [...data.assets, { ...data.assets[0], id: 'save2' }] };
  assert.throws(() => findAsset(twice, 'Spaarrekening'), /meerdere posten/);
});

test('vermogen geeft de id per post terug', async () => {
  const ann = await openAccount(await source(), 'ann@example.nl');
  assert.deepEqual((await wealth(ann, '2026-02-28')).rows.map(row => row.id), ['save', 'loan', 'fund']);
});

test('de REST-bron schrijft een batch in één verzoek en weigert zonder schrijfvlag', async () => {
  const bodies: unknown[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ success: true, result: [{ results: [] }, { results: [] }] }));
  }) as typeof fetch;
  try {
    const settings = { accountId: 'a', databaseId: 'd', token: 't' };
    const readOnly = remoteSource(settings);
    await assert.rejects(readOnly.batch([readOnly.prepare('DELETE FROM notes')]), /leest alleen/);
    await assert.rejects(readOnly.batch([readOnly.prepare('SELECT 1; DELETE FROM notes')]), /leest alleen/);
    // A batch of reads goes as one request too, and returns the rows of each statement.
    assert.deepEqual(await readOnly.batch([readOnly.prepare('SELECT 1'), readOnly.prepare('SELECT ?').bind(2)]), [{ results: [] }, { results: [] }]);
    assert.deepEqual(bodies.splice(0), [{ batch: [{ sql: 'SELECT 1', params: [] }, { sql: 'SELECT ?', params: [2] }] }]);
    const db = remoteSource(settings, true);
    await db.batch([db.prepare('INSERT INTO notes VALUES (?, ?)').bind('u', null), db.prepare('DELETE FROM notes WHERE x = ?').bind(3)]);
    assert.deepEqual(bodies, [{ batch: [{ sql: 'INSERT INTO notes VALUES (?, ?)', params: ['u', null] }, { sql: 'DELETE FROM notes WHERE x = ?', params: [3] }] }]);
  } finally {
    globalThis.fetch = original;
  }
});

/** A fake Wrangler in a temporary root: it logs its arguments and the imported SQL file, and fails on a file with FAIL in it. */
function fakeWrangler() {
  const root = mkdtempSync(join(tmpdir(), 'vermogenteller-wrangler-'));
  const log = join(root, 'log.txt');
  mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
  const script = join(root, 'node_modules/.bin/wrangler');
  writeFileSync(script, `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
case "$*" in
  *SLOW*) exec sleep 10 ;;
  *BIG*) head -c 20000 /dev/zero | tr '\\0' x; exit 0 ;;
esac
for arg in "$@"; do
  case "$arg" in
    --file=*) file="\${arg#--file=}"; echo "FILE $file" >> '${log}'; cat "$file" >> '${log}'
      if grep -q FAIL "$file"; then echo 'CHECK constraint failed: ok = 1' >&2; exit 1; fi ;;
  esac
done
echo '[{"success":true,"results":[{"x":1}]}]'
`);
  chmodSync(script, 0o755);
  return { root, log: () => readFileSync(log, 'utf8') };
}

test('de Wrangler-bron importeert een batch als één SQL-bestand en ruimt het op', async () => {
  const fake = fakeWrangler();
  try {
    const readOnly = wranglerSource(fake.root);
    await assert.rejects(readOnly.batch([readOnly.prepare('DELETE FROM notes')]), /leest alleen/);
    await assert.rejects(readOnly.batch([readOnly.prepare('SELECT 1;\nDELETE FROM notes')]), /leest alleen/);
    // With the write flag such a statement is no read either, so it goes to the file import and never to --command.
    assert.deepEqual(await wranglerSource(fake.root, true).batch([readOnly.prepare('SELECT 1; DELETE FROM notes')]), [{ results: [] }]);
    assert.deepEqual(await readOnly.query('SELECT 1 AS x'), [{ x: 1 }]);
    // A batch of reads goes as one command, with or without the write flag, since an imported file returns no rows.
    assert.deepEqual(await readOnly.batch([readOnly.prepare('SELECT ? AS x').bind("Ann's")]), [{ results: [{ x: 1 }] }]);
    assert.deepEqual(await wranglerSource(fake.root, true).batch([readOnly.prepare('SELECT 2')]), [{ results: [{ x: 1 }] }]);
    await assert.rejects(readOnly.batch([readOnly.prepare('SELECT 1'), readOnly.prepare('SELECT 2')]), /niet voor elke query/);

    const db = wranglerSource(fake.root, true);
    await db.batch([db.prepare('INSERT INTO notes VALUES (?, ?, ?)').bind('u', null, "Ann's"), db.prepare('DELETE FROM notes WHERE x = ?').bind(3)]);
    const log = fake.log();
    assert.match(log, /d1 execute DB --remote --json --command SELECT 1 AS x/);
    assert.match(log, /--json --command SELECT 'Ann''s' AS x;\n/);
    assert.match(log, /d1 execute DB --remote --file=\S+batch\.sql --yes/);
    assert.match(log, /INSERT INTO notes VALUES \('u', NULL, 'Ann''s'\);\nDELETE FROM notes WHERE x = 3;\n/);
    const file = /^FILE (.*)$/m.exec(log)![1];
    assert.equal(existsSync(dirname(file)), false);

    await assert.rejects(db.batch([db.prepare("INSERT INTO notes VALUES ('FAIL')")]), /CHECK constraint failed/);
    const failed = [...fake.log().matchAll(/^FILE (.*)$/gm)].at(-1)![1];
    assert.equal(existsSync(dirname(failed)), false);
  } finally {
    rmSync(fake.root, { recursive: true, force: true });
  }
});

test('standen_toevoegen verwijdert met inleg null de inleg van een overschreven stand', async () => {
  const db = await source();
  const ann = await openAccount(db, 'ann@example.nl');
  const before = (await loadLedger(db, ann.userId)).data;
  const period = before.contributions.find(row => row.assetId === 'loan' && row.to === '2026-02-28')!;
  const cents = history(before, 'loan').find(row => row.date === '2026-02-28')!.cents;
  const request = { post: 'loan', standen: [{ datum: '2026-02-28', centen: cents, inleg: null }], overschrijven: true };

  const preview = await addBalances(ann, request, '2026-04-30');
  assert.deepEqual(preview.rows, [{ date: '2026-02-28', cents, contribution: null, status: 'overwrite', existing: cents, removedContribution: period.cents }]);
  const saved = await addBalances(ann, { ...request, opslaan: true, revisie: preview.revisie }, '2026-04-30');
  assert.deepEqual([saved.saved, saved.overwritten], [true, 1]);
  const after = (await loadLedger(db, ann.userId)).data;
  assert.equal(after.contributions.some(row => row.assetId === 'loan'), false);
  assert.equal(after.contributions.length, before.contributions.length - 1);
});

test('de MCP-server leest zonder schrijfvlag een administratie uit de lokale D1 in één momentopname', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vermogenteller-test-'));
  try {
    const file = join(directory, 'd1.sqlite');
    new DatabaseSync(file).exec(schema());
    const writable = localSource(file, true);
    const user = await userId(writable, 'ann@example.nl');
    await saveLedger(writable, user, 0, sample());
    const stored = await loadLedger(localSource(file), user);
    assert.equal(stored.revision, 1);
    assert.equal(stored.data.assets.length, sample().assets.length);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('de SQL-tool haalt bij de bron hoogstens één rij meer op dan hij teruggeeft, en kort te grote antwoorden in', async () => {
  const db = await source();
  const queries: string[] = [];
  const ann = await openAccount({ ...db, query: text => {
    queries.push(text);
    return db.query(text);
  } }, 'ann@example.nl');
  // An endless recursion stops at the limit instead of running until the database gives up.
  const endless = await sql(ann, 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT i FROM n');
  assert.deepEqual([endless.rows.length, endless.truncated, endless.rows.at(-1)?.i], [maxRows, true, maxRows]);
  assert.match(queries.at(-1)!, new RegExp(`LIMIT ${maxRows + 1}$`));
  const few = await sql(ann, 'SELECT id FROM assets ORDER BY id DESC');
  assert.deepEqual([few.rows.map(row => row.id), few.truncated], [['save', 'loan', 'fund'], false]);
  // Rows that together are too large for one answer are cut off at a whole row, and marked as cut off.
  const wide = await sql(ann, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100) SELECT i, printf('%.*c', 20000, 'x') AS t FROM n");
  assert.equal(wide.truncated, true);
  assert.ok(wide.rows.length > 0 && wide.rows.length < 100);
  assert.ok(JSON.stringify(wide.rows).length <= maxResultBytes);
});

test('de lokale bron stopt een query die te lang duurt of een te groot resultaat geeft', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vermogenteller-test-'));
  try {
    const file = join(directory, 'd1.sqlite');
    new DatabaseSync(file).exec('CREATE TABLE t (x INTEGER)');
    const db = localSource(file, false, { timeoutMs: 1000, maxBytes: 10_000 });
    assert.deepEqual(await db.query('SELECT 1 AS a'), [{ a: 1 }]);
    const started = Date.now();
    await assert.rejects(db.query('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT COUNT(*) FROM n'), /langer dan 1 seconde/);
    assert.ok(Date.now() - started < 5000);
    await assert.rejects(db.query("SELECT printf('%.*c', 20000, 'x') AS t"), /groter dan/);
    await assert.rejects(db.query('SELECT * FROM nope'), /no such table/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('de REST-bron begrenst de duur en de grootte van een query', async () => {
  const original = globalThis.fetch;
  const settings = { accountId: 'a', databaseId: 'd', token: 't' };
  try {
    globalThis.fetch = (async (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    })) as typeof fetch;
    await assert.rejects(remoteSource(settings, false, { timeoutMs: 100, maxBytes: 10_000 }).query('SELECT 1'), /langer dan/);
    globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, result: [{ results: [{ t: 'x'.repeat(20_000) }] }] }))) as typeof fetch;
    await assert.rejects(remoteSource(settings, false, { timeoutMs: 1000, maxBytes: 10_000 }).query('SELECT 1'), /groter dan/);
  } finally {
    globalThis.fetch = original;
  }
});

test('de Wrangler-bron begrenst de duur en de grootte van een query', async () => {
  const fake = fakeWrangler();
  try {
    await assert.rejects(wranglerSource(fake.root, false, { timeoutMs: 300, maxBytes: 10_000 }).query('SELECT SLOW'), /langer dan/);
    await assert.rejects(wranglerSource(fake.root, false, { timeoutMs: 5000, maxBytes: 10_000 }).query('SELECT BIG'), /groter dan/);
  } finally {
    rmSync(fake.root, { recursive: true, force: true });
  }
});
