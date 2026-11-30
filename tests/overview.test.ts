import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addAsset, applyRound, blank, closeAsset } from '../src/ledger.ts'
import { deriveOverview } from '../src/overviewData.ts'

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
