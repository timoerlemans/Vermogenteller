import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from '../src/domain/result.ts';
import { parseBalanceLines, parseDate } from '../src/balances.ts';
import { planClosure, planNewAsset, planUpdate, yearEndLines, yearRangeErrors } from '../src/entryPlanning.ts';
import { inputCents } from '../src/format.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset, applyRound, setLoan } from '../src/ledger/operations.ts';
import { history, noteOn } from '../src/ledger/queries.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { loanDraft } from '../src/loan.ts';
import type { LoanTerm } from '../src/types/ledger.ts';

const firstDate = '2026-01-31';
const splitDate = '2026-02-28';
const lastDate = '2026-03-31';
const now = '2026-04-30';

function withPeriod(contribution: number): Ledger {
  const cash = unwrap(addAsset(blank(), { id: 'cash', name: 'Spaarrekening', kind: 'savings' }, firstDate, 100_000));
  const fund = unwrap(addAsset(cash, { id: 'fund', name: 'Fonds', kind: 'investment' }, firstDate, 200_000));
  return unwrap(applyRound(fund, lastDate, [{ assetId: 'fund', cents: 300_000, contribution }]));
}

function rowOf(plan: ReturnType<typeof planUpdate>, id: string) {
  return plan.rows.find(row => row.asset.id === id);
}

test('Bijwerken toont geen resterende inleg buiten het bereik en weigert dezelfde splitsing bij opslaan', () => {
  const data = withPeriod(100_000_000_000_000);
  const plan = planUpdate(data, splitDate, {
    fund: { balance: '2500', contribution: { mode: 'amount', amount: '-0,01' } },
  });
  const field = rowOf(plan, 'fund')?.contribution;
  assert.equal(field?.kind, 'input');
  assert.equal(field.split?.remaining, undefined);
  assert.match(field.split?.error ?? '', /resterende inleg valt buiten/);
  assert.equal(plan.hasSplitError, true);
  assert.throws(() => plan.apply(), { message: 'Controleer de netto-inleg van Fonds. ' + field.split?.error });
  const withoutBalance = planUpdate(data, splitDate, {
    fund: { contribution: { mode: 'amount', amount: '-0,01' } },
  });
  assert.throws(() => withoutBalance.apply(), { message: 'Controleer de netto-inleg van Fonds. ' + field.split?.error });
  assert.deepEqual(data, withPeriod(100_000_000_000_000));
});

test('Bijwerken bewaart een hele inlegperiode bij onbekende inleg en splitst die bij expliciet nul', () => {
  const data = withPeriod(90_000);
  const unknown = planUpdate(data, splitDate, {
    fund: { balance: '2500', contribution: { mode: 'unknown', amount: '' } },
  }).apply();
  assert.deepEqual(unknown.contributions, data.contributions);

  const end = rowOf(planUpdate(unknown, lastDate, {}), 'fund');
  assert.deepEqual(end?.contribution, { kind: 'aggregate', from: firstDate });

  const zero = planUpdate(unknown, splitDate, {
    fund: { contribution: { mode: 'zero', amount: '' } },
  });
  const field = rowOf(zero, 'fund')?.contribution;
  assert.equal(field?.kind, 'input');
  assert.equal(field.split?.remaining, 90_000);
  const split = zero.apply();
  assert.deepEqual(split.contributions.map(row => [row.from, row.to, row.cents]), [
    [firstDate, splitDate, 0],
    [splitDate, lastDate, 90_000],
  ]);
  const correction = planUpdate(split, splitDate, { fund: { balance: '2600' } }).apply();
  assert.deepEqual(correction.contributions, split.contributions);
  assert.equal(correction.measurements.find(row => row.assetId === 'fund' && row.date === splitDate)?.cents, 260_000);
});

test('Post sluiten toont en bewaart dezelfde inleg voor een actieve tegenrekening', () => {
  const data = withPeriod(90_000);
  const later = unwrap(addAsset(data, { id: 'later', name: 'Later geopend', kind: 'savings' }, lastDate, 100));
  const draft = {
    confirmed: true,
    recipientId: 'fund',
    recipient: { balance: '2500', contribution: { mode: 'amount' as const, amount: '600' } },
  };
  const plan = planClosure(later, 'cash', splitDate, draft, now);
  assert.deepEqual(plan.recipients.map(asset => asset.id), ['fund']);
  const field = plan.recipient?.contribution;
  assert.equal(field?.kind, 'input');
  assert.equal(field.split?.remaining, 30_000);
  const closed = plan.apply();
  assert.equal(closed.assets.find(asset => asset.id === 'cash')?.closedOn, splitDate);
  assert.deepEqual(closed.measurements.filter(row => row.date === splitDate).map(row => [row.assetId, row.cents]), [
    ['cash', 0],
    ['fund', 250_000],
  ]);
  assert.deepEqual(closed.contributions.map(row => row.cents), [60_000, 30_000]);

  const rejected = planClosure(later, 'cash', splitDate, { ...draft, recipientId: 'later' }, now);
  assert.throws(() => rejected.apply(), /actieve tegenrekening/);
  assert.equal(later.assets.find(asset => asset.id === 'cash')?.closedOn, undefined);

  const maximum = withPeriod(100_000_000_000_000);
  const invalidSplit = planClosure(maximum, 'cash', splitDate, {
    ...draft,
    recipient: { ...draft.recipient, contribution: { mode: 'amount', amount: '-0,01' } },
  }, now);
  const invalidField = invalidSplit.recipient?.contribution;
  assert.equal(invalidField?.kind, 'input');
  assert.equal(invalidField.split?.remaining, undefined);
  assert.match(invalidField.split?.error ?? '', /resterende inleg valt buiten/);
  assert.equal(invalidSplit.hasSplitError, true);
  assert.throws(() => invalidSplit.apply(), { message: 'Controleer de netto-inleg van Fonds. ' + invalidField.split?.error });
  const withoutBalance = planClosure(maximum, 'cash', splitDate, {
    ...draft,
    recipient: { contribution: { mode: 'amount', amount: '-0,01' } },
  }, now);
  // Screen order: the balance of the recipient comes before its contribution.
  assert.throws(() => withoutBalance.apply(), { message: 'Controleer het nieuwe saldo van Fonds. Vul een bedrag in, bijvoorbeeld 1.250,50.' });
  assert.equal(maximum.assets.find(asset => asset.id === 'cash')?.closedOn, undefined);
});

test('Bijwerken stelt de inleg van de vorige periode voor en toont live rendement en totalen', () => {
  const start = unwrap(addAsset(blank(), { id: 'cash', name: 'Spaarrekening', kind: 'savings' }, firstDate, 100_000));
  const debt = unwrap(addAsset(start, { id: 'loan', name: 'Studieschuld', kind: 'debt' }, firstDate, 50_000));
  const data = unwrap(applyRound(debt, splitDate, [
    { assetId: 'cash', cents: 120_000, contribution: 15_000 }, { assetId: 'loan', cents: 49_000, contribution: 1_000 },
  ]));
  const plan = planUpdate(data, lastDate, { cash: { balance: '1400' }, loan: { balance: '481,50' } });
  const cash = rowOf(plan, 'cash')!;
  assert.equal(cash.contribution.kind === 'input' && cash.contribution.suggested, true);
  assert.deepEqual([cash.flow, cash.gain], [15_000, 5_000]);
  const loan = rowOf(plan, 'loan')!;
  assert.deepEqual([loan.flow, loan.gain], [1_000, -150]);
  assert.deepEqual(plan.totals, { contribution: 16_000, gain: 4_850, assets: 140_000, total: 91_850 });
  const saved = plan.apply();
  assert.deepEqual(saved.contributions.filter(row => row.to === lastDate).map(row => row.cents), [15_000, 1_000]);

  const without = { ...data, preferences: { ...data.preferences, includeDebtReturn: false } };
  assert.equal(planUpdate(without, lastDate, { loan: { balance: '481,50' } }).totals.gain, 0);
  const unknown = planUpdate(data, lastDate, { cash: { balance: '1400', contribution: { mode: 'unknown', amount: '' } } });
  assert.equal(rowOf(unknown, 'cash')?.gain, null);
});

test('Bijwerken berekent het rendement standaard automatisch als er geen eerdere inleg is', () => {
  const data = withPeriod(90_000);
  const plan = planUpdate(data, '2026-04-30', { cash: { balance: '1050' }, fund: { balance: '3100' } });
  const cash = rowOf(plan, 'cash')!;
  assert.deepEqual(cash.contribution, { kind: 'input', draft: { mode: 'zero', amount: '' }, automatic: true });
  assert.deepEqual([cash.flow, cash.gain], [0, 5_000]);
  const fund = rowOf(plan, 'fund')!;
  assert.equal(fund.contribution.kind === 'input' && fund.contribution.suggested, true);
  assert.deepEqual([fund.flow, fund.gain], [90_000, -80_000]);
  const saved = plan.apply().contributions.filter(row => row.to === '2026-04-30')
    .map(row => [row.assetId, row.cents]).sort();
  assert.deepEqual(saved, [['cash', 0], ['fund', 90_000]]);
});

test('Bijwerken laat een bestaande stand met onbekende inleg onbekend', () => {
  const data = unwrap(applyRound(withPeriod(90_000), '2026-04-30', [{ assetId: 'cash', cents: 105_000, contribution: null }]));
  const plan = planUpdate(data, '2026-04-30', { cash: { balance: '1060' } });
  const cash = rowOf(plan, 'cash')!;
  assert.deepEqual(cash.contribution, { kind: 'input', draft: { mode: 'unknown', amount: '' }, automatic: true });
  assert.equal(cash.gain, null);
  assert.deepEqual(plan.apply().contributions, data.contributions);
});

test('Bijwerken laat bij het splitsen van een inlegperiode de inleg standaard onbekend', () => {
  const data = withPeriod(90_000);
  const plan = planUpdate(data, splitDate, { fund: { balance: '2500' } });
  const field = rowOf(plan, 'fund')?.contribution;
  assert.equal(field?.kind === 'input' && field.draft.mode, 'unknown');
  assert.deepEqual(plan.apply().contributions, data.contributions);
});

test('Bijwerken toont de opgeslagen inleg van een bestaande stand', () => {
  const data = withPeriod(90_000);
  const plan = planUpdate(data, lastDate, { fund: { balance: '3050' } });
  const fund = rowOf(plan, 'fund')!;
  assert.deepEqual(fund.contribution, { kind: 'input', draft: { mode: 'amount', amount: inputCents(90_000) }, automatic: true });
  assert.deepEqual(plan.apply().contributions, data.contributions);
});

test('Bijwerken stelt een vorige inleg van nul voor', () => {
  const plan = planUpdate(withPeriod(0), '2026-04-30', { fund: { balance: '3100' } });
  const fund = rowOf(plan, 'fund')!;
  assert.deepEqual(fund.contribution, { kind: 'input', draft: { mode: 'zero', amount: '' }, suggested: true, automatic: true });
  assert.deepEqual([fund.flow, fund.gain], [0, 10_000]);
});

test('Bijwerken telt met nul rendement het hele verschil als inleg of opname', () => {
  const data = withPeriod(90_000);
  const difference = { mode: 'difference' as const, amount: '' };
  const up = planUpdate(data, '2026-04-30', { cash: { balance: '1250', contribution: difference }, fund: { balance: '2900', contribution: difference } });
  const cash = rowOf(up, 'cash')!;
  assert.deepEqual(cash.contribution, { kind: 'input', draft: difference, automatic: true, difference: 25_000 });
  assert.deepEqual([cash.flow, cash.gain], [25_000, 0]);
  assert.deepEqual([rowOf(up, 'fund')!.flow, rowOf(up, 'fund')!.gain], [-10_000, 0]);
  assert.deepEqual([up.totals.contribution, up.totals.gain], [15_000, 0]);
  const saved = up.apply();
  assert.deepEqual(saved.contributions.filter(row => row.to === '2026-04-30').map(row => [row.assetId, row.cents]).sort(),
    [['cash', 25_000], ['fund', -10_000]]);
  // Correcting a balance that is already saved replaces its contribution.
  const corrected = planUpdate(saved, '2026-04-30', { cash: { balance: '1300', contribution: difference } }).apply();
  assert.deepEqual(corrected.contributions.filter(row => row.assetId === 'cash').map(row => row.cents), [30_000]);
});

test('Bijwerken vraagt bij nul rendement om een geldig saldo', () => {
  const difference = { mode: 'difference' as const, amount: '' };
  const empty = planUpdate(withPeriod(90_000), '2026-04-30', { cash: { contribution: difference } });
  assert.deepEqual(rowOf(empty, 'cash')!.contribution, { kind: 'input', draft: difference, automatic: true });
  assert.throws(() => empty.apply(), /Vul ook het saldo in voor Spaarrekening/);
  const invalid = planUpdate(withPeriod(90_000), '2026-04-30', { cash: { balance: '12,5,0', contribution: difference } });
  assert.throws(() => invalid.apply(), /Controleer het saldo van Spaarrekening/);
});

test('Bijwerken stelt nul rendement opnieuw voor, ook na een periode zonder verschil', () => {
  const start = unwrap(addAsset(blank(), { id: 'cash', name: 'Spaarrekening', kind: 'savings' }, firstDate, 100_000));
  const moved = unwrap(applyRound(start, splitDate, [{ assetId: 'cash', cents: 120_000, contribution: 20_000 }]));
  const quiet = planUpdate(moved, lastDate, { cash: { balance: '1200' } }).apply();
  assert.equal(quiet.contributions.at(-1)?.cents, 0);
  for (const data of [moved, quiet]) {
    const plan = planUpdate(data, '2026-04-30', { cash: { balance: '900' } });
    const cash = rowOf(plan, 'cash')!;
    assert.deepEqual(cash.contribution,
      { kind: 'input', draft: { mode: 'difference', amount: '' }, suggested: true, automatic: true, difference: -30_000 });
    assert.equal(cash.gain, 0);
    assert.equal(plan.apply().contributions.at(-1)?.cents, -30_000);
  }
  // Without a new balance the proposal saves nothing.
  assert.throws(() => planUpdate(moved, lastDate, {}).apply(), /minstens één/);
});

test('Bijwerken rekent nul rendement bij een splitsing vanaf het begin van de inlegperiode', () => {
  const data = withPeriod(90_000);
  const between = planUpdate(data, '2026-02-10', { fund: { balance: '2200' } }).apply();
  const plan = planUpdate(between, splitDate, { fund: { balance: '2500', contribution: { mode: 'difference', amount: '' } } });
  const field = rowOf(plan, 'fund')!.contribution;
  assert.ok(field.kind === 'input');
  assert.deepEqual([field.difference, field.split?.remaining], [50_000, 40_000]);
  assert.deepEqual(plan.apply().contributions.map(row => [row.from, row.to, row.cents]),
    [[firstDate, splitDate, 50_000], [splitDate, lastDate, 40_000]]);
});

test('Bijwerken berekent het rendement van een schuld niet automatisch', () => {
  const data = unwrap(addAsset(withPeriod(90_000), { id: 'loan', name: 'Hypotheek', kind: 'mortgage' }, firstDate, 50_000));
  const plan = planUpdate(data, '2026-04-30', { loan: { balance: '490' } });
  const loan = rowOf(plan, 'loan')!;
  assert.deepEqual(loan.contribution, { kind: 'input', draft: { mode: 'unknown', amount: '' } });
  assert.equal(loan.gain, null);
  assert.equal(plan.apply().contributions.some(row => row.assetId === 'loan'), false);
});

test('Sluiten kiest geen automatische inleg en biedt nul aan als gewoon bedrag', () => {
  const plan = planClosure(withPeriod(90_000), 'cash', '2026-04-30', { confirmed: true }, now);
  assert.deepEqual(plan.contribution, { kind: 'input', draft: { mode: 'unknown', amount: '' } });
});

test('Bijwerken bewaart alleen een gewijzigde notitie', () => {
  const data = withPeriod(90_000);
  assert.throws(() => planUpdate(data, lastDate, {}, '').apply(), /minstens één/);
  const saved = planUpdate(data, lastDate, {}, ' Vakantie betaald ').apply();
  assert.equal(noteOn(saved, lastDate), 'Vakantie betaald');
  assert.equal(noteOn(planUpdate(saved, lastDate, {}, '').apply(), lastDate), '');
});

test('geplakte standen uit een spreadsheet worden per regel ingelezen', () => {
  const lines = parseBalanceLines([
    'Datum\tSaldo\tInleg',
    '31-12-2023\t€ 12.500,00',
    '',
    '2024-12-31; 14250,5; -1.000',
    '31/12/2025\t',
    '30-02-2025\t100',
    '31-12-2022\t1\t2\t3',
    '31.12.2021\tveel',
  ].join('\n'));
  assert.deepEqual(lines, [
    { line: 2, text: '31-12-2023\t€ 12.500,00', entry: { date: '2023-12-31', cents: 1_250_000 } },
    { line: 4, text: '2024-12-31; 14250,5; -1.000', entry: { date: '2024-12-31', cents: 1_425_050, contribution: -100_000 } },
    { line: 5, text: '31/12/2025\t', error: 'Vul een saldo in.' },
    { line: 6, text: '30-02-2025\t100', error: 'Vul een datum in, bijvoorbeeld 31-12-2024.' },
    { line: 7, text: '31-12-2022\t1\t2\t3', error: 'Gebruik hoogstens drie kolommen: datum, saldo en netto-inleg.' },
    { line: 8, text: '31.12.2021\tveel', error: 'Vul een bedrag in, bijvoorbeeld 1.250,50.' },
  ]);
  assert.equal(parseDate('1-2-2024'), '2024-02-01');
});

test('de snelkeuze vult 31-12 van elk jaar in', () => {
  assert.equal(yearEndLines(2022, 2024), '31-12-2022\t\n31-12-2023\t\n31-12-2024\t');
  assert.throws(() => yearEndLines(2025, 2024), /beginjaar/);
  assert.throws(() => yearEndLines(Number.NaN, 2024), /beginjaar/);
});

test('Post sluiten geeft per veld een melding en noemt het veld bij opslaan', () => {
  const data = withPeriod(90_000);
  const early = planClosure(data, 'cash', '2026-01-01', { confirmed: false }, now);
  assert.equal(early.errors.date, 'Kies een sluitingsdatum op of na de laatste stand van 31 januari 2026.');
  assert.equal(early.errors.confirmed, 'Bevestig de eindstand van € 0.');
  assert.throws(() => early.apply(), /^Error: Kies een sluitingsdatum op of na/);
  assert.equal(planClosure(data, 'cash', '', { confirmed: true }, now).errors.date, 'Kies de sluitingsdatum.');
  assert.throws(() => planClosure(data, 'cash', lastDate, { confirmed: false }, now).apply(), /Bevestig de eindstand/);

  const recipient = planClosure(data, 'cash', lastDate, { confirmed: true, recipientId: 'fund', recipient: { balance: 'veel' } }, now);
  assert.equal(recipient.errors.balance, 'Vul een bedrag in, bijvoorbeeld 1.250,50.');
  assert.throws(() => recipient.apply(), /^Error: Controleer het nieuwe saldo van Fonds\. Vul een bedrag in/);
  const typed = planClosure(data, 'cash', lastDate, { confirmed: true, contribution: { mode: 'amount', amount: 'x' } }, now);
  assert.ok(typed.errors.contribution);
  assert.throws(() => typed.apply(), /^Error: Controleer de netto-inleg van Spaarrekening\./);
  const withDebt = unwrap(addAsset(data, { id: 'loan', name: 'Studieschuld', kind: 'debt' }, firstDate, 50_000));
  const negative = planClosure(withDebt, 'cash', lastDate, { confirmed: true, recipientId: 'loan', recipient: { balance: '-10' } }, now);
  assert.equal(negative.errors.balance, 'Vul de openstaande schuld in als positief bedrag.');
  assert.throws(() => negative.apply(), /^Error: Controleer het nieuwe saldo van Studieschuld\. Vul de openstaande schuld in als positief bedrag\./);
  const targetFlow = planClosure(data, 'cash', lastDate, {
    confirmed: true, recipientId: 'fund', recipient: { balance: '4.000', contribution: { mode: 'amount', amount: 'x' } },
  }, now);
  assert.ok(targetFlow.errors.recipientContribution);
  assert.throws(() => targetFlow.apply(), /^Error: Controleer de netto-inleg van Fonds\./);
  assert.deepEqual(planClosure(data, 'cash', lastDate, { confirmed: true, recipientId: 'fund', recipient: { balance: '4.000' } }, now).errors,
    { date: undefined, confirmed: undefined, contribution: undefined, balance: undefined, recipientContribution: undefined });
});

test('het jaarbereik geeft per veld een melding', () => {
  assert.deepEqual(yearRangeErrors('2015', '2024'), { first: undefined, last: undefined });
  assert.deepEqual(yearRangeErrors('15', '2024'), { first: 'Vul een jaartal in, bijvoorbeeld 2015.', last: undefined });
  assert.equal(yearRangeErrors('2025', '2024').last, 'Kies een eindjaar op of na het beginjaar.');
  assert.equal(yearRangeErrors('1800', '2024').last, 'Kies hoogstens 200 jaar.');
  assert.equal(yearRangeErrors('2015', 'x').last, 'Vul een jaartal in, bijvoorbeeld 2024.');
  assert.deepEqual(yearRangeErrors('0999', '2024'), { first: 'Vul een jaartal vanaf 1000 in.', last: undefined });
  assert.equal(yearRangeErrors('1824', '2024').last, undefined);
  assert.equal(yearRangeErrors('1823', '2024').last, 'Kies hoogstens 200 jaar.');
  assert.throws(() => yearEndLines(1823, 2024), /beginjaar/);
  assert.equal(yearEndLines(1824, 2024).split('\n').length, 201);
});

function withLoan(cents = 20_000_000, term: LoanTerm = { from: '2026-01-01', rate: 3875, payment: 100_000 }): Ledger {
  const data = unwrap(addAsset(blank(), { id: 'house', name: 'Hypotheek', kind: 'mortgage' }, '2026-01-15', cents));
  return unwrap(setLoan(data, 'house', { method: 'nominal', debitDay: 1, terms: [term] }));
}

test('Bijwerken stelt voor een lening de berekende stand en inleg voor', () => {
  const plan = planUpdate(withLoan(), '2026-03-01', {});
  const row = rowOf(plan, 'house')!;
  assert.equal(row.balance, inputCents(19_929_052));
  assert.equal(row.contribution.kind, 'input');
  assert.deepEqual(row.contribution.draft, { mode: 'amount', amount: inputCents(200_000) });
  assert.equal(row.contribution.calculated, true);
  assert.deepEqual(row.calculated, { debits: 2, payment: 100_000 });
  assert.equal(row.debitDay, true);
  const saved = plan.apply();
  assert.deepEqual(saved.measurements.find(m => m.date === '2026-03-01'), { assetId: 'house', date: '2026-03-01', cents: 19_929_052 });
  assert.deepEqual(saved.contributions, [{ assetId: 'house', from: '2026-01-15', to: '2026-03-01', cents: 200_000 }]);
});

test('een aangepaste stand verliest de berekende markering niet voor de inleg', () => {
  const row = rowOf(planUpdate(withLoan(), '2026-03-01', { house: { balance: '199.000,00' } }), 'house')!;
  assert.equal(row.balance, '199.000,00');
  assert.equal(row.contribution.kind, 'input');
  assert.deepEqual(row.contribution.draft, { mode: 'amount', amount: inputCents(200_000) });
  assert.equal(row.contribution.calculated, true);
});

test('geen voorstel zonder afschrijving, vóór de eerste periode, bij een latere stand of een gesloten post', () => {
  const later = unwrap(applyRound(withLoan(), '2026-04-01', [{ assetId: 'house', cents: 19_800_000 }]));
  const cases: [Ledger, string][] = [
    [withLoan(), '2026-01-20'],
    [withLoan(20_000_000, { from: '2026-04-01', rate: 3875, payment: 100_000 }), '2026-03-01'],
    [later, '2026-03-01'],
    [withLoan(0), '2026-03-01'],
  ];
  for (const [data, date] of cases) {
    const row = rowOf(planUpdate(data, date, {}), 'house')!;
    assert.equal(row.balance, '', date);
    assert.equal(row.calculated, undefined, date);
    assert.equal(row.contribution.kind === 'input' ? row.contribution.calculated : undefined, undefined, date);
  }
});

test('Bijwerken bewaart zonder wijziging de voorgestelde stand van een lening', () => {
  const saved = planUpdate(withLoan(), '2026-03-01', {}).apply();
  assert.equal(saved.measurements.find(m => m.date === '2026-03-01')?.cents, 19_929_052);
});

test('een nieuwe lening geldt standaard vanaf de laatste stand, zodat het eerste voorstel meteen werkt', () => {
  // The last stand is on the first of the month and the debit falls on the last working day of that month.
  const data = unwrap(addAsset(blank(), { id: 'house', name: 'Hypotheek', kind: 'mortgage' }, '2026-11-01', 20_000_000));
  const from = loanDraft(data.assets[0], history(data, 'house'), '2026-12-02').terms[0].from;
  assert.equal(from, '2026-11-01');
  const withTerm = unwrap(setLoan(data, 'house', { method: 'nominal', debitDay: 0, terms: [{ from, rate: 3875, payment: 100_000 }] }));
  assert.deepEqual(rowOf(planUpdate(withTerm, '2027-01-01', {}), 'house')?.calculated, { debits: 2, payment: 100_000 });
});

test('Bijwerken meldt een ongeldig saldo bij het veld en noemt de post bij opslaan', () => {
  const data = withPeriod(0);
  const plan = planUpdate(data, splitDate, { fund: { balance: '12,5,0' } });
  assert.match(rowOf(plan, 'fund')?.balanceError ?? '', /Vul een bedrag in/);
  assert.equal(rowOf(plan, 'cash')?.balanceError, undefined);
  assert.throws(() => plan.apply(), /Controleer het saldo van Fonds\. Vul een bedrag in/);
  const pasted = planUpdate(data, splitDate, { fund: { balance: '€ 2 500,00' } });
  assert.equal(rowOf(pasted, 'fund')?.balanceError, undefined);
  assert.equal(history(pasted.apply(), 'fund').find(row => row.date === splitDate)?.cents, 250_000);
});

test('Bijwerken geeft per post een melding bij een ongeldige inleg en noemt de post bij opslaan', () => {
  const data = withPeriod(90_000);
  const plan = planUpdate(data, '2026-04-30', { fund: { balance: '3100', contribution: { mode: 'amount', amount: '12,3,4' } } });
  const fund = rowOf(plan, 'fund')!;
  assert.match(fund.contributionError ?? '', /Vul een bedrag in/);
  assert.equal(rowOf(plan, 'cash')?.contributionError, undefined);
  assert.throws(() => plan.apply(), /^Error: Controleer de netto-inleg van Fonds\. Vul een bedrag in/);
  const empty = planUpdate(data, '2026-04-30', { fund: { balance: '3100', contribution: { mode: 'amount', amount: ' ' } } });
  assert.match(rowOf(empty, 'fund')?.contributionError ?? '', /Vul een bedrag in/);
});

test('Bijwerken markeert een ontbrekend saldo bij een ingevulde inleg', () => {
  const data = withPeriod(90_000);
  const plan = planUpdate(data, '2026-04-30', { fund: { contribution: { mode: 'zero', amount: '' } } });
  assert.equal(rowOf(plan, 'fund')?.balanceError, 'Vul ook het saldo in.');
  assert.equal(rowOf(plan, 'cash')?.balanceError, undefined);
  assert.throws(() => plan.apply(), /Vul ook het saldo in voor Fonds/);
});

test('Bijwerken noemt bij een schuld het betaalde bedrag', () => {
  const start = unwrap(addAsset(blank(), { id: 'loan', name: 'Studieschuld', kind: 'debt' }, firstDate, 50_000));
  const plan = planUpdate(start, splitDate, { loan: { balance: '490', contribution: { mode: 'amount', amount: 'tien' } } });
  assert.throws(() => plan.apply(), /^Error: Controleer het betaalde bedrag van Studieschuld\./);
});

test('Post toevoegen geeft per veld een melding en noemt het veld bij opslaan', () => {
  const data = blank();
  const draft = { name: 'Spaarrekening', kind: 'savings' as const, date: '2026-01-01', balance: '1.250,50' };
  const valid = planNewAsset(data, draft, now);
  assert.deepEqual(valid.errors, { name: undefined, date: undefined, balance: undefined });
  assert.equal(history(valid.apply('new'), 'new')[0].cents, 125_050);
  const spaces = planNewAsset(data, { ...draft, name: '   ' }, now);
  assert.equal(spaces.errors.name, 'Geef de post een naam.');
  assert.throws(() => spaces.apply('new'), { message: 'Geef de post een naam.' });
  assert.equal(planNewAsset(data, { ...draft, date: '' }, now).errors.date, 'Kies de datum van de beginstand.');
  const empty = planNewAsset(data, { ...draft, balance: '' }, now);
  assert.match(empty.errors.balance ?? '', /Vul een bedrag in/);
  assert.throws(() => empty.apply('new'), /^Error: Controleer de beginstand\. Vul een bedrag in/);
  const negativeDebt = planNewAsset(data, { ...draft, kind: 'debt', balance: '-5' }, now);
  assert.equal(negativeDebt.errors.balance, 'Vul de openstaande schuld in als positief bedrag.');
  assert.throws(() => negativeDebt.apply('new'), /^Error: Controleer de openstaande schuld\./);
  assert.equal(planNewAsset(data, { ...draft, balance: '-5' }, now).errors.balance, undefined);
  // The first field in screen order comes first in the summary.
  assert.throws(() => planNewAsset(data, { ...draft, name: '', balance: '' }, now).apply('new'), { message: 'Geef de post een naam.' });
});

test('Post toevoegen accepteert de opgegeven huidige datum en weigert een latere beginstand', () => {
  const data = blank();
  const draft = { name: 'Spaarrekening', kind: 'savings' as const, date: '2026-04-30', balance: '1.250,50' };
  const rejected = planNewAsset(data, draft, '2026-04-29');
  assert.equal(rejected.errors.date, 'Kies voor de beginstand een datum tot en met vandaag.');
  assert.throws(() => rejected.apply('new'), /tot en met vandaag/);
  const added = planNewAsset(data, draft, now).apply('new');
  assert.equal(history(added, 'new')[0].date, now);
});

test('Post sluiten accepteert de opgegeven huidige datum en weigert een latere sluitingsdatum', () => {
  const data = withPeriod(90_000);
  const draft = { confirmed: true };
  const rejected = planClosure(data, 'cash', '2026-04-30', draft, '2026-04-29');
  assert.equal(rejected.errors.date, 'Kies een sluitingsdatum tot en met vandaag.');
  assert.throws(() => rejected.apply(), /tot en met vandaag/);
  const closed = planClosure(data, 'cash', '2026-04-30', draft, now).apply();
  assert.equal(closed.assets.find(asset => asset.id === 'cash')?.closedOn, now);
});
