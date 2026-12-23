import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from '../src/domain/result.ts';
import { blank, shownCents } from '../src/ledger/model.ts';
import { addAsset, applyRound, closeAsset } from '../src/ledger/operations.ts';
import { snapshot } from '../src/ledger/queries.ts';
import { lifetimeReturn } from '../src/ledger/returns.ts';
import { validate } from '../src/ledger/validate.ts';
import { brokenRule } from './fixtures.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { chartLabel, chartSeriesOf, debtSeriesOf, lastCompleteMonthEnd, milestones, monthStatement, overviewOf, rangeOf, lastCompleteMonth, type DebtSeries, type OverviewModel, type OverviewRange } from '../src/overviewData.ts';

function overview(data: Ledger, date: string, range: OverviewRange, trendAssetId = '', debtRange?: OverviewRange, debtSeries?: DebtSeries) {
  return overviewOf(data, date, { range, debtRange, trendAssetId, debtSeries });
}

/** The monthly contribution chart without its axis labels, which have a test of their own. */
function months(view: OverviewModel) {
  return view.contributions!.monthly.map(({ month, contribution, gain }) => ({ month, contribution, gain }));
}

/** The debt chart points without their axis labels. */
function debtPoints(view: OverviewModel) {
  return view.debt!.points.map(({ date, debt, loans, mortgage }) => ({ date, debt, loans, mortgage }));
}

test('het overzicht toont schulden per kaart als openstaand bedrag, ook zonder hypotheek', () => {
  let data = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 100_000));
  data = unwrap(addAsset(data, { id: 'car', name: 'Autolening', kind: 'debt' }, '2026-01-31', 40_000));
  const without = overview(data, '2026-01-31', 12).current;
  assert.deepEqual([without.debts, without.mortgage, without.otherDebts], [40_000, 0, 40_000]);
  assert.deepEqual(without.mortgageRows, []);
  data = unwrap(addAsset(data, { id: 'home', name: 'Hypotheek', kind: 'mortgage' }, '2026-01-31', 25_000_000));
  const { current } = overview(data, '2026-01-31', 12);
  const shown = (rows: { id: string; shown: number }[]) => rows.map(row => [row.id, row.shown]);
  // The debt cards list the outstanding amount, where the total wealth lists a debt as a negative amount.
  assert.deepEqual(shown(current.debtRows), [['home', 25_000_000], ['car', 40_000]]);
  assert.deepEqual(shown(current.mortgageRows), [['home', 25_000_000]]);
  assert.deepEqual(shown(current.otherDebtRows), [['car', 40_000]]);
  assert.deepEqual(shown(current.rows.filter(row => row.id === 'car')), [['car', -40_000]]);
});

function investmentHistory() {
  const start = unwrap(addAsset(blank(), { id: 'fund', name: 'Fonds', kind: 'investment' }, '2024-01-31', 10_000));
  const olderReturn = unwrap(applyRound(start, '2024-02-29', [{ assetId: 'fund', cents: 12_000, contribution: 1_000 }]));
  const laterStand = unwrap(applyRound(olderReturn, '2025-02-28', [{ assetId: 'fund', cents: 13_000 }]));
  const decemberStand = unwrap(applyRound(laterStand, '2025-12-31', [{ assetId: 'fund', cents: 14_000 }]));
  return unwrap(applyRound(decemberStand, '2026-01-31', [{ assetId: 'fund', cents: 15_000, contribution: 0 }]));
}

test('Alles toont oudere inleg en rendement en laat ontbrekende kalendermaanden open', () => {
  const view = overview(investmentHistory(), '2026-02-15', 'all', '');
  assert.deepEqual(view.wealth.points.map(row => row.date), ['2024-01-31', '2024-02-29', '2025-02-28', '2025-12-31', '2026-01-31']);
  assert.equal(months(view).length, 26);
  assert.deepEqual(months(view)[1], { month: '2024-02', contribution: 1_000, gain: 1_000 });
  assert.deepEqual(months(view)[2], { month: '2024-03', contribution: null, gain: null });
  assert.deepEqual(months(view).at(-2), { month: '2026-01', contribution: 0, gain: 1_000 });
  assert.deepEqual(months(view).at(-1), { month: '2026-02', contribution: null, gain: null });
});

test('grafiekperiodes gelden voor vermogen, posten en kalendermaanden', () => {
  const older = unwrap(applyRound(investmentHistory(), '2025-07-31', [{ assetId: 'fund', cents: 13_200 }]));
  const data = unwrap(applyRound(older, '2025-10-31', [{ assetId: 'fund', cents: 13_500 }]));
  const dates = ['2025-07-31', '2025-10-31', '2025-12-31', '2026-01-31'];
  for (const [range, month, size] of [[3, '2025-12', 3], [6, '2025-09', 6], [12, '2025-03', 12]] as const) {
    const view = overview(data, '2026-02-15', range, 'onbekend');
    assert.deepEqual(view.wealth.points.map(row => row.date), dates.filter(date => date.slice(0, 7) >= month));
    assert.deepEqual(view.asset.points.map(row => row.date), dates.filter(date => date.slice(0, 7) >= month));
    assert.equal(view.asset.selected?.id, 'fund');
    assert.equal(months(view)[0].month, month);
    assert.equal(months(view).length, size);
  }
});

test('de maandgrafiek blijft leeg als bekend rendement buiten de gekozen periode valt', () => {
  const view = overview(investmentHistory(), '2025-12-31', 3, 'fund');
  assert.deepEqual(months(view), []);
  assert.equal(view.contributions!.periods[0].to, '2025-12-31');
  assert.equal(view.contributions!.periods.find(row => row.to === '2024-02-29')?.gain, 1_000);
});

test('het overzicht vergelijkt peildata en berekent de voortgang van ieder spaardoel', () => {
  const start = unwrap(addAsset(investmentHistory(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2025-12-31', 5_000));
  const mixed = unwrap(addAsset(start, { id: 'debt', name: 'Lening', kind: 'debt' }, '2025-12-31', 2_000));
  const data = unwrap(closeAsset(mixed, 'debt', '2026-01-15'));
  data.preferences.goals = [
    { id: 'buffer', name: 'Buffer', cents: 10_000, assetIds: ['cash'] },
    { id: 'invest', name: 'Beleggen', cents: 10_000, assetIds: ['fund', 'debt'] },
  ];
  const view = overview(data, '2026-01-31', 3, 'debt');
  assert.equal(view.delta, 3_000);
  assert.equal(view.current.total, 20_000);
  assert.deepEqual(view.debt!.points.map(row => row.debt), [2_000, 0, 0]);
  assert.deepEqual(view.debt!.change, { from: '2025-12-31', cents: -2_000 });
  assert.deepEqual(view.asset.points.map(row => row.balance), [2_000, 0]);
  assert.deepEqual(view.goals.map(goal => [goal.value, goal.pct, goal.bar, goal.remaining]), [[5_000, 50, 50, 5_000], [15_000, 150, 100, 0]]);
  assert.equal(overview(data, '2026-02-15', 3, '').delta, null);
  assert.equal(overview(data, '2023-12-31', 'all', '').hasStand, false);
});

test('een schuldenvrij doel toont het openstaande bedrag op de gekozen peildatum', () => {
  const start = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-01', 5_000));
  const both = unwrap(addAsset(start, { id: 'mortgage', name: 'Hypotheek', kind: 'mortgage' }, '2026-02-01', 10_000));
  const paidOff = unwrap(closeAsset(both, 'loan', '2026-03-01'));
  const data = unwrap(applyRound(paidOff, '2026-04-01', [{ assetId: 'mortgage', cents: 0 }]));
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan', 'mortgage'] }];
  for (const [date, amount, pct] of [['2026-01-15', null, null], ['2026-02-15', 15_000, 0],
    ['2026-03-15', 10_000, 33.3], ['2026-04-01', 0, 100]] as const) {
    const goal = overview(data, date, 3, '').goals[0];
    assert.equal(goal.value, amount);
    assert.equal(goal.remaining, amount);
    assert.equal(goal.pct, pct);
  }
});

test('schuldvoortgang telt de hoogste stand van iedere schuld tot de peildatum op, ook buiten de grafiekperiode', () => {
  const start = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2025-01-01', 10_000));
  const both = unwrap(addAsset(start, { id: 'mortgage', name: 'Hypotheek', kind: 'mortgage' }, '2025-01-01', 5_000));
  const peak = unwrap(applyRound(both, '2025-02-01', [{ assetId: 'loan', cents: 1_000 }, { assetId: 'mortgage', cents: 19_000 }]));
  const repaid = unwrap(applyRound(peak, '2026-01-01', [{ assetId: 'loan', cents: 0 }, { assetId: 'mortgage', cents: 5_000 }]));
  const data = unwrap(applyRound(repaid, '2026-02-01', [{ assetId: 'mortgage', cents: 30_000 }]));
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan', 'mortgage'] }];
  assert.equal(overview(data, '2026-01-15', 3, '').goals[0].pct, 82.8);
  assert.equal(overview(data, '2026-02-15', 3, '').goals[0].pct, 25);
});

test('een later toegevoegd hypotheekdeel laat de eerdere aflossing op het eerste deel meetellen', () => {
  const start = unwrap(addAsset(blank(), { id: 'part-1', name: 'Hypotheek deel 1', kind: 'mortgage' }, '2018-01-31', 20_000_000));
  const lower = unwrap(applyRound(start, '2025-01-31', [{ assetId: 'part-1', cents: 15_000_000 }]));
  const both = unwrap(addAsset(lower, { id: 'part-2', name: 'Hypotheek deel 2', kind: 'mortgage' }, '2025-02-28', 5_000_000));
  const data = unwrap(applyRound(both, '2026-01-31', [{ assetId: 'part-1', cents: 14_000_000 }, { assetId: 'part-2', cents: 4_500_000 }]));
  data.preferences.goals = [{ id: 'debt-free', name: 'Hypotheekvrij', cents: 0, assetIds: ['part-1', 'part-2'] }];
  const goal = overview(data, '2026-01-31', 3, '').goals[0];
  assert.ok(goal.kind === 'debt-free');
  assert.deepEqual([goal.peak, goal.remaining, goal.repaid, goal.pct], [25_000_000, 18_500_000, 6_500_000, 26]);
});

test('de voortgang van een schuldenvrij doel bereikt pas 100 procent bij een nulstand', () => {
  const start = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-01', 0));
  const borrowed = unwrap(applyRound(start, '2026-02-01', [{ assetId: 'loan', cents: 10_000 }]));
  const data = unwrap(applyRound(borrowed, '2026-03-01', [{ assetId: 'loan', cents: 1 }]));
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan'] }];
  assert.equal(overview(data, '2026-01-01', 3, '').goals[0].pct, 100);
  assert.equal(overview(data, '2026-03-01', 3, '').goals[0].pct, 99.9);
});

test('een kleine aflossing telt mee met één decimaal en het afgeloste bedrag', () => {
  const start = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-10-31', 1_000_000));
  const data = unwrap(applyRound(start, '2026-11-30', [{ assetId: 'loan', cents: 997_000 }]));
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan'] }];
  const goal = overview(data, '2026-11-30', 3, '').goals[0];
  assert.equal(goal.kind, 'debt-free');
  assert.equal(goal.pct, 0.3);
  assert.equal(goal.kind === 'debt-free' ? goal.repaid : null, 3_000);
});

test('een spaardoel toont het percentage met één decimaal', () => {
  const data = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-01', 3_333));
  data.preferences.goals = [{ id: 'buffer', name: 'Buffer', cents: 10_000, assetIds: ['cash'] }];
  assert.equal(overview(data, '2026-01-01', 3, '').goals[0].pct, 33.3);
});

function statementLedger() {
  let data = blank();
  data = unwrap(addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 100_000));
  data = unwrap(addAsset(data, { id: 'fund', name: 'Fonds', kind: 'investment' }, '2026-01-31', 200_000));
  data = unwrap(addAsset(data, { id: 'old', name: 'Oude rekening', kind: 'savings' }, '2026-01-31', 30_000));
  data = unwrap(addAsset(data, { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-31', 50_000));
  data = unwrap(applyRound(data, '2026-02-28', [
    { assetId: 'cash', cents: 110_000 },
    { assetId: 'fund', cents: 215_000, contribution: 10_000 },
    { assetId: 'loan', cents: 45_500, contribution: 5_000 },
  ]));
  return unwrap(closeAsset(data, 'old', '2026-02-14', { assetId: 'cash', cents: 130_000 }));
}

test('het maandoverzicht toont saldo, verschil, inleg en rendement per post', () => {
  const statement = monthStatement(statementLedger(), '2026-02-28');
  assert.equal(statement.month, '2026-02');
  assert.deepEqual(statement.rows.map(row => [row.name, row.balance, row.change, row.contribution, row.gain, row.closed]), [
    ['Sparen', 110_000, 10_000, null, null, false],
    ['Fonds', 215_000, 15_000, 10_000, 5_000, false],
    ['Oude rekening', 0, -30_000, null, null, true],
    ['Lening', 45_500, 4_500, 5_000, -500, false],
  ]);
  assert.deepEqual(statement.totals, {
    assets: 325_000, debts: 45_500, total: 279_500, change: -500, repaid: 4_500, contribution: 15_000, gain: 4_500,
  });
});

test('het maandoverzicht laat schuldrente buiten de totalen als de voorkeur uit staat', () => {
  const data = statementLedger();
  const statement = monthStatement({ ...data, preferences: { ...data.preferences, includeDebtReturn: false } }, '2026-02-28');
  assert.equal(statement.totals.contribution, 10_000);
  assert.equal(statement.totals.gain, 5_000);
});

test('zonder vorige stand of inleg blijven verschil en totalen leeg', () => {
  const statement = monthStatement(statementLedger(), '2026-01-31');
  assert.deepEqual(statement.rows.map(row => row.change), [null, null, null, null]);
  assert.deepEqual([statement.totals.change, statement.totals.contribution, statement.totals.gain, statement.totals.repaid], [null, null, null, null]);
});

test('het maandoverzicht gebruikt de laatste volledige maand', () => {
  assert.equal(lastCompleteMonthEnd('2026-12-05'), '2026-11-30');
  assert.equal(lastCompleteMonthEnd('2026-03-01'), '2026-02-28');
  assert.equal(lastCompleteMonthEnd('2026-11-30'), '2026-11-30');
  assert.equal(lastCompleteMonthEnd('2024-02-29'), '2024-02-29');
  assert.equal(monthStatement(statementLedger(), lastCompleteMonthEnd('2026-03-10')).month, '2026-02');
});

function cashSeries(values: [string, number][], step = 1_000_000): Ledger {
  let data = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, values[0][0], values[0][1]));
  for (const [date, cents] of values.slice(1)) { data = unwrap(applyRound(data, date, [{ assetId: 'cash', cents }])); }
  return { ...data, preferences: { ...data.preferences, milestoneStep: step } };
}

test('mijlpalen bij een stijgende reeks', () => {
  const data = cashSeries([['2026-01-31', 800_000], ['2026-02-28', 1_200_000], ['2026-03-31', 2_100_000], ['2026-04-30', 2_400_000]]);
  assert.deepEqual(milestones(data, '2026-04-30'), {
    step: 1_000_000, start: 800_000,
    reached: [{ cents: 1_000_000, date: '2026-02-28' }, { cents: 2_000_000, date: '2026-03-31' }],
    next: { cents: 3_000_000, remaining: 600_000, pct: 40 },
  });
  assert.equal(milestones(data, '2026-01-31')?.reached.length, 0);
});

test('een mijlpaal blijft behaald na een daling en de volgende is weer de gemiste', () => {
  const data = cashSeries([['2026-01-31', 900_000], ['2026-02-28', 1_100_000], ['2026-03-31', 950_000]], 500_000);
  assert.deepEqual(milestones(data, '2026-03-31'), {
    step: 500_000, start: 900_000,
    reached: [{ cents: 1_000_000, date: '2026-02-28' }],
    next: { cents: 1_000_000, remaining: 50_000, pct: 90 },
  });
});

test('een mijlpaalstap van 0 zet mijlpalen uit', () => {
  assert.equal(milestones(cashSeries([['2026-01-31', 900_000]], 0), '2026-01-31'), null);
});

test('een oude administratie krijgt de standaardmijlpaalstap', () => {
  const { milestoneStep: _step, ...preferences } = blank().preferences;
  assert.equal(validate({ ...blank(), preferences }).preferences.milestoneStep, 1_000_000);
  assert.equal(brokenRule({ ...blank(), preferences: { ...preferences, milestoneStep: 123 } }), 'preferences');
});

test('totaal rendement ooit telt bekende perioden op en volgt de schuldvoorkeur', () => {
  let data = blank();
  data = unwrap(addAsset(data, { id: 'fund', name: 'Fonds', kind: 'investment' }, '2026-01-31', 100_000));
  data = unwrap(addAsset(data, { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-31', 50_000));
  data = unwrap(applyRound(data, '2026-02-28', [{ assetId: 'fund', cents: 115_000, contribution: 10_000 }, { assetId: 'loan', cents: 45_500, contribution: 5_000 }]));
  data = unwrap(applyRound(data, '2026-03-31', [{ assetId: 'fund', cents: 120_000, contribution: 0 }, { assetId: 'loan', cents: 40_800, contribution: 5_000 }]));
  data = unwrap(applyRound(data, '2026-04-30', [{ assetId: 'fund', cents: 126_000, contribution: 2_000 }, { assetId: 'loan', cents: 36_000, contribution: 5_000 }]));
  assert.deepEqual(lifetimeReturn(data, '2026-04-30'), { contribution: 27_000, gain: 13_000, pct: 11.6 });
  assert.deepEqual(lifetimeReturn(data, '2026-04-30', 'fund'), { contribution: 12_000, gain: 14_000, pct: 12.5 });
  assert.deepEqual(lifetimeReturn(data, '2026-04-30', 'loan'), { contribution: 15_000, gain: -1_000, pct: null });
  const without = { ...data, preferences: { ...data.preferences, includeDebtReturn: false } };
  assert.deepEqual(lifetimeReturn(without, '2026-04-30'), { contribution: 12_000, gain: 14_000, pct: 12.5 });
  assert.equal(lifetimeReturn(blank(), '2026-04-30'), null);

  assert.deepEqual(lastCompleteMonth(data, '2026-04-30'), {
    month: '2026-04', contribution: 7_000, gain: 3_800, previous: { month: '2026-03', contribution: 5_000, gain: 4_700 },
  });
  assert.deepEqual(lastCompleteMonth(data, '2026-05-12'), {
    month: '2026-04', contribution: 7_000, gain: 3_800, previous: { month: '2026-03', contribution: 5_000, gain: 4_700 },
  });
});

test('de vermogensgrafiek bevat per peildatum ook liquide en direct beschikbare middelen', () => {
  const withSavings = unwrap(addAsset(investmentHistory(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2025-12-31', 5_000));
  const withHouse = unwrap(addAsset(withSavings, { id: 'house', name: 'Woning', kind: 'property' }, '2025-12-31', 100_000));
  const data = unwrap(addAsset(withHouse, { id: 'debt', name: 'Lening', kind: 'debt' }, '2025-12-31', 2_000));
  const view = overview(data, '2026-01-31', 3, '');
  assert.deepEqual(view.wealth.points.map(({ date, total, liquid, direct }) => ({ date, total, liquid, direct })), [
    { date: '2025-12-31', total: 117_000, liquid: 19_000, direct: 5_000 },
    { date: '2026-01-31', total: 118_000, liquid: 20_000, direct: 5_000 },
  ]);
});

test('liquide en direct in de grafiek volgen een afwijkende beschikbaarheid, net als de kaarten', () => {
  const withLocked = unwrap(addAsset(investmentHistory(), { id: 'deposit', name: 'Deposito', kind: 'savings', availability: 'locked' }, '2025-12-31', 7_000));
  const data = unwrap(addAsset(withLocked, { id: 'fund-direct', name: 'Direct fonds', kind: 'investment', availability: 'direct' }, '2025-12-31', 3_000));
  const view = overview(data, '2026-01-31', 3, '');
  assert.deepEqual(view.wealth.points.map(({ date, liquid, direct }) => ({ date, liquid, direct })), [
    { date: '2025-12-31', liquid: 17_000, direct: 3_000 },
    { date: '2026-01-31', liquid: 18_000, direct: 3_000 },
  ]);
  for (const point of view.wealth.points) {
    const card = snapshot(data, point.date);
    assert.deepEqual([point.total, point.liquid, point.direct], [card.total, card.liquid, card.direct]);
  }
});

test('een opgeslagen grafiekreeks wordt teruggelezen en valt anders terug op totaal', () => {
  assert.equal(chartSeriesOf('liquid'), 'liquid');
  assert.equal(chartSeriesOf('direct'), 'direct');
  assert.equal(chartSeriesOf(null), 'total');
  assert.equal(chartSeriesOf('debt'), 'total');
  assert.equal(chartSeriesOf('investments'), 'investments');
});

test('de schuldgrafiek splitst schulden zonder hypotheek, de hypotheek en beide samen', () => {
  const withLoan = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2025-12-31', 3_000));
  const both = unwrap(addAsset(withLoan, { id: 'mortgage', name: 'Hypotheek', kind: 'mortgage' }, '2025-12-31', 100_000));
  const data = unwrap(applyRound(both, '2026-01-31', [{ assetId: 'loan', cents: 2_500 }, { assetId: 'mortgage', cents: 99_000 }]));
  const view = overview(data, '2026-01-31', 3, '');
  assert.deepEqual(debtPoints(view), [
    { date: '2025-12-31', debt: 103_000, loans: 3_000, mortgage: 100_000 },
    { date: '2026-01-31', debt: 101_500, loans: 2_500, mortgage: 99_000 },
  ]);
  assert.equal(view.debt!.series, 'debt');
  assert.equal(view.debt!.choosable, true);
  assert.deepEqual(view.debt!.change, { from: '2025-12-31', cents: -1_500 });
  assert.deepEqual(overview(data, '2026-01-31', 3, '', 3, 'loans').debt!.change, { from: '2025-12-31', cents: -500 });
  assert.deepEqual(overview(data, '2026-01-31', 3, '', 3, 'mortgage').debt!.change, { from: '2025-12-31', cents: -1_000 });
});

test('zonder lening én hypotheek toont de schuldgrafiek alle schulden, ook als er een andere reeks is bewaard', () => {
  const withLoan = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2025-12-31', 3_000));
  const debt = overview(withLoan, '2025-12-31', 3, '', 3, 'mortgage').debt!;
  assert.equal(debt.choosable, false);
  assert.equal(debt.series, 'debt');
  assert.deepEqual(debt.points.map(row => row.debt), [3_000]);
  assert.equal(debt.change, null);
  const cash = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2025-12-31', 3_000));
  assert.equal(overview(cash, '2025-12-31', 3).debt, null);
});

test('een hypotheek die later begint, start in de schuldgrafiek bij zijn eerste stand en beide reeksen samen beginnen pas als ze er allebei zijn', () => {
  const withLoan = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2018-05-01', 12_000));
  const both = unwrap(addAsset(withLoan, { id: 'mortgage', name: 'Hypotheek', kind: 'mortgage' }, '2018-05-11', 200_000));
  const data = unwrap(applyRound(both, '2018-06-30', [{ assetId: 'loan', cents: 11_000 }, { assetId: 'mortgage', cents: 199_000 }]));
  const series = (debtSeries: DebtSeries) => overview(data, '2018-06-30', 'all', '', 'all', debtSeries);
  assert.deepEqual(debtPoints(series('loans')), [
    { date: '2018-05-01', debt: null, loans: 12_000, mortgage: null },
    { date: '2018-05-11', debt: 212_000, loans: 12_000, mortgage: 200_000 },
    { date: '2018-06-30', debt: 210_000, loans: 11_000, mortgage: 199_000 },
  ]);
  assert.deepEqual(series('debt').debt!.points.map(row => row.date), ['2018-05-11', '2018-06-30']);
  assert.deepEqual(series('mortgage').debt!.points.map(row => row.date), ['2018-05-11', '2018-06-30']);
  assert.deepEqual(series('debt').debt!.change, { from: '2018-05-11', cents: -2_000 });
  assert.deepEqual(series('mortgage').debt!.change, { from: '2018-05-11', cents: -1_000 });
  assert.deepEqual(series('loans').debt!.change, { from: '2018-05-01', cents: -1_000 });
});

test('een opgeslagen schuldreeks wordt teruggelezen en valt anders terug op beide', () => {
  assert.equal(debtSeriesOf('loans'), 'loans');
  assert.equal(debtSeriesOf('mortgage'), 'mortgage');
  assert.equal(debtSeriesOf(null), 'debt');
  assert.equal(debtSeriesOf('total'), 'debt');
});

test('de periodes van drie en vijf jaar tellen terug vanaf de maand van de peildatum', () => {
  let data = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2020-12-31', 9_000));
  for (const [date, cents] of [['2021-12-31', 8_000], ['2023-01-31', 7_000], ['2023-12-31', 6_000], ['2025-12-31', 5_000]] as const) {
    data = unwrap(applyRound(data, date, [{ assetId: 'loan', cents }]));
  }
  assert.deepEqual(overview(data, '2025-12-31', 36, '').wealth.points.map(row => row.date), ['2023-01-31', '2023-12-31', '2025-12-31']);
  assert.deepEqual(overview(data, '2025-12-31', 60, '').wealth.points.map(row => row.date), ['2021-12-31', '2023-01-31', '2023-12-31', '2025-12-31']);
  assert.deepEqual(overview(data, '2025-12-31', 12, '', 36).debt!.points.map(row => row.date), ['2023-01-31', '2023-12-31', '2025-12-31']);
});

test('de schuldgrafiek heeft een eigen periode, los van de vermogensgrafiek', () => {
  const start = unwrap(addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2024-01-31', 5_000));
  const data = unwrap(applyRound(unwrap(applyRound(start, '2025-06-30', [{ assetId: 'loan', cents: 4_000 }])), '2026-01-31', [{ assetId: 'loan', cents: 3_000 }]));
  const view = overview(data, '2026-01-31', 3, '', 'all');
  assert.deepEqual(view.wealth.points.map(row => row.date), ['2026-01-31']);
  assert.deepEqual(view.debt!.points.map(row => [row.date, row.label, row.debt]), [['2024-01-31', "jan '24", 5_000], ['2025-06-30', "jun '25", 4_000], ['2026-01-31', "jan '26", 3_000]]);
  assert.deepEqual(view.debt!.change, { from: '2024-01-31', cents: -2_000 });
  // Without a period of its own the debt chart follows the other charts.
  assert.deepEqual(overview(data, '2026-01-31', 12, '').debt!.points.map(row => row.date), ['2025-06-30', '2026-01-31']);
});

test('een opgeslagen grafiekperiode wordt teruggelezen en valt anders terug op de standaard', () => {
  assert.equal(rangeOf('3', 12), 3);
  assert.equal(rangeOf('all', 12), 'all');
  assert.equal(rangeOf('36', 12), 36);
  assert.equal(rangeOf('60', 12), 60);
  assert.equal(rangeOf(null, 12), 12);
  assert.equal(rangeOf('24', 'all'), 'all');
});

test('de as toont het jaar bij een periode van een jaar of langer', () => {
  assert.equal(chartLabel('2024-01-31', 3), 'jan');
  assert.equal(chartLabel('2024-01-31', 6), 'jan');
  assert.equal(chartLabel('2024-01-31', 12), "jan '24");
  assert.equal(chartLabel('2024-01-31', 36), "jan '24");
  assert.equal(chartLabel('2024-01-31', 60), "jan '24");
  assert.equal(chartLabel('2018-12', 'all'), "dec '18");
});

test('de vermogensgrafiek kan alleen de beleggingen tonen', () => {
  const fund = unwrap(addAsset(blank(), { id: 'fund', name: 'Fonds', kind: 'investment' }, '2026-01-31', 10_000));
  const second = unwrap(addAsset(fund, { id: 'etf', name: 'ETF', kind: 'investment' }, '2026-01-31', 5_000));
  const cash = unwrap(addAsset(second, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 7_000));
  const data = unwrap(applyRound(cash, '2026-02-28', [{ assetId: 'fund', cents: 11_000 }, { assetId: 'cash', cents: 8_000 }]));
  const view = overview(data, '2026-02-28', 3, '');
  assert.deepEqual(view.wealth.points.map(row => [row.date, row.investments, row.total]), [['2026-01-31', 15_000, 22_000], ['2026-02-28', 16_000, 24_000]]);
});

test('de grafiekpunten krijgen hun aslabel voor de gekozen periode', () => {
  const short = overview(investmentHistory(), '2026-01-31', 3, 'fund');
  assert.deepEqual(short.wealth.points.map(row => row.label), ['dec', 'jan']);
  assert.deepEqual(short.asset.points.map(row => row.label), ['dec', 'jan']);
  assert.deepEqual(short.contributions!.monthly.map(row => row.label), ['nov', 'dec', 'jan']);
  const all = overview(investmentHistory(), '2026-01-31', 'all', 'fund');
  assert.equal(all.wealth.points[0].label, "jan '24");
  assert.equal(all.contributions!.monthly[0].label, "jan '24");
});

test('de gekozen vermogensreeks staat in het overzicht en valt terug op totaal', () => {
  assert.equal(overviewOf(investmentHistory(), '2026-01-31', { range: 3, series: 'liquid' }).wealth.series, 'liquid');
  assert.equal(overview(investmentHistory(), '2026-01-31', 3).wealth.series, 'total');
});

test('schulden staan in het overzicht met een minteken, bezittingen zonder', () => {
  assert.equal(shownCents('debt', 2_000), -2_000);
  assert.equal(shownCents('mortgage', 2_000), -2_000);
  assert.equal(shownCents('savings', 2_000), 2_000);
  const cash = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 5_000));
  const data = unwrap(addAsset(cash, { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-31', 2_000));
  const view = overview(data, '2026-01-31', 3);
  assert.deepEqual(view.current.rows.map(row => [row.id, row.shown]), [['cash', 5_000], ['loan', -2_000]]);
  assert.deepEqual(view.statement.rows.map(row => [row.id, row.shown]), [['cash', 5_000], ['loan', -2_000]]);
});

test('de inzichten ontbreken zonder stand en vergelijken de maand met de maand ervoor', () => {
  assert.equal(overview(blank(), '2026-01-31', 3).insights, null);
  const insights = overview(investmentHistory(), '2026-02-15', 'all').insights!;
  assert.equal(insights.month.month, '2026-01');
  assert.equal(insights.month.contribution, 0);
  assert.deepEqual(insights.lifetime, lifetimeReturn(investmentHistory(), '2026-02-15'));
});

test('zonder beleggingen of inleg ontbreken de inleggrafiek en de perioden', () => {
  const cash = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 5_000));
  assert.equal(overview(cash, '2026-01-31', 3).contributions, null);
});

test('de inzichten vergelijken inleg en rendement met de maand ervoor en geven de mijlpaalbalk', () => {
  const start = unwrap(addAsset(blank(), { id: 'fund', name: 'Fonds', kind: 'investment' }, '2025-12-31', 1_000_000));
  const january = unwrap(applyRound(start, '2026-01-31', [{ assetId: 'fund', cents: 1_100_000, contribution: 50_000 }]));
  const data = unwrap(applyRound(january, '2026-02-28', [{ assetId: 'fund', cents: 1_180_000, contribution: 20_000 }]));
  const insights = overview(data, '2026-03-05', 3).insights!;
  assert.deepEqual(insights.month.change, { contribution: -30_000, gain: 10_000 });
  assert.equal(insights.milestones?.next.pct, 18);
  assert.equal(insights.milestones?.bar, 18);
});

test('zonder inleg, rendement of mijlpalen ontbreken de inzichten, ook met een stand', () => {
  const cash = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 5_000));
  cash.preferences.milestoneStep = 0;
  const view = overview(cash, '2026-01-31', 3);
  assert.equal(view.hasStand, true);
  assert.equal(view.insights, null);
});

test('liquide en direct beschikbare posten hebben ook hun getoonde bedrag', () => {
  const data = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 5_000));
  const { current } = overview(data, '2026-01-31', 3);
  assert.deepEqual(current.liquidRows.map(row => row.shown), [5_000]);
  assert.deepEqual(current.directRows.map(row => row.shown), [5_000]);
});

test('inleg op een spaarrekening toont de inlegperioden ook zonder beleggingen', () => {
  const start = unwrap(addAsset(blank(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2025-12-31', 5_000));
  const data = unwrap(applyRound(start, '2026-01-31', [{ assetId: 'cash', cents: 6_000, contribution: 1_000 }]));
  assert.equal(overview(data, '2026-01-31', 3).contributions?.periods.length, 1);
});

test('de mijlpalen gebruiken de momentopnamen die het overzicht al heeft berekend', () => {
  const data = investmentHistory();
  const asked: string[] = [];
  const marks = milestones(data, '2026-01-31', date => {
    asked.push(date);
    return snapshot(data, date);
  });
  assert.deepEqual(marks, milestones(data, '2026-01-31'));
  assert.deepEqual(asked, ['2024-01-31', '2024-02-29', '2025-02-28', '2025-12-31', '2026-01-31']);
});
