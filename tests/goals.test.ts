import test from 'node:test';
import assert from 'node:assert/strict';
import { GoalConflictError, mergeGoals, type Asset, type Goal } from '../src/ledger.ts';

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
  assert.deepEqual(names(mergeGoals([buffer], [buffer, trip], [buffer, car], assets)), ['Buffer 500000', 'Reis 300000', 'Auto 900000']);
});

test('een eigen wijziging en een andere wijziging elders aan een ander doel blijven allebei', () => {
  const merged = mergeGoals([buffer, house], [{ ...buffer, cents: 600000 }, house], [buffer, { ...house, name: 'Woning' }], assets);
  assert.deepEqual(names(merged), ['Buffer 600000', 'Woning 4000000']);
});

test('een doel dat elders is verwijderd en hier niet is gewijzigd, blijft weg', () => {
  assert.deepEqual(names(mergeGoals([buffer, house], [buffer, house], [buffer], assets)), ['Buffer 500000']);
});

test('een eigen verwijdering gaat door als het doel elders niet is gewijzigd', () => {
  assert.deepEqual(names(mergeGoals([buffer, house], [buffer], [buffer, house], assets)), ['Buffer 500000']);
});

test('dezelfde wijziging aan beide kanten is geen conflict, en de volgorde van posten telt niet', () => {
  const both = { ...house, cents: 4500000, assetIds: ['b', 'a'] };
  assert.deepEqual(names(mergeGoals([house], [both], [{ ...both, assetIds: ['a', 'b'] }], assets)), ['Huis 4500000']);
});

test('twee bewerkingen aan hetzelfde doel geven een conflict met beide versies', () => {
  const mine = { ...buffer, cents: 600000 };
  const theirs = { ...buffer, cents: 700000 };
  assert.throws(() => mergeGoals([buffer], [mine], [theirs], assets), (error: unknown) => {
    assert.ok(error instanceof GoalConflictError);
    assert.deepEqual(error.conflicts, [{ mine, theirs }]);
    assert.match(error.message, /Buffer/);
    return true;
  });
});

test('een eigen wijziging aan een doel dat elders is verwijderd, is een conflict', () => {
  const mine = { ...house, cents: 1 };
  assert.throws(() => mergeGoals([buffer, house], [buffer, mine], [buffer], assets),
    (error: unknown) => error instanceof GoalConflictError && error.conflicts[0].theirs === undefined && error.conflicts[0].mine === mine);
});

test('een nieuw eigen doel met een post die elders is verwijderd, is een conflict', () => {
  const fresh: Goal = { id: 'g5', name: 'Nieuw', cents: 1, assetIds: ['b'] };
  assert.throws(() => mergeGoals([], [fresh], [], [assets[0]]), GoalConflictError);
});
