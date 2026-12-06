import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrap } from '../src/domain/result.ts';
import { mergeGoals } from '../src/ledger/goals.ts';
import { ProblemError } from '../src/domain/result.ts';
import { blank } from '../src/ledger/model.ts';
import type { Asset, Goal, Ledger } from '../src/types/ledger.ts';
import { createLedgerSession } from '../src/ledgerSession.ts';
import { ConflictError } from '../src/storage.ts';

const assets: Asset[] = [
  { id: 'a', name: 'Spaarrekening', kind: 'savings' },
  { id: 'b', name: 'Beleggingen', kind: 'investment' },
];
const buffer: Goal = { id: 'g1', name: 'Buffer', cents: 500000, assetIds: ['a'] };
const house: Goal = { id: 'g2', name: 'Huis', cents: 4000000, assetIds: ['a', 'b'] };

function names(goals: Goal[]) {
  return goals.map(goal => goal.name + ' ' + goal.cents);
}

test('een nieuw doel uit een tweede sessie blijft staan naast een eigen nieuw doel', () => {
  const trip: Goal = { id: 'g3', name: 'Reis', cents: 300000, assetIds: ['a'] };
  const car: Goal = { id: 'g4', name: 'Auto', cents: 900000, assetIds: ['b'] };
  assert.deepEqual(names(unwrap(mergeGoals([buffer], [buffer, trip], [buffer, car], assets))), ['Buffer 500000', 'Reis 300000', 'Auto 900000']);
});

test('een eigen wijziging en een andere wijziging elders aan een ander doel blijven allebei', () => {
  const merged = unwrap(mergeGoals([buffer, house], [{ ...buffer, cents: 600000 }, house], [buffer, { ...house, name: 'Woning' }], assets));
  assert.deepEqual(names(merged), ['Buffer 600000', 'Woning 4000000']);
});

test('een doel dat elders is verwijderd en hier niet is gewijzigd, blijft weg', () => {
  assert.deepEqual(names(unwrap(mergeGoals([buffer, house], [buffer, house], [buffer], assets))), ['Buffer 500000']);
});

test('een eigen verwijdering gaat door als het doel elders niet is gewijzigd', () => {
  assert.deepEqual(names(unwrap(mergeGoals([buffer, house], [buffer], [buffer, house], assets))), ['Buffer 500000']);
});

test('dezelfde wijziging aan beide kanten is geen conflict, en de volgorde van posten telt niet', () => {
  const both = { ...house, cents: 4500000, assetIds: ['b', 'a'] };
  assert.deepEqual(names(unwrap(mergeGoals([house], [both], [{ ...both, assetIds: ['a', 'b'] }], assets))), ['Huis 4500000']);
});

test('twee bewerkingen aan hetzelfde doel geven een conflict met beide versies', () => {
  const mine = { ...buffer, cents: 600000 };
  const theirs = { ...buffer, cents: 700000 };
  assert.deepEqual(mergeGoals([buffer], [mine], [theirs], assets),
    { ok: false, error: { code: 'goalConflict', conflicts: [{ reason: 'changed', mine, theirs }] } });
});

test('een eigen wijziging aan een doel dat elders is verwijderd, is een conflict', () => {
  const mine = { ...house, cents: 1 };
  assert.deepEqual(mergeGoals([buffer, house], [buffer, mine], [buffer], assets),
    { ok: false, error: { code: 'goalConflict', conflicts: [{ reason: 'changed', mine, theirs: undefined }] } });
});

test('een nieuw eigen doel met een post die elders is verwijderd, is een conflict', () => {
  const fresh: Goal = { id: 'g5', name: 'Nieuw', cents: 1, assetIds: ['b'] };
  assert.deepEqual(mergeGoals([], [fresh], [], [assets[0]]),
    { ok: false, error: { code: 'goalConflict', conflicts: [{ reason: 'removedPost', mine: fresh, theirs: undefined }] } });
});

test('een eigen verwijdering van een doel dat elders is gewijzigd, is een conflict', () => {
  const theirs = { ...house, cents: 1 };
  assert.deepEqual(mergeGoals([buffer, house], [buffer], [buffer, theirs], assets),
    { ok: false, error: { code: 'goalConflict', conflicts: [{ reason: 'changed', mine: undefined, theirs }] } });
});

test('de eigen volgorde blijft, ook als de doelen elders anders staan', () => {
  assert.deepEqual(names(unwrap(mergeGoals([buffer, house], [house, buffer], [buffer, house], assets))), ['Huis 4000000', 'Buffer 500000']);
});

/** A server that takes one save elsewhere before the first save of the session arrives. */
function serverWithChangeElsewhere(start: Ledger, elsewhere: (data: Ledger) => Ledger) {
  let stored = { revision: 1, data: start };
  let changed = false;
  return {
    get stored() { return stored; },
    port: {
      async load() { return { ...stored, email: 'ann@example.nl', ledger: 'ann' }; },
      async store(expected: number, data: Ledger) {
        if (!changed) {
          changed = true;
          stored = { revision: stored.revision + 1, data: elsewhere(stored.data) };
        }
        if (expected !== stored.revision) {
          throw new ConflictError('De administratie is elders gewijzigd.');
        }
        stored = { revision: stored.revision + 1, data };
        return stored;
      },
    },
  };
}

test('na een conflict houdt opslaan een doel dat een tweede sessie intussen heeft toegevoegd, en het meetritme van daar', async () => {
  const start: Ledger = { ...blank(), assets, preferences: { ...blank().preferences, goals: [buffer] } };
  const server = serverWithChangeElsewhere(start, data => ({ ...data, preferences: { ...data.preferences, rhythm: 'week', goals: [buffer, house] } }));
  const session = createLedgerSession(server.port);
  await session.load();
  const trip: Goal = { id: 'g3', name: 'Reis', cents: 300000, assetIds: ['a'] };
  await session.save(current => ({ ...current, preferences: { ...current.preferences, goals: unwrap(mergeGoals([buffer], [buffer, trip], current.preferences.goals, current.assets)) } }));
  assert.deepEqual(names(server.stored.data.preferences.goals), ['Buffer 500000', 'Reis 300000', 'Huis 4000000']);
  assert.equal(server.stored.data.preferences.rhythm, 'week');
});

test('na een conflict wordt een nieuw doel met een post die de tweede sessie heeft verwijderd niet opgeslagen', async () => {
  const start: Ledger = { ...blank(), assets };
  const server = serverWithChangeElsewhere(start, data => ({ ...data, assets: [assets[0]] }));
  const session = createLedgerSession(server.port);
  await session.load();
  const fresh: Goal = { id: 'g5', name: 'Nieuw', cents: 1, assetIds: ['b'] };
  await assert.rejects(session.save(current => ({ ...current, preferences: { ...current.preferences, goals: unwrap(mergeGoals([], [fresh], current.preferences.goals, current.assets)) } })), (error: unknown) => error instanceof ProblemError && error.problem.code === 'goalConflict');
  assert.deepEqual(server.stored.data.preferences.goals, []);
});
