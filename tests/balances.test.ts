import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from '../src/domain/result.ts';
import { proposeBalances, proposeBalanceText, saveBalances } from '../src/balances.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset } from '../src/ledger/operations.ts';
import { history } from '../src/ledger/queries.ts';
import { errorMessage } from '../src/messages.ts';

const now = '2026-12-01';

function ledger() {
  let data = blank();
  data = unwrap(addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 1_000_000));
  return unwrap(addAsset(data, { id: 'debt', name: 'Hypotheek', kind: 'debt' }, '2026-01-31', 300_000));
}

test('een voorstel telt per status en slaat gevalideerd op', () => {
  const data = ledger();
  const proposal = proposeBalances(data, 'cash', [
    { date: '2026-01-31', cents: 1_100_000 },
    { date: '2025-12-31', cents: 900_000 },
    { date: '2026-02-28', cents: 1_050_000, contribution: 20_000 },
  ], undefined, now);
  assert.deepEqual(proposal.counts, { new: 2, overwrite: 0, skip: 1, invalid: 0 });
  assert.equal(proposal.applied, 2);
  assert.deepEqual(proposal.errors, []);
  assert.deepEqual(proposal.rows.map(({ check }) => check.status), ['skip', 'new', 'new']);
  const next = saveBalances(proposal);
  assert.deepEqual(history(next, 'cash').map(row => [row.date, row.cents]), [['2025-12-31', 900_000], ['2026-01-31', 1_000_000], ['2026-02-28', 1_050_000]]);
  assert.deepEqual(next.contributions, [{ assetId: 'cash', from: '2026-01-31', to: '2026-02-28', cents: 20_000 }]);
});

test('met overschrijven telt een bestaande stand als overschrijven', () => {
  const proposal = proposeBalances(ledger(), 'cash', [{ date: '2026-01-31', cents: 1_100_000 }], true, now);
  assert.deepEqual(proposal.counts, { new: 0, overwrite: 1, skip: 0, invalid: 0 });
  assert.equal(history(saveBalances(proposal), 'cash')[0].cents, 1_100_000);
});

test('een ongeldige regel blokkeert opslaan met de eerste fout', () => {
  const proposal = proposeBalances(ledger(), 'debt', [{ date: '2025-12-31', cents: -1 }, { date: '2027-01-31', cents: 1 }], false, now);
  assert.equal(proposal.counts.invalid, 2);
  assert.equal(proposal.result, null);
  assert.equal(proposal.errors.length, 2);
  assert.ok('date' in proposal.errors[0]);
  assert.equal(proposal.errors[0].date, '2025-12-31');
  assert.throws(() => saveBalances(proposal), /31 december 2025: .*positief/);
});

test('een stand met inleg vóór de eerste meting telt niet mee voor opslaan', () => {
  const proposal = proposeBalanceText(ledger(), 'cash', '31-12-2025;9.000;200', false, now);
  assert.deepEqual(proposal.counts, { new: 0, overwrite: 0, skip: 0, invalid: 1 });
  assert.equal(proposal.applied, 0);
  assert.throws(() => saveBalances(proposal), /eerste stand.*geen netto-inleg/);
});

test('opslaan weigert een geldige nieuwe stand als een andere post een dubbele meting heeft', () => {
  const data = ledger();
  const duplicate = data.measurements.find(row => row.assetId === 'debt');
  assert.ok(duplicate);
  const invalidLedger = { ...data, measurements: [...data.measurements, duplicate] };
  const proposal = proposeBalances(invalidLedger, 'cash', [{ date: '2026-02-28', cents: 1_050_000 }], false, now);
  assert.equal(proposal.applied, 1);
  assert.deepEqual(proposal.errors, []);
  assert.throws(() => saveBalances(proposal), (error: unknown) => /administratie.*ongeldig.*twee standen/.test(errorMessage(error)));
});

test('geplakte regels houden hun regelnummer en tellen leesfouten als ongeldig', () => {
  const data = ledger();
  const proposal = proposeBalanceText(data, 'cash', 'Datum;Saldo\n31-12-2025;9.000\n\nkapot;1\n28-02-2026;10.500;200', false, now);
  assert.deepEqual(proposal.rows.map(row => [row.line, 'check' in row ? row.check.status : row.error]),
    [[2, 'new'], [4, 'Vul een datum in, bijvoorbeeld 31-12-2024.'], [5, 'new']]);
  assert.deepEqual(proposal.counts, { new: 2, overwrite: 0, skip: 0, invalid: 1 });
  assert.equal(proposal.applied, 0);
  assert.deepEqual(proposal.errors, [{ line: 4, message: 'Vul een datum in, bijvoorbeeld 31-12-2024.' }]);
  assert.throws(() => saveBalances(proposal), /Regel 4/);

  const fixed = proposeBalanceText(data, 'cash', '31-12-2025;9.000\n28-02-2026;10.500;200', false, now);
  assert.equal(history(saveBalances(fixed), 'cash').length, 3);
});

test('een geplakte regel met een geldige datum maar een fout in de administratie krijgt de juiste rij', () => {
  const proposal = proposeBalanceText(ledger(), 'cash', 'x1;1\n31-12-2025;9.000\n31-12-2025;9.500', false, now);
  assert.deepEqual(proposal.rows.map(row => 'check' in row ? row.check.status + ':' + row.check.cents : 'leesfout'), ['leesfout', 'new:900000', 'invalid:950000']);
});

test('een onbekende post wordt geweigerd', () => {
  assert.throws(() => proposeBalances(ledger(), 'weg', [], false, now), /bestaat niet/);
});
