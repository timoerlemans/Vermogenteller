import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrap } from '../src/domain/result.ts';
import { blank } from '../src/ledger/model.ts';
import { moveAsset, setLoan } from '../src/ledger/operations.ts';
import { ConflictError, InvalidLedgerError, loadLedger, saveLedger, userId } from '../worker/repository.ts';
import { memoryDatabase } from '../db/sqlite.ts';
import { sample, sorted } from './fixtures.ts';
import type { Database, Statement } from '../worker/types/database.ts';

test('een nieuwe gebruiker begint met een lege administratie op revisie 0', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'Ann@Example.nl');

  assert.equal(await userId(db, 'ann@example.nl'), user);
  assert.deepEqual(await loadLedger(db, user), { revision: 0, data: blank() });
});

test('het opzoeken van een bestaande gebruiker schrijft niets', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  const queries: string[] = [];
  let batches = 0;
  const counting: Database = {
    prepare: query => { queries.push(query); return db.prepare(query); },
    batch: statements => { batches++; return db.batch(statements); },
  };
  assert.equal(await userId(counting, 'Ann@example.nl'), user);
  assert.equal(batches, 0);
  assert.ok(queries.every(query => /^SELECT\b/.test(query)), queries.join('\n'));
});

test('twee gelijktijdige eerste verzoeken van een nieuwe gebruiker krijgen dezelfde id', async () => {
  const db = memoryDatabase();
  const [first, second] = await Promise.all([userId(db, 'ann@example.nl'), userId(db, 'Ann@example.nl')]);
  assert.equal(first, second);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>())?.n, 1);
});

test('een administratie komt ongewijzigd terug uit de database', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  const data = unwrap(moveAsset(sample(), 'fund', -1));
  data.preferences = { ...data.preferences, rhythm: 'week', chart: 'bar', includeDebtReturn: false, milestoneStep: 2_500_000,
    goals: [...data.preferences.goals, { id: 'vrij', name: 'Schuldenvrij', cents: 0, assetIds: ['loan'] }] };
  data.preferences.goals[0].assetIds = ['fund', 'save'];

  assert.deepEqual(await saveLedger(db, user, 0, data), { revision: 1, data });
  const stored = await loadLedger(db, user);
  assert.equal(stored.revision, 1);
  assert.deepEqual(sorted(stored.data), sorted(data));
  assert.deepEqual(stored.data.assets.map(asset => asset.id), data.assets.map(asset => asset.id));
});

test('een lening verdwijnt uit D1 als je hem weghaalt', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  await saveLedger(db, user, 0, sample());
  await saveLedger(db, user, 1, unwrap(setLoan(sample(), 'loan', undefined)));
  assert.equal((await loadLedger(db, user)).data.assets.find(asset => asset.id === 'loan')?.loan, undefined);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM loan_terms').get()?.count, 0);
});

test('opslaan met een verouderde revisie wordt geweigerd en verandert niets', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  const data = sample();
  await saveLedger(db, user, 0, data);

  await assert.rejects(saveLedger(db, user, 0, blank()), ConflictError);
  assert.deepEqual(sorted((await loadLedger(db, user)).data), sorted(data));
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM revision_guard').get()!.count, 0);
  assert.equal((await saveLedger(db, user, 1, blank())).revision, 2);
  assert.deepEqual(await loadLedger(db, user), { revision: 2, data: blank() });
});

test('gebruikers zien elkaars administratie niet', async () => {
  const db = memoryDatabase();
  const ann = await userId(db, 'ann@example.nl');
  const bob = await userId(db, 'bob@example.nl');
  await saveLedger(db, ann, 0, sample());
  await saveLedger(db, bob, 0, blank());

  assert.equal((await loadLedger(db, ann)).data.assets.length, 3);
  assert.deepEqual((await loadLedger(db, bob)).data, blank());
});

/**
 * A database on which a save in another request runs right after the first call of the code under test has answered,
 * like a save that lands between two queries of a load. A D1 batch is one transaction, so a save cannot land inside it.
 */
function saveBetweenCalls(db: Database, save: () => Promise<unknown>): Database {
  let pending: (() => Promise<unknown>) | null = save;
  async function after<T>(result: Promise<T>) {
    const value = await result;
    const run = pending;
    pending = null;
    if (run) {
      await run();
    }
    return value;
  }
  type Wrapped = Statement & { inner: Statement };
  const wrap = (inner: Statement): Wrapped => ({
    inner,
    bind: (...values) => wrap(inner.bind(...values)),
    all: () => after(inner.all()),
    first: () => after(inner.first()),
  }) as Wrapped;
  return {
    prepare: sql => wrap(db.prepare(sql)),
    batch: statements => after(db.batch(statements.map(statement => (statement as Wrapped).inner))),
  };
}

test('een opslag die tijdens het laden landt, mengt de revisie en de rijen niet', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  const before = sample();
  await saveLedger(db, user, 0, before);
  const after = { ...blank(), notes: [{ date: '2026-12-01', text: 'Alles verkocht' }] };
  const stored = await loadLedger(saveBetweenCalls(db, () => saveLedger(db, user, 1, after)), user);
  assert.equal((await loadLedger(db, user)).revision, 2);
  // The whole ledger was read in the one call before the save, so it is revision 1 with its own rows.
  assert.equal(stored.revision, 1);
  assert.deepEqual(sorted(stored.data), sorted(before));
});

test('de repository valideert zelf en slaat een ongeldige administratie niet op', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  await saveLedger(db, user, 0, sample());
  const broken = { ...sample(), measurements: [{ assetId: 'bestaat-niet', date: '2026-01-31', cents: 100 }] };

  await assert.rejects(saveLedger(db, user, 1, broken), InvalidLedgerError);
  await assert.rejects(saveLedger(db, user, 1, { assets: 'geen lijst' }), InvalidLedgerError);
  // A bug inside the validation is not reported as an invalid ledger.
  const trap = { ...sample(), get assets(): never { throw new TypeError('kapot'); } };
  await assert.rejects(saveLedger(db, user, 1, trap), TypeError);
  const stored = await loadLedger(db, user);
  assert.equal(stored.revision, 1);
  assert.deepEqual(sorted(stored.data), sorted(sample()));
});

test('een ongeldige opgeslagen administratie geeft een fout zonder de namen van posten', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  const data = sample();
  await saveLedger(db, user, 0, data);
  const asset = data.assets[0];
  // A bug that stored a broken row; the error goes to the Worker logs, so it may name the rule but not the user's data.
  await db.batch([db.prepare('UPDATE assets SET color = ? WHERE user_id = ? AND id = ?').bind('geen kleur', user, asset.id)]);

  const error = await loadLedger(db, user).then(() => assert.fail('het laden had moeten falen'), (failure: unknown) => failure);
  assert.ok(error instanceof Error);
  assert.match(error.message, /assetColor/);
  assert.match(error.message, /assets\[0\]/);
  assert.ok(!error.message.includes(asset.name), error.message);
});
