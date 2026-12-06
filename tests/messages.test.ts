import assert from 'node:assert/strict';
import { test } from 'node:test';
import { err, ok, ProblemError, unwrap } from '../src/domain/result.ts';
import { parseCents } from '../src/domain/money.ts';
import { mergeGoals, readGoals } from '../src/ledger/goals.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset } from '../src/ledger/operations.ts';
import { errorMessage, fieldText, problemText, violationText } from '../src/messages.ts';
import type { Goal } from '../src/types/ledger.ts';
import type { LedgerViolation } from '../src/types/problems.ts';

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

test('elke regel van een ongeldige administratie heeft dezelfde tekst als voor de foutcodes', () => {
  const named = { name: 'Sparen' };
  const texts: [LedgerViolation, string][] = [
    [{ rule: 'lists' }, 'de lijsten met posten, standen, inleg of de voorkeuren ontbreken'],
    [{ rule: 'assetRecord', number: 2 }, 'post 2 is geen post'],
    [{ rule: 'assetId', asset: { number: 2 } }, 'post 2 heeft geen geldige sleutel'],
    [{ rule: 'assetDuplicateId', asset: named }, '„Sparen” heeft dezelfde sleutel als een eerdere post'],
    [{ rule: 'assetName', number: 2 }, 'post 2 heeft geen naam, of een naam van meer dan 200 tekens'],
    [{ rule: 'assetKind', asset: named }, '„Sparen” heeft een onbekende soort'],
    [{ rule: 'assetAvailability', asset: named }, '„Sparen” heeft een ongeldige beschikbaarheid'],
    [{ rule: 'assetClosedOn', asset: named }, '„Sparen” heeft een ongeldige sluitdatum'],
    [{ rule: 'assetColor', asset: named }, '„Sparen” heeft een ongeldige kleur'],
    [{ rule: 'assetLoan', asset: named }, '„Sparen” heeft ongeldige rente of een ongeldig maandbedrag'],
    [{ rule: 'measurementInvalid', number: 3 }, 'stand 3 heeft geen geldige post, datum of bedrag'],
    [{ rule: 'measurementAsset', number: 3 }, 'stand 3 hoort bij een onbekende post'],
    [{ rule: 'measurementDuplicate', asset: 'Sparen', date: '2026-01-31' }, '„Sparen” heeft twee standen op 2026-01-31'],
    [{ rule: 'measurementNegativeDebt', asset: 'Lening', date: '2026-01-31' }, '„Lening” heeft een negatieve schuld op 2026-01-31'],
    [{ rule: 'measurementAfterClose', asset: 'Sparen', date: '2026-03-31', closedOn: '2026-02-28' },
      '„Sparen” heeft een stand op 2026-03-31, na de sluitdatum 2026-02-28'],
    [{ rule: 'assetNoMeasurement', asset: 'Sparen' }, '„Sparen” heeft geen enkele stand'],
    [{ rule: 'closedWithoutZero', asset: 'Sparen', closedOn: '2026-02-28' }, '„Sparen” is gesloten op 2026-02-28, maar heeft daar geen stand van € 0'],
    [{ rule: 'contributionInvalid', number: 1 }, 'inlegperiode 1 heeft geen geldige post, datums of bedrag'],
    [{ rule: 'contributionAsset', number: 1 }, 'inlegperiode 1 hoort bij een onbekende post'],
    [{ rule: 'contributionOffMeasurement', asset: 'Fonds', from: '2026-01-31', to: '2026-02-28' },
      'de inleg van „Fonds” van 2026-01-31 tot 2026-02-28 begint of eindigt niet op een stand'],
    [{ rule: 'contributionOverlap', asset: 'Fonds', earlierTo: '2026-03-31', laterFrom: '2026-02-28' },
      'de inlegperiodes van „Fonds” overlappen: één loopt tot 2026-03-31, een andere begint op 2026-02-28'],
    [{ rule: 'notesList' }, 'de notities zijn geen lijst'],
    [{ rule: 'noteDate', number: 4 }, 'notitie 4 heeft geen geldige datum'],
    [{ rule: 'noteText', date: '2026-01-31' }, 'de notitie bij 2026-01-31 is leeg of langer dan 1000 tekens'],
    [{ rule: 'noteDuplicate', date: '2026-01-31' }, 'er zijn twee notities bij 2026-01-31'],
    [{ rule: 'preferences' }, 'het ritme, de grafieksoort, het rendement op schulden of de mijlpaalstap in de voorkeuren is ongeldig'],
    [{ rule: 'goalsList' }, 'de spaardoelen zijn geen lijst'],
    [{ rule: 'goalRecord', number: 1 }, 'spaardoel 1 is geen spaardoel'],
    [{ rule: 'goalId', goal: { number: 1 } }, 'spaardoel 1 heeft geen sleutel, of dezelfde als een eerder doel'],
    [{ rule: 'goalName', number: 1 }, 'spaardoel 1 heeft geen naam, of een naam van meer dan 200 tekens'],
    [{ rule: 'goalAmount', goal: { name: 'Buffer' } }, 'spaardoel „Buffer” heeft een ongeldig doelbedrag'],
    [{ rule: 'goalAssets', goal: { name: 'Buffer' } }, 'spaardoel „Buffer” telt geen posten, dezelfde post twee keer of een onbekende post'],
    [{ rule: 'goalZeroAssets', goal: { name: 'Buffer' } }, 'spaardoel „Buffer” heeft doelbedrag € 0 maar telt ook bezittingen'],
  ];
  for (const [violation, text] of texts) {
    assert.equal(violationText(violation), text, violation.rule);
  }
  assert.equal(problemText({ code: 'invalidLedger', violation: { rule: 'notesList' } }), 'De administratie in dit bestand is ongeldig: de notities zijn geen lijst.');
});
