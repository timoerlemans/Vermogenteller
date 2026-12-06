import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from '../src/domain/result.ts';
import { inputCents } from '../src/format.ts';
import { blank, defaultAvailability } from '../src/ledger/model.ts';
import { addAsset, assetUnchanged, changeCategory, setLoan, updateAsset } from '../src/ledger/operations.ts';
import { validate } from '../src/ledger/validate.ts';
import type { Asset, Ledger, Measurement } from '../src/types/ledger.ts';
import { draftErrors, isDebitDay, loanDraft, loanOutlook, loanProposal, rateLabel, readDraft } from '../src/loan.ts';
import type { Loan } from '../src/types/ledger.ts';

function ledger(): Ledger {
  let data = blank();
  data = unwrap(addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-01', 100_000));
  return unwrap(addAsset(data, { id: 'debt', name: 'Lening', kind: 'debt' }, '2026-01-01', 20_000_000));
}

const loan: Loan = {
  method: 'nominal', debitDay: 0,
  terms: [{ from: '2026-03-01', rate: 4500, payment: 110_000 }, { from: '2026-01-01', rate: 3875, payment: 100_000 }],
};

function withLoan(data: Ledger, assetId: string, value: unknown) {
  return { ...data, assets: data.assets.map(row => row.id === assetId ? { ...row, loan: value } : row) };
}

test('een lening bij een schuld blijft na validate behouden en een ledger zonder lening blijft geldig', () => {
  const result = unwrap(setLoan(ledger(), 'debt', loan));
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
    assert.throws(() => validate(JSON.parse(JSON.stringify(withLoan(base, assetId, value)))), Error, JSON.stringify(value));
  }
  assert.deepEqual(setLoan(base, 'cash', loan), { ok: false, error: { code: 'loanNotDebt' } });
});

test('een andere soort dan schuld haalt de lening weg', () => {
  const data = unwrap(setLoan(ledger(), 'debt', loan));
  assert.equal(unwrap(changeCategory(data, 'debt', 'other')).assets.find(row => row.id === 'debt')?.loan, undefined);
  assert.ok(unwrap(changeCategory(data, 'debt', 'mortgage')).assets.find(row => row.id === 'debt')?.loan);
});

test('het formulier leest procenten met komma of punt en weigert onzin', () => {
  const draft = loanDraft(debt(), [], '2026-01-01');
  const rateOf = (rate: string) => readDraft({ ...draft, enabled: true, terms: [{ from: '2026-01-01', rate, payment: '1000' }] })!.terms[0].rate;
  assert.equal(rateOf('3,875'), 3875);
  assert.equal(rateOf('3.875'), 3875);
  assert.equal(rateOf(' 4 '), 4000);
  assert.equal(rateOf('0'), 0);
  for (const raw of ['3,8755', '31', '-1', '', 'abc']) {
    assert.throws(() => rateOf(raw), /Vul de rente in als percentage/, raw);
  }
  assert.equal(rateLabel(3875), '3,875%');
  assert.equal(rateLabel(4000), '4%');
  assert.equal(rateLabel(2330), '2,33%');
});

test('het formulier zet een lening heen en terug om zonder verlies', () => {
  const sorted: Loan = { ...loan, terms: [...loan.terms].reverse() };
  const draft = loanDraft(debt(sorted), [], '2026-12-02');
  assert.deepEqual(draft.terms[0], { from: '2026-01-01', rate: '3,875', payment: inputCents(100_000) });
  assert.equal(draft.enabled, true);
  assert.deepEqual(readDraft(draft), sorted);
  assert.equal(readDraft({ ...draft, enabled: false }), undefined);
});

test('een nieuwe lening geldt standaard vanaf de laatste stand tot vandaag, anders vanaf de eerste van de maand', () => {
  const points = [point('2026-10-31', 1), point('2026-11-01', 1), point('2026-12-31', 1)];
  const draft = loanDraft(debt(), points, '2026-12-02');
  assert.deepEqual(draft, { enabled: false, method: 'nominal', debitDay: 0, terms: [{ from: '2026-11-01', rate: '', payment: '' }] });
  assert.equal(loanDraft(debt(), [], '2026-12-02').terms[0].from, '2026-12-01');
});

const monthly: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2026-01-01', rate: 3875, payment: 100_000 }] };
const start = { date: '2026-01-15', cents: 20_000_000 };

function debt(value?: Loan, extra: Partial<Asset> = {}): Asset {
  return { id: 'debt', name: 'Lening', kind: 'debt', ...(value ? { loan: value } : {}), ...extra };
}

function point(date: string, cents: number): Measurement {
  return { assetId: 'debt', date, cents };
}

test('de afschrijfdag volgt de vaste dag, afgekapt op het einde van de maand, of de laatste werkdag', () => {
  const day31 = debt({ ...monthly, debitDay: 31 });
  assert.equal(isDebitDay(day31, '2026-02-28'), true);
  assert.equal(isDebitDay(day31, '2026-02-27'), false);
  assert.equal(isDebitDay(day31, '2026-04-30'), true);
  const lastWorkingDay = debt({ ...monthly, debitDay: 0 });
  assert.equal(isDebitDay(lastWorkingDay, '2026-05-29'), true);
  assert.equal(isDebitDay(lastWorkingDay, '2026-05-31'), false);
  assert.equal(isDebitDay(debt(), '2026-05-29'), false);
  assert.equal(isDebitDay(lastWorkingDay, 'geen datum'), false);
});

test('aflossing met jaarrente gedeeld door twaalf rekent op de cent', () => {
  assert.deepEqual(loanProposal(debt(monthly), [point(start.date, start.cents)], '2026-03-01'), { cents: 19_929_052, paid: 200_000, debits: 2, payment: 100_000 });
});

test('DUO rekent een samengestelde maandrente', () => {
  const duo: Loan = { method: 'effective', debitDay: 1, terms: [{ from: '2026-01-01', rate: 2330, payment: 0 }] };
  assert.deepEqual(loanProposal(debt(duo), [point('2026-01-15', 1_000_000)], '2026-02-01'), { cents: 1_001_921, paid: 0, debits: 1, payment: 0 });
});

test('een nieuwe periode geldt vanaf haar ingangsdatum', () => {
  const value: Loan = { ...monthly, terms: [{ from: '2025-12-01', rate: 3875, payment: 100_000 }, { from: '2026-03-01', rate: 4500, payment: 110_000 }] };
  assert.deepEqual(loanProposal(debt(value), [point('2025-12-15', 20_000_000)], '2026-03-01'), { cents: 19_893_786, paid: 310_000, debits: 3, payment: 110_000 });
});

test('de laatste termijn lost precies af', () => {
  const value: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2026-01-01', rate: 12_000, payment: 30_000 }] };
  assert.deepEqual(loanProposal(debt(value), [point('2026-01-15', 50_000)], '2026-06-01'), { cents: 0, paid: 50_705, debits: 2, payment: 30_000 });
  assert.equal(loanOutlook(debt(value), [point('2026-01-15', 50_000)])?.paidOffOn, '2026-03-01');
});

test('geen berekende stand zonder geldende periode, afschrijving, vorige stand, schuld of bij een latere stand', () => {
  const points = [point(start.date, start.cents)];
  assert.equal(loanProposal(debt({ ...monthly, terms: [{ from: '2026-02-15', rate: 3875, payment: 100_000 }] }), points, '2026-03-01'), undefined);
  assert.equal(loanProposal(debt(monthly), points, '2026-01-20'), undefined);
  assert.equal(loanProposal(debt(monthly), [], '2026-03-01'), undefined);
  assert.equal(loanProposal(debt(monthly), [point(start.date, 0)], '2026-03-01'), undefined);
  assert.equal(loanProposal(debt(monthly), [...points, point('2026-04-01', 1)], '2026-03-01'), undefined);
  assert.equal(loanProposal(debt(monthly, { closedOn: '2026-02-01' }), points, '2026-03-01'), undefined);
  assert.equal(loanProposal(debt(), points, '2026-03-01'), undefined);
});

test('een maandbedrag lager dan de rente laat de schuld groeien', () => {
  const value: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2026-01-01', rate: 6000, payment: 100 }] };
  const points = [point('2026-01-15', 1_000_000)];
  assert.equal(loanProposal(debt(value), points, '2026-02-01')?.cents, 1_004_900);
  const expected = loanOutlook(debt(value), points);
  assert.equal(expected?.paidOffOn, undefined);
  assert.ok(expected!.at.find(row => row.years === 10)!.cents > 1_000_000);
});

test('de projectie geeft de stand 1, 5 en 10 jaar na de laatste stand en de aflosmaand', () => {
  const points = [point('2025-06-30', 21_000_000), point(start.date, start.cents)];
  const expected = loanOutlook(debt(monthly), points)!;
  assert.equal(expected.from, start.date);
  assert.equal(expected.horizonYears, 50);
  assert.deepEqual(expected.at.map(row => row.years), [1, 5, 10]);
  for (const row of expected.at) {
    assert.equal(row.cents, loanProposal(debt(monthly), [point(start.date, start.cents)], (2026 + row.years) + '-01-15')!.cents);
  }
  assert.match(expected.paidOffOn ?? '', /^\d{4}-\d{2}-01$/);
});

test('de projectie toont de rente waarmee ze begint, ook als er later een andere periode geldt', () => {
  const value: Loan = { ...monthly, terms: [{ from: '2025-12-01', rate: 3875, payment: 100_000 }, { from: '2026-03-01', rate: 4500, payment: 110_000 }] };
  assert.equal(loanOutlook(debt(value), [point('2026-01-15', 20_000_000)])?.rate, 3875);
  assert.equal(loanOutlook(debt(value), [point('2026-03-15', 20_000_000)])?.rate, 4500);
});

test('geen projectie zonder lening, stand of geldende periode, of bij een afgeloste of gesloten schuld', () => {
  const points = [point(start.date, start.cents)];
  assert.equal(loanOutlook(debt(), points), null);
  assert.equal(loanOutlook(debt(monthly), []), null);
  assert.equal(loanOutlook(debt(monthly), [point(start.date, 0)]), null);
  assert.equal(loanOutlook(debt({ ...monthly, terms: [{ from: '2027-01-01', rate: 3875, payment: 100_000 }] }), points), null);
  assert.equal(loanOutlook(debt(monthly, { closedOn: '2026-02-01' }), points), null);
});

test('het leningformulier geeft per periode een melding bij het veld en noemt veld en periode bij opslaan', () => {
  const draft = { ...loanDraft(debt(), [], '2026-01-01'), enabled: true };
  const term = { from: '2026-01-01', rate: '3,875', payment: '1000' };
  assert.deepEqual(draftErrors({ ...draft, terms: [term] }), [{ from: undefined, rate: undefined, payment: undefined }]);
  assert.deepEqual(draftErrors({ ...draft, enabled: false, terms: [{ from: '', rate: '', payment: '' }] }), [{}]);
  const errors = draftErrors({ ...draft, terms: [term, { from: '2026-01-01', rate: '31', payment: '-1' }, { from: '', rate: '4', payment: '' }] });
  assert.deepEqual(errors[0], { from: undefined, rate: undefined, payment: undefined });
  assert.equal(errors[1].from, 'Een andere periode begint al op deze datum.');
  assert.match(errors[1].rate ?? '', /Vul de rente in als percentage/);
  assert.equal(errors[1].payment, 'Vul een maandbedrag van € 0 of meer in.');
  assert.equal(errors[2].from, 'Kies de datum waarop deze periode begint.');
  assert.match(errors[2].payment ?? '', /Vul een bedrag in/);
  assert.throws(() => readDraft({ ...draft, terms: [term, { ...term, rate: '31' }] }),
    /^Error: Controleer de ingangsdatum van de periode vanaf 1 januari 2026\. Een andere periode/);
  assert.throws(() => readDraft({ ...draft, terms: [term, { from: '', rate: '4', payment: '1' }] }),
    /^Error: Controleer de ingangsdatum van periode 2\./);
  assert.throws(() => readDraft({ ...draft, terms: [{ ...term, payment: '-1' }] }), /^Error: Controleer het maandbedrag van de periode vanaf 1 januari 2026\./);
});

const termLoan: Loan = { method: 'nominal', debitDay: 1, terms: [{ from: '2024-01-01', rate: 4000, payment: 90_000 }] };
const edit = (asset: Asset) => ({ name: asset.name, color: asset.color, kind: asset.kind, availability: asset.availability });
const debtOf = (data: Ledger) => data.assets.find(row => row.id === 'debt')!;

test('Post wijzigen: geeft dezelfde administratie terug als er niets verandert', () => {
  const data = unwrap(setLoan(ledger(), 'debt', termLoan));
  const asset = debtOf(data);
  assert.equal(unwrap(updateAsset(data, 'debt', edit(asset))), data);
  assert.equal(unwrap(updateAsset(data, 'debt', { ...edit(asset), name: ' ' + asset.name + ' ' })), data);
  assert.equal(unwrap(updateAsset(data, 'debt', { ...edit(asset), loan: asset.loan })), data);
  const plain = ledger();
  assert.equal(unwrap(updateAsset(plain, 'debt', { ...edit(debtOf(plain)), loan: null })), plain);
});

test('Post wijzigen: de standaardbeschikbaarheid van een categorie telt als ongewijzigd', () => {
  const cash = ledger().assets.find(row => row.id === 'cash')!;
  assert.ok(assetUnchanged(cash, { ...edit(cash), availability: defaultAvailability(cash.kind) }));
  assert.ok(!assetUnchanged(cash, { ...edit(cash), color: '#123456' }));
  assert.ok(!assetUnchanged(cash, { ...edit(cash), availability: 'locked' }));
});

test('Post wijzigen: naam, categorie en lening veranderen in één keer', () => {
  const data = ledger();
  const asset = debtOf(unwrap(updateAsset(data, 'debt', { ...edit(debtOf(data)), name: 'Woning', kind: 'mortgage', loan: termLoan })));
  assert.equal(asset.name, 'Woning');
  assert.equal(asset.kind, 'mortgage');
  assert.deepEqual(asset.loan, termLoan);
});

test('Post wijzigen: de lening vervalt als de post geen schuld meer is, ook als er een lening wordt meegegeven', () => {
  const data = unwrap(setLoan(ledger(), 'debt', termLoan));
  const asset = debtOf(unwrap(updateAsset(data, 'debt', { ...edit(debtOf(data)), kind: 'other', loan: termLoan })));
  assert.equal(asset.kind, 'other');
  assert.equal(asset.loan, undefined);
});

test('Post wijzigen: zonder loan blijft de lening, met null vervalt hij', () => {
  const data = unwrap(setLoan(ledger(), 'debt', termLoan));
  assert.deepEqual(debtOf(unwrap(updateAsset(data, 'debt', { ...edit(debtOf(data)), name: 'Lening 2' }))).loan, termLoan);
  assert.equal(debtOf(unwrap(updateAsset(data, 'debt', { ...edit(debtOf(data)), loan: null }))).loan, undefined);
});

test('Post wijzigen: een kleur met hoofdletters uit een back-up telt als ongewijzigd', () => {
  const data = ledger();
  const upper = { ...data, assets: data.assets.map(row => row.id === 'cash' ? { ...row, color: '#AABBCC' } : row) };
  const cash = upper.assets.find(row => row.id === 'cash')!;
  assert.ok(assetUnchanged(cash, { ...edit(cash), color: '#aabbcc' }));
  assert.equal(unwrap(updateAsset(upper, 'cash', { ...edit(cash), color: '#aabbcc' })), upper);
});

test('Post wijzigen: een lening of null bij een post die geen schuld is, telt niet', () => {
  const data = ledger();
  const cash = data.assets.find(row => row.id === 'cash')!;
  assert.ok(assetUnchanged(cash, { ...edit(cash), loan: termLoan }));
  assert.equal(unwrap(updateAsset(data, 'cash', { ...edit(cash), loan: termLoan })), data);
  assert.equal(unwrap(updateAsset(data, 'cash', { ...edit(cash), loan: null })), data);
  assert.equal(unwrap(updateAsset(data, 'cash', { ...edit(cash), name: 'Buffer', loan: termLoan })).assets.find(row => row.id === 'cash')?.loan, undefined);
});

test('Post wijzigen: een onbekende post wordt geweigerd', () => {
  const data = ledger();
  assert.deepEqual(updateAsset(data, 'weg', edit(debtOf(data))), { ok: false, error: { code: 'assetMissing' } });
});

test('Post wijzigen: een ongeldige naam of kleur wordt geweigerd', () => {
  const data = ledger();
  assert.deepEqual(updateAsset(data, 'debt', { ...edit(debtOf(data)), name: '' }), { ok: false, error: { code: 'nameMissing' } });
  assert.deepEqual(updateAsset(data, 'debt', { ...edit(debtOf(data)), color: 'rood' }), { ok: false, error: { code: 'invalidColor' } });
});
