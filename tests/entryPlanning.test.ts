import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planClosure, planUpdate } from '../src/entryPlanning.ts'
import { addAsset, applyRound, blank, type Ledger } from '../src/ledger.ts'

const firstDate = '2026-01-31'
const splitDate = '2026-02-28'
const lastDate = '2026-03-31'

function withPeriod(contribution: number): Ledger {
  const cash = addAsset(blank(), { id: 'cash', name: 'Spaarrekening', kind: 'savings' }, firstDate, 100_000)
  const fund = addAsset(cash, { id: 'fund', name: 'Fonds', kind: 'investment' }, firstDate, 200_000)
  return applyRound(fund, lastDate, [{ assetId: 'fund', cents: 300_000, contribution }])
}

test('Bijwerken toont geen resterende inleg buiten het bereik en weigert dezelfde splitsing bij opslaan', () => {
  const data = withPeriod(100_000_000_000_000)
  const plan = planUpdate(data, splitDate, {
    fund: { balance: '2500', contribution: { mode: 'amount', amount: '-0,01' } },
  })
  const field = plan.rows.find(row => row.asset.id === 'fund')?.contribution
  assert.equal(field?.kind, 'input')
  assert.equal(field.split?.remaining, undefined)
  assert.match(field.split?.error ?? '', /resterende inleg valt buiten/)
  assert.equal(plan.hasSplitError, true)
  assert.throws(() => plan.apply(), { message: field.split?.error })
  const withoutBalance = planUpdate(data, splitDate, {
    fund: { contribution: { mode: 'amount', amount: '-0,01' } },
  })
  assert.throws(() => withoutBalance.apply(), { message: field.split?.error })
  assert.deepEqual(data, withPeriod(100_000_000_000_000))
})

test('Bijwerken bewaart een hele inlegperiode bij onbekende inleg en splitst die bij expliciet nul', () => {
  const data = withPeriod(90_000)
  const unknown = planUpdate(data, splitDate, {
    fund: { balance: '2500', contribution: { mode: 'unknown', amount: '' } },
  }).apply()
  assert.deepEqual(unknown.contributions, data.contributions)

  const end = planUpdate(unknown, lastDate, {}).rows.find(row => row.asset.id === 'fund')
  assert.deepEqual(end?.contribution, { kind: 'aggregate', from: firstDate })

  const zero = planUpdate(unknown, splitDate, {
    fund: { contribution: { mode: 'zero', amount: '' } },
  })
  const field = zero.rows.find(row => row.asset.id === 'fund')?.contribution
  assert.equal(field?.kind, 'input')
  assert.equal(field.split?.remaining, 90_000)
  const split = zero.apply()
  assert.deepEqual(split.contributions.map(row => [row.from, row.to, row.cents]), [
    [firstDate, splitDate, 0],
    [splitDate, lastDate, 90_000],
  ])
  const correction = planUpdate(split, splitDate, { fund: { balance: '2600' } }).apply()
  assert.deepEqual(correction.contributions, split.contributions)
  assert.equal(correction.measurements.find(row => row.assetId === 'fund' && row.date === splitDate)?.cents, 260_000)
})

test('Post sluiten toont en bewaart dezelfde inleg voor een actieve tegenrekening', () => {
  const data = withPeriod(90_000)
  const later = addAsset(data, { id: 'later', name: 'Later geopend', kind: 'savings' }, lastDate, 100)
  const draft = {
    confirmed: true,
    recipientId: 'fund',
    recipient: { balance: '2500', contribution: { mode: 'amount' as const, amount: '600' } },
  }
  const plan = planClosure(later, 'cash', splitDate, draft)
  assert.deepEqual(plan.recipients.map(asset => asset.id), ['fund'])
  const field = plan.recipient?.contribution
  assert.equal(field?.kind, 'input')
  assert.equal(field.split?.remaining, 30_000)
  const closed = plan.apply()
  assert.equal(closed.assets.find(asset => asset.id === 'cash')?.closedOn, splitDate)
  assert.deepEqual(closed.measurements.filter(row => row.date === splitDate).map(row => [row.assetId, row.cents]), [
    ['cash', 0],
    ['fund', 250_000],
  ])
  assert.deepEqual(closed.contributions.map(row => row.cents), [60_000, 30_000])

  const rejected = planClosure(later, 'cash', splitDate, { ...draft, recipientId: 'later' })
  assert.throws(() => rejected.apply(), /actieve tegenrekening/)
  assert.equal(later.assets.find(asset => asset.id === 'cash')?.closedOn, undefined)

  const maximum = withPeriod(100_000_000_000_000)
  const invalidSplit = planClosure(maximum, 'cash', splitDate, {
    ...draft,
    recipient: { ...draft.recipient, contribution: { mode: 'amount', amount: '-0,01' } },
  })
  const invalidField = invalidSplit.recipient?.contribution
  assert.equal(invalidField?.kind, 'input')
  assert.equal(invalidField.split?.remaining, undefined)
  assert.match(invalidField.split?.error ?? '', /resterende inleg valt buiten/)
  assert.equal(invalidSplit.hasSplitError, true)
  assert.throws(() => invalidSplit.apply(), { message: invalidField.split?.error })
  const withoutBalance = planClosure(maximum, 'cash', splitDate, {
    ...draft,
    recipient: { contribution: { mode: 'amount', amount: '-0,01' } },
  })
  assert.throws(() => withoutBalance.apply(), { message: invalidField.split?.error })
  assert.equal(maximum.assets.find(asset => asset.id === 'cash')?.closedOn, undefined)
})
