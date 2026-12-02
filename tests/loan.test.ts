import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAsset, blank, changeCategory, parseRate, rateLabel, setLoan, validate, type Ledger, type Loan } from '../src/ledger.ts';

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
