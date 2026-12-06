import assert from 'node:assert/strict';
import { test } from 'node:test';
import { err, ok, ProblemError, unwrap } from '../src/domain/result.ts';
import { parseCents } from '../src/domain/money.ts';
import { mergeGoals, readGoals } from '../src/ledger/goals.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset } from '../src/ledger/operations.ts';
import { errorMessage, fieldText, problemText } from '../src/messages.ts';
import type { Goal } from '../src/types/ledger.ts';

test('een probleem krijgt pas bij het tonen een Nederlandse tekst', () => {
  assert.deepEqual(parseCents('veel'), err({ code: 'amountFormat' }));
  assert.equal(problemText({ code: 'amountFormat' }), 'Vul een bedrag in, bijvoorbeeld 1.250,50.');
  assert.equal(problemText({ code: 'assetMissing' }), 'Deze post bestaat niet meer.');
  assert.equal(fieldText(undefined), undefined);
  assert.equal(fieldText({ code: 'nameMissing' }), 'Geef de post een naam.');
});

test('een fout in een spaardoel noemt het veld en het doel', () => {
  const data = unwrap(addAsset(blank(), { id: 'cash', name: 'Spaarrekening', kind: 'savings' }, '2026-01-31', 100_000));
  const goal = { id: 'g', name: 'Buffer', amount: '5.000', assetIds: ['cash'] };
  const named = readGoals(data.assets, [goal, { ...goal, id: 'h', name: '' }]);
  assert.ok(!named.ok);
  assert.equal(problemText(named.error), 'Controleer de naam van spaardoel 2. Geef het spaardoel een naam.');
  const zero = readGoals(data.assets, [{ ...goal, amount: '0' }]);
  assert.ok(!zero.ok);
  assert.equal(problemText(zero.error), 'Controleer het streefbedrag van spaardoel Buffer. Een streefbedrag van € 0 kan alleen bij schulden of hypotheken.');
  const unread = readGoals(data.assets, [{ ...goal, amount: 'veel' }]);
  assert.ok(!unread.ok);
  assert.equal(problemText(unread.error), 'Controleer het streefbedrag van spaardoel Buffer. Vul een bedrag in, bijvoorbeeld 1.250,50.');
});

test('een conflict tussen spaardoelen zegt of het om één of meer doelen gaat', () => {
  const goal = (id: string, cents: number): Goal => ({ id, name: id, cents, assetIds: ['a'] });
  const assets = [{ id: 'a', name: 'A', kind: 'savings' as const }];
  const one = mergeGoals([goal('x', 1)], [goal('x', 2)], [goal('x', 3)], assets);
  assert.ok(!one.ok);
  assert.equal(problemText(one.error), 'Er is niets opgeslagen. Dit spaardoel botst met een wijziging in een ander venster of op een ander apparaat.');
  const two = mergeGoals([goal('x', 1), goal('y', 1)], [goal('x', 2), goal('y', 2)], [goal('x', 3), goal('y', 3)], assets);
  assert.ok(!two.ok);
  assert.match(problemText(two.error), /^Er is niets opgeslagen\. Deze spaardoelen botsen/);
});

test('unwrap geeft de waarde, of gooit een ProblemError die errorMessage vertaalt', () => {
  assert.equal(unwrap(ok(5)), 5);
  assert.throws(() => unwrap(err({ code: 'assetExists' })), (error: unknown) => {
    assert.ok(error instanceof ProblemError);
    assert.deepEqual(error.problem, { code: 'assetExists' });
    assert.equal(errorMessage(error), 'Deze post bestaat al.');
    return true;
  });
  assert.equal(errorMessage(new Error('Netwerkfout.')), 'Netwerkfout.');
  assert.equal(errorMessage('iets'), 'Er is iets misgegaan.');
});
