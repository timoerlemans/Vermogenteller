import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAsset, amortize, blank, changeCategory, debitDates, parseRate, projectLoan, rateLabel, setLoan, validate, type Ledger, type Loan } from '../src/ledger.ts';

function ledger(): Ledger {
  let data = blank();
  data = addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-01', 100_000);
  return addAsset(data, { id: 'debt', name: 'Lening', kind: 'debt' }, '2026-01-01', 20_000_000);
}

const loan: Loan = {
  method: 'nominal', debitDay: 0,
  terms: [{ from: '2026-03-01', rate: 4500, payment: 110_000 }, { from: '2026-01-01', rate: 3875, payment: 100_000 }],
};

function withLoan(data: Ledger, assetId: string, value: unknown) {
  return { ...data, assets: data.assets.map(row => row.id === assetId ? { ...row, loan: value } : row) };
}

test('een lening bij een schuld blijft na validate behouden en een ledger zonder lening blijft geldig', () => {
  const result = setLoan(ledger(), 'debt', loan);
  assert.deepEqual(result.assets.find(row => row.id === 'debt')?.loan?.terms.map(term => term.from), ['2026-01-01', '2026-03-01']);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(result))), result);
  assert.doesNotThrow(() => validate(JSON.parse(JSON.stringify(ledger()))));
});

test('validate weigert een ongeldige lening', () => {
  const base = ledger();
  const term = { from: '2026-01-01', rate: 3875, payment: 100_000 };
  const cases: [string, unknown][] = [
    ['cash', { method: 'nominal', debitDay: 0, terms: [term] }],
    ['debt', { method: 'nominal', debitDay: 0, terms: [] }],
    ['debt', { method: 'nominal', debitDay: 0, terms: [term, { ...term }] }],
    ['debt', { method: 'nominal', debitDay: 0, terms: [{ ...term, rate: 30001 }] }],
    ['debt', { method: 'nominal', debitDay: 0, terms: [{ ...term, rate: 1.5 }] }],
    ['debt', { method: 'nominal', debitDay: 0, terms: [{ ...term, payment: -1 }] }],
    ['debt', { method: 'nominal', debitDay: 32, terms: [term] }],
    ['debt', { method: 'simple', debitDay: 0, terms: [term] }],
  ];
  for (const [assetId, value] of cases) {
    assert.throws(() => validate(JSON.parse(JSON.stringify(withLoan(base, assetId, value)))), undefined, JSON.stringify(value));
  }
  assert.throws(() => setLoan(base, 'cash', loan));
});

test('een andere soort dan schuld haalt de lening weg', () => {
  const data = setLoan(ledger(), 'debt', loan);
  assert.equal(changeCategory(data, 'debt', 'other').assets.find(row => row.id === 'debt')?.loan, undefined);
  assert.ok(changeCategory(data, 'debt', 'mortgage').assets.find(row => row.id === 'debt')?.loan);
});

test('parseRate leest procenten met komma of punt en weigert onzin', () => {
  assert.equal(parseRate('3,875'), 3875);
  assert.equal(parseRate('3.875'), 3875);
  assert.equal(parseRate(' 4 '), 4000);
  assert.equal(parseRate('0'), 0);
  for (const raw of ['3,8755', '31', '-1', '', 'abc']) {
    assert.throws(() => parseRate(raw), /Vul de rente in als percentage/, raw);
  }
  assert.equal(rateLabel(3875), '3,875%');
  assert.equal(rateLabel(4000), '4%');
  assert.equal(rateLabel(2330), '2,33%');
});

const monthly: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2026-01-01', rate: 3875, payment: 100_000 }] };
const start = { date: '2026-01-15', cents: 20_000_000 };

test('afschrijfdata volgen de vaste dag en de laatste werkdag', () => {
  assert.deepEqual(debitDates({ ...monthly, debitDay: 31 }, '2026-01-31', '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30']);
  const lastWorkingDay = { ...monthly, debitDay: 0 };
  assert.deepEqual(debitDates(lastWorkingDay, '2026-04-30', '2026-06-01'), ['2026-05-29']);
  assert.deepEqual(debitDates(lastWorkingDay, '2026-05-29', '2026-05-31'), []);
});

test('aflossing met jaarrente gedeeld door twaalf rekent op de cent', () => {
  assert.deepEqual(amortize(monthly, start, '2026-03-01'), { cents: 19_929_052, paid: 200_000, debits: 2, complete: true });
});

test('DUO rekent een samengestelde maandrente', () => {
  const duo: Loan = { method: 'effective', debitDay: 1, terms: [{ from: '2026-01-01', rate: 2330, payment: 0 }] };
  const result = amortize(duo, { date: '2026-01-15', cents: 1_000_000 }, '2026-02-01');
  assert.equal(result.cents, 1_001_921);
  assert.equal(result.paid, 0);
});

test('een nieuwe periode geldt vanaf haar ingangsdatum', () => {
  const loan: Loan = { ...monthly, terms: [{ from: '2025-12-01', rate: 3875, payment: 100_000 }, { from: '2026-03-01', rate: 4500, payment: 110_000 }] };
  assert.deepEqual(amortize(loan, { date: '2025-12-15', cents: 20_000_000 }, '2026-03-01'), { cents: 19_893_786, paid: 310_000, debits: 3, complete: true });
});

test('de laatste termijn lost precies af', () => {
  const loan: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2026-01-01', rate: 12_000, payment: 30_000 }] };
  assert.deepEqual(amortize(loan, { date: '2026-01-15', cents: 50_000 }, '2026-06-01'), { cents: 0, paid: 50_705, debits: 2, paidOffOn: '2026-03-01', complete: true });
});

test('zonder geldende periode stopt de berekening', () => {
  const loan: Loan = { ...monthly, terms: [{ from: '2026-02-15', rate: 3875, payment: 100_000 }] };
  const result = amortize(loan, start, '2026-03-01');
  assert.equal(result.complete, false);
  assert.equal(result.debits, 0);
});

test('een maandbedrag lager dan de rente laat de schuld groeien', () => {
  const loan: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2026-01-01', rate: 6000, payment: 100 }] };
  const from = { date: '2026-01-15', cents: 1_000_000 };
  assert.equal(amortize(loan, from, '2026-02-01').cents, 1_004_900);
  const projection = projectLoan(loan, from, '2026-01-15');
  assert.equal(projection?.paidOffOn, undefined);
  assert.ok(projection!.at.find(row => row.years === 10)!.cents > 1_000_000);
});

test('de projectie geeft de stand na 1, 5 en 10 jaar en de aflosmaand', () => {
  const projection = projectLoan(monthly, start, '2026-03-01');
  assert.deepEqual(projection?.at.map(row => row.years), [1, 5, 10]);
  for (const row of projection!.at) {
    assert.equal(row.cents, amortize(monthly, start, (2026 + row.years) + '-03-01').cents);
  }
  assert.match(projection!.paidOffOn ?? '', /^\d{4}-\d{2}-01$/);
  assert.equal(projectLoan(monthly, { ...start, cents: 0 }, '2026-03-01'), null);
  assert.equal(projectLoan({ ...monthly, terms: [{ from: '2027-01-01', rate: 3875, payment: 100_000 }] }, start, '2026-03-01'), null);
});
