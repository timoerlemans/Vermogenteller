import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, moveAsset, setLoan } from '../src/ledger.ts';
import { ConflictError, loadLedger, saveLedger, userId } from '../worker/repository.ts';
import { memoryDatabase } from './d1.ts';
import { sample, sorted } from './fixtures.ts';

test('een nieuwe gebruiker begint met een lege administratie op revisie 0', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'Ann@Example.nl');

  assert.equal(await userId(db, 'ann@example.nl'), user);
  assert.deepEqual(await loadLedger(db, user), { revision: 0, data: blank() });
});

test('een administratie komt ongewijzigd terug uit de database', async () => {
  const db = memoryDatabase();
  const user = await userId(db, 'ann@example.nl');
  const data = moveAsset(sample(), 'fund', -1);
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
  await saveLedger(db, user, 1, setLoan(sample(), 'loan', undefined));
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
