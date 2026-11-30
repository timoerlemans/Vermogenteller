import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addAsset, applyRound, blank, closeAsset } from '../src/ledger.ts'
import { deriveOverview, monthStatement } from '../src/overviewData.ts'

function investmentHistory() {
  const start = addAsset(blank(), { id: 'fund', name: 'Fonds', kind: 'investment' }, '2024-01-31', 10_000)
  const olderReturn = applyRound(start, '2024-02-29', [{ assetId: 'fund', cents: 12_000, contribution: 1_000 }])
  const laterStand = applyRound(olderReturn, '2025-02-28', [{ assetId: 'fund', cents: 13_000 }])
  const decemberStand = applyRound(laterStand, '2025-12-31', [{ assetId: 'fund', cents: 14_000 }])
  return applyRound(decemberStand, '2026-01-31', [{ assetId: 'fund', cents: 15_000, contribution: 0 }])
}

test('Alles toont oudere inleg en rendement en laat ontbrekende kalendermaanden open', () => {
  const view = deriveOverview(investmentHistory(), '2026-02-15', 'all', '')
  assert.deepEqual(view.chart.map(row => row.date), ['2024-01-31', '2024-02-29', '2025-02-28', '2025-12-31', '2026-01-31'])
  assert.equal(view.monthly.length, 26)
  assert.deepEqual(view.monthly[1], { month: '2024-02', contribution: 1_000, gain: 1_000 })
  assert.deepEqual(view.monthly[2], { month: '2024-03', contribution: null, gain: null })
  assert.deepEqual(view.monthly.at(-2), { month: '2026-01', contribution: 0, gain: 1_000 })
  assert.deepEqual(view.monthly.at(-1), { month: '2026-02', contribution: null, gain: null })
})

test('grafiekperiodes gelden voor vermogen, posten en kalendermaanden', () => {
  const older = applyRound(investmentHistory(), '2025-07-31', [{ assetId: 'fund', cents: 13_200 }])
  const data = applyRound(older, '2025-10-31', [{ assetId: 'fund', cents: 13_500 }])
  const dates = ['2025-07-31', '2025-10-31', '2025-12-31', '2026-01-31']
  for (const [range, month, size] of [[3, '2025-12', 3], [6, '2025-09', 6], [12, '2025-03', 12]] as const) {
    const view = deriveOverview(data, '2026-02-15', range, 'onbekend')
    assert.deepEqual(view.chart.map(row => row.date), dates.filter(date => date.slice(0, 7) >= month))
    assert.deepEqual(view.assetChart.map(row => row.date), dates.filter(date => date.slice(0, 7) >= month))
    assert.equal(view.selectedAsset?.id, 'fund')
    assert.equal(view.monthly[0].month, month)
    assert.equal(view.monthly.length, size)
  }
})

test('de maandgrafiek blijft leeg als bekend rendement buiten de gekozen periode valt', () => {
  const view = deriveOverview(investmentHistory(), '2025-12-31', 3, 'fund')
  assert.deepEqual(view.monthly, [])
  assert.equal(view.periodRows[0].to, '2025-12-31')
  assert.equal(view.periodRows.find(row => row.to === '2024-02-29')?.gain, 1_000)
})

test('het overzicht vergelijkt peildata en berekent de voortgang van ieder spaardoel', () => {
  const start = addAsset(investmentHistory(), { id: 'cash', name: 'Sparen', kind: 'savings' }, '2025-12-31', 5_000)
  const mixed = addAsset(start, { id: 'debt', name: 'Lening', kind: 'debt' }, '2025-12-31', 2_000)
  const data = closeAsset(mixed, 'debt', '2026-01-15')
  data.preferences.goals = [
    { id: 'buffer', name: 'Buffer', cents: 10_000, assetIds: ['cash'] },
    { id: 'invest', name: 'Beleggen', cents: 10_000, assetIds: ['fund', 'debt'] },
  ]
  const view = deriveOverview(data, '2026-01-31', 3, 'debt')
  assert.equal(view.delta, 3_000)
  assert.equal(view.current.total, 20_000)
  assert.deepEqual(view.chart.map(row => row.debt), [2_000, 0, 0])
  assert.deepEqual(view.debtChange, { from: '2025-12-31', cents: -2_000 })
  assert.deepEqual(view.assetChart.map(row => row.balance), [2_000, 0])
  assert.deepEqual(view.goals.map(goal => [goal.value, goal.pct, goal.remaining]), [[5_000, 50, 5_000], [15_000, 150, 0]])
  assert.equal(deriveOverview(data, '2026-02-15', 3, '').delta, null)
  assert.equal(deriveOverview(data, '2023-12-31', 'all', '').hasStand, false)
})

test('een schuldenvrij doel toont het openstaande bedrag op de gekozen peildatum', () => {
  const start = addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-01', 5_000)
  const both = addAsset(start, { id: 'mortgage', name: 'Hypotheek', kind: 'mortgage' }, '2026-02-01', 10_000)
  const paidOff = closeAsset(both, 'loan', '2026-03-01')
  const data = applyRound(paidOff, '2026-04-01', [{ assetId: 'mortgage', cents: 0 }])
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan', 'mortgage'] }]
  for (const [date, amount, pct] of [['2026-01-15', null, null], ['2026-02-15', 15_000, 0],
    ['2026-03-15', 10_000, 33], ['2026-04-01', 0, 100]] as const) {
    const goal = deriveOverview(data, date, 3, '').goals[0]
    assert.equal(goal.value, amount)
    assert.equal(goal.remaining, amount)
    assert.equal(goal.pct, pct)
  }
})

test('schuldvoortgang gebruikt de gezamenlijke historische piek tot de peildatum, ook buiten de grafiekperiode', () => {
  const start = addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2025-01-01', 10_000)
  const both = addAsset(start, { id: 'mortgage', name: 'Hypotheek', kind: 'mortgage' }, '2025-01-01', 5_000)
  const peak = applyRound(both, '2025-02-01', [{ assetId: 'loan', cents: 1_000 }, { assetId: 'mortgage', cents: 19_000 }])
  const repaid = applyRound(peak, '2026-01-01', [{ assetId: 'loan', cents: 0 }, { assetId: 'mortgage', cents: 5_000 }])
  const data = applyRound(repaid, '2026-02-01', [{ assetId: 'mortgage', cents: 30_000 }])
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan', 'mortgage'] }]
  assert.equal(deriveOverview(data, '2026-01-15', 3, '').goals[0].pct, 75)
  assert.equal(deriveOverview(data, '2026-02-15', 3, '').goals[0].pct, 0)
})

test('de voortgang van een schuldenvrij doel bereikt pas 100 procent bij een nulstand', () => {
  const start = addAsset(blank(), { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-01', 0)
  const borrowed = applyRound(start, '2026-02-01', [{ assetId: 'loan', cents: 10_000 }])
  const data = applyRound(borrowed, '2026-03-01', [{ assetId: 'loan', cents: 1 }])
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan'] }]
  assert.equal(deriveOverview(data, '2026-01-01', 3, '').goals[0].pct, 100)
  assert.equal(deriveOverview(data, '2026-03-01', 3, '').goals[0].pct, 99)
})

function statementLedger() {
  let data = blank()
  data = addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 100_000)
  data = addAsset(data, { id: 'fund', name: 'Fonds', kind: 'investment' }, '2026-01-31', 200_000)
  data = addAsset(data, { id: 'old', name: 'Oude rekening', kind: 'savings' }, '2026-01-31', 30_000)
  data = addAsset(data, { id: 'loan', name: 'Lening', kind: 'debt' }, '2026-01-31', 50_000)
  data = applyRound(data, '2026-02-28', [
    { assetId: 'cash', cents: 110_000 },
    { assetId: 'fund', cents: 215_000, contribution: 10_000 },
    { assetId: 'loan', cents: 45_500, contribution: 5_000 },
  ])
  return closeAsset(data, 'old', '2026-02-14', { assetId: 'cash', cents: 130_000 })
}

test('het maandoverzicht toont saldo, verschil, inleg en rendement per post', () => {
  const statement = monthStatement(statementLedger(), '2026-02-28')
  assert.equal(statement.month, '2026-02')
  assert.deepEqual(statement.rows.map(row => [row.name, row.balance, row.change, row.contribution, row.gain, row.closed]), [
    ['Sparen', 110_000, 10_000, null, null, false],
    ['Fonds', 215_000, 15_000, 10_000, 5_000, false],
    ['Oude rekening', 0, -30_000, null, null, true],
    ['Lening', 45_500, 4_500, 5_000, -500, false],
  ])
  assert.deepEqual(statement.totals, {
    assets: 325_000, debts: 45_500, total: 279_500, change: -500, repaid: 4_500, contribution: 15_000, gain: 4_500,
  })
})

test('het maandoverzicht laat schuldrente buiten de totalen als de voorkeur uit staat', () => {
  const data = statementLedger()
  const statement = monthStatement({ ...data, preferences: { ...data.preferences, includeDebtReturn: false } }, '2026-02-28')
  assert.equal(statement.totals.contribution, 10_000)
  assert.equal(statement.totals.gain, 5_000)
})

test('zonder vorige stand of inleg blijven verschil en totalen leeg', () => {
  const statement = monthStatement(statementLedger(), '2026-01-31')
  assert.deepEqual(statement.rows.map(row => row.change), [null, null, null, null])
  assert.deepEqual([statement.totals.change, statement.totals.contribution, statement.totals.gain, statement.totals.repaid], [null, null, null, null])
})
