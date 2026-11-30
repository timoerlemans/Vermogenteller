import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blank, addAsset, applyRound, changeCategory, snapshot, returns, closeAsset, monthlyReturns, previousMonth, parseCents, validate, history, moveMeasurement } from '../src/ledger.ts'
import { encrypt, decrypt, changes, csv } from '../src/backup.ts'

function fixture() {
  let data = blank()
  data = addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 1_000_000)
  data = addAsset(data, { id: 'fund', name: 'Beleggen', kind: 'investment' }, '2026-01-31', 500_000)
  return addAsset(data, { id: 'debt', name: 'Hypotheek', kind: 'debt' }, '2026-01-31', 300_000)
}

test('een gewijzigde peildatum verplaatst alleen de gekozen stand en de gekoppelde inleg', () => {
  const data = applyRound(applyRound(fixture(), '2026-02-28', [
    { assetId: 'cash', cents: 950_000 }, { assetId: 'fund', cents: 560_000, contribution: 50_000 },
  ]), '2026-03-31', [{ assetId: 'fund', cents: 580_000, contribution: 10_000 }])
  const moved = validate(moveMeasurement(data, 'fund', '2026-02-28', '2026-03-01'))
  assert.deepEqual(history(moved, 'fund').map(row => [row.date, row.cents]), [
    ['2026-01-31', 500_000], ['2026-03-01', 560_000], ['2026-03-31', 580_000],
  ])
  assert.equal(snapshot(moved, '2026-02-28').rows.find(row => row.id === 'cash')?.cents, 950_000)
  assert.deepEqual(returns(moved).map(row => [row.from, row.to, row.contribution, row.gain]), [
    ['2026-01-31', '2026-03-01', 50_000, 10_000],
    ['2026-03-01', '2026-03-31', 10_000, 10_000],
  ])
})

test('een stand kan een andere stand of sluitingsstand op de gekozen datum niet overschrijven', () => {
  const data = closeAsset(applyRound(fixture(), '2026-02-28', [{ assetId: 'cash', cents: 950_000 }]), 'cash', '2026-03-31')
  assert.throws(() => moveMeasurement(data, 'cash', '2026-01-31', '2026-02-28'), /al een stand/)
  assert.throws(() => moveMeasurement(data, 'cash', '2026-02-28', '2026-03-31'), /gesloten/)
  assert.throws(() => moveMeasurement(data, 'cash', '2026-03-31', '2026-03-30'), /sluitingsstand/i)
})

test('een gewijzigde peildatum mag inlegperiodes niet laten overlappen', () => {
  const data = applyRound(applyRound(applyRound(fixture(), '2026-02-28', [
    { assetId: 'fund', cents: 560_000, contribution: 50_000 },
  ]), '2026-03-31', [{ assetId: 'fund', cents: 580_000 }]), '2026-04-30', [
    { assetId: 'fund', cents: 600_000, contribution: 10_000 },
  ])
  assert.throws(() => moveMeasurement(data, 'fund', '2026-02-28', '2026-04-01'), /netto-inleg/)
})

test('een bestaand enkel spaardoel wordt bij het inlezen behouden', () => {
  const data = fixture()
  const goal = { name: 'Buffer', cents: 800_000, assetIds: ['cash'] }
  const legacy = { ...data, preferences: { rhythm: 'month', chart: 'line', goal } }
  const restored = validate(legacy)
  assert.deepEqual(restored.preferences.goals, [{ id: 'legacy-goal', ...goal }])
  assert.deepEqual(validate({ ...legacy, preferences: { ...legacy.preferences, goal: null } }).preferences.goals, [])
})

test('een versleutelde back-up behoudt alle spaardoelen en hun eigen posten', async () => {
  const data = fixture()
  const goals = [
    { id: 'buffer', name: 'Buffer', cents: 800_000, assetIds: ['cash'] },
    { id: 'later', name: 'Eerder stoppen', cents: 2_500_000, assetIds: ['cash', 'fund'] },
  ]
  const withGoals = { ...data, preferences: { ...data.preferences, goals } }
  const password = 'een eigen back-upwachtwoord'
  assert.deepEqual((await decrypt(await encrypt(withGoals, password), password)).preferences, withGoals.preferences)
})

test('een doel van nul euro kan worden hersteld als alleen schulden en hypotheken meetellen', async () => {
  const data = addAsset(fixture(), { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, '2026-01-31', 500_000)
  const goal = { id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['debt', 'mortgage'] }
  data.preferences.goals = [goal]
  const password = 'een eigen back-upwachtwoord'
  assert.deepEqual((await decrypt(await encrypt(data, password), password)).preferences.goals, [goal])
  for (const assetIds of [[], ['cash'], ['cash', 'debt'], ['debt', 'onbekend']]) {
    assert.throws(() => validate({ ...data, preferences: { ...data.preferences, goals: [{ ...goal, assetIds }] } }), /ongeldig/)
  }
  assert.throws(() => validate({ ...data, preferences: { ...data.preferences, goals: [{ ...goal, cents: -1 }] } }), /ongeldig/)
})

test('een meetellende schuld kan niet worden omgezet naar een bezitting zolang het nuldoel bestaat', () => {
  const data = fixture()
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['debt'] }]
  assert.throws(() => changeCategory(data, 'debt', 'property'), /spaardoel/)
  assert.equal(changeCategory(data, 'debt', 'mortgage').assets.find(row => row.id === 'debt')?.kind, 'mortgage')
})

test('spaardoelen met dubbele sleutels of ongeldige posten worden geweigerd', () => {
  const data = fixture()
  const goal = { id: 'buffer', name: 'Buffer', cents: 800_000, assetIds: ['cash'] }
  for (const goals of [[goal, { ...goal }], [{ ...goal, assetIds: ['onbekend'] }]]) {
    assert.throws(() => validate({ ...data, preferences: { rhythm: 'month', chart: 'line', goals } }), /ongeldig/)
  }
})

test('overboeken, rendement, aflossen, eigen doel en overgenomen peildata', () => {
  const start = fixture()
  assert.equal(snapshot(start, '2026-01-31').total, 1_200_000)
  const transfer = applyRound(start, '2026-02-28', [
    { assetId: 'cash', cents: 950_000 }, { assetId: 'fund', cents: 560_000, contribution: 50_000 },
  ])
  assert.equal(snapshot(transfer, '2026-02-28').total, 1_210_000)
  assert.equal(returns(transfer)[0].gain, 10_000)
  assert.equal(monthlyReturns(transfer, '2026-02-28')[0].gain, 10_000)
  const repayment = applyRound(transfer, '2026-03-31', [
    { assetId: 'cash', cents: 900_000 }, { assetId: 'debt', cents: 250_000 },
  ])
  assert.equal(snapshot(repayment, '2026-03-31').total, 1_210_000)
  assert.equal(snapshot(repayment, '2026-03-31').rows.find(row => row.id === 'fund')?.date, '2026-02-28')
  assert.equal(snapshot(repayment, '2026-03-31', ['cash', 'fund']).total, 1_460_000)
  assert.equal(previousMonth('2026-03-31'), '2026-02-28')
  assert.equal(previousMonth('2026-02-28'), '2026-01-31')
})

test('een hypotheek telt mee als schuld naast de woning en andere schulden', () => {
  const date = '2026-01-31'
  const withHome = addAsset(blank(), { id: 'home', name: 'Woning', kind: 'property' }, date, 35_000_000)
  const withMortgage = addAsset(withHome, { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, date, 25_000_000)
  const data = addAsset(withMortgage, { id: 'loan', name: 'Lening', kind: 'debt' }, date, 200_000)

  const { assets, debts, total } = snapshot(data, date)
  assert.deepEqual({ assets, debts, total }, { assets: 35_000_000, debts: 25_200_000, total: 9_800_000 })
  assert.equal(snapshot(data, date, ['home', 'mortgage']).total, 10_000_000)
})

test('een hypotheekstand kan nul zijn en moet zonder minteken worden ingevoerd', () => {
  const date = '2026-01-31'
  const data = addAsset(blank(), { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, date, 25_000_000)
  const repaid = applyRound(data, date, [{ assetId: 'mortgage', cents: 0 }])

  assert.equal(snapshot(repaid, date).debts, 0)
  assert.throws(() => applyRound(data, date, [{ assetId: 'mortgage', cents: -1 }]), /openstaande bedrag/)
})

test('de categorie hypotheek blijft behouden bij herstel van een back-up', async () => {
  const data = addAsset(blank(), { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, '2026-01-31', 25_000_000)
  const password = 'een eigen back-upwachtwoord'
  const restored = await decrypt(await encrypt(data, password), password)

  assert.deepEqual(restored, data)
  assert.match(csv(restored), /"Woninglening";"Hypotheek"/)
  assert.throws(() => validate({ ...data, measurements: [{ ...data.measurements[0], cents: -1 }] }), /ongeldig/)
})

test('een categoriewijziging behoudt metingen en past de berekening op eerdere peildata aan', () => {
  const firstDate = '2026-01-31'
  const lastDate = '2026-02-28'
  const entry = addAsset(blank(), { id: 'loan', name: 'Woninglening', kind: 'property' }, firstDate, 25_000_000)
  const data = applyRound(entry, lastDate, [{ assetId: 'loan', cents: 24_900_000 }])
  data.preferences.goals = [{ id: 'goal', name: 'Doel', cents: 40_000_000, assetIds: ['loan'] }]

  const next = changeCategory(data, 'loan', 'mortgage')

  assert.deepEqual(next.assets, [{ id: 'loan', name: 'Woninglening', kind: 'mortgage' }])
  assert.deepEqual(next.measurements, data.measurements)
  assert.deepEqual(next.preferences, data.preferences)
  assert.equal(snapshot(next, firstDate).total, -25_000_000)
  assert.equal(snapshot(next, lastDate).debts, 24_900_000)
  assert.equal(data.assets[0].kind, 'property')
})

test('een post met een negatieve historische stand kan geen hypotheek of schuld worden', () => {
  const entry = addAsset(blank(), { id: 'cash', name: 'Rekening', kind: 'savings' }, '2026-01-31', -500)
  const data = applyRound(entry, '2026-02-28', [{ assetId: 'cash', cents: 1000 }])

  assert.throws(() => changeCategory(data, 'cash', 'mortgage'), /negatieve/)
  assert.throws(() => changeCategory(data, 'cash', 'debt'), /negatieve/)
})

test('vastgelegde inleg blijft bewaard na een categoriewijziging en herstel', async () => {
  const original = applyRound(fixture(), '2026-02-28', [{ assetId: 'fund', cents: 560_000, contribution: 50_000 }])
  const changed = changeCategory(original, 'fund', 'savings')
  const password = 'een eigen back-upwachtwoord'
  const restored = await decrypt(await encrypt(changed, password), password)

  assert.deepEqual(restored.contributions, original.contributions)
  assert.deepEqual(returns(restored), [])
  assert.equal(returns(changeCategory(restored, 'fund', 'investment'))[0].gain, 10_000)
})

test('bedragen met komma accepteren alleen geldige duizendtalgroepen', () => {
  assert.equal(parseCents('1.250,50'), 125_050)
  assert.equal(parseCents('-50,10'), -5010)
  assert.throws(() => parseCents('1.2,34'))
})

test('een onvolledige maand levert geen totaal voor alle beleggingen op', () => {
  const data = addAsset(fixture(), { id: 'second', name: 'Tweede fonds', kind: 'investment' }, '2026-01-31', 300_000)
  const partial = applyRound(data, '2026-02-28', [{ assetId: 'fund', cents: 520_000, contribution: 10_000 }])
  assert.deepEqual(monthlyReturns(partial, '2026-02-28'), [])
  const full = applyRound(partial, '2026-02-28', [{ assetId: 'second', cents: 305_000, contribution: 0 }])
  assert.equal(monthlyReturns(full, '2026-02-28')[0].gain, 15_000)
})

test('splitsing van inleg en herberekening na een correctie', () => {
  const data = applyRound(fixture(), '2026-04-30', [{ assetId: 'fund', cents: 610_000, contribution: 90_000 }])
  assert.deepEqual(monthlyReturns(data, '2026-04-30'), [])
  const unsplit = applyRound(data, '2026-03-31', [{ assetId: 'fund', cents: 570_000, contribution: null }])
  assert.deepEqual(returns(unsplit).map(row => row.gain), [20_000])
  const split = applyRound(unsplit, '2026-03-31', [{ assetId: 'fund', cents: 570_000, contribution: 60_000 }])
  assert.deepEqual(returns(split).map(row => row.gain), [10_000, 10_000])
  const corrected = applyRound(split, '2026-03-31', [{ assetId: 'fund', cents: 575_000 }])
  assert.deepEqual(returns(corrected).map(row => row.gain), [15_000, 5_000])
  assert.equal(corrected.measurements.filter(row => row.assetId === 'fund' && row.date === '2026-03-31').length, 1)
})

test('onbekende inleg blijft open, nul inleg levert rendement op', () => {
  const unknown = applyRound(fixture(), '2026-02-28', [{ assetId: 'fund', cents: 510_000, contribution: null }])
  assert.equal(returns(unknown)[0].gain, null)
  const zero = applyRound(unknown, '2026-02-28', [{ assetId: 'fund', cents: 510_000, contribution: 0 }])
  assert.equal(returns(zero)[0].gain, 10_000)
  const incomplete = applyRound(zero, '2026-03-31', [{ assetId: 'fund', cents: 530_000 }])
  assert.equal(returns(incomplete)[1].gain, null)
})

test('sluiten met tegenboeking is atomair en bewaart historie', () => {
  const data = fixture()
  const closed = closeAsset(data, 'cash', '2026-02-28', { assetId: 'fund', cents: 1_500_000, contribution: 1_000_000 })
  assert.equal(snapshot(closed, '2026-01-31').rows.length, 3)
  assert.equal(snapshot(closed, '2026-02-28').rows.length, 2)
  assert.equal(snapshot(closed, '2026-02-28').total, 1_200_000)
  assert.throws(() => closeAsset(data, 'cash', '2026-02-28', { assetId: 'debt', cents: -1 }))
  assert.equal(data.assets.find(row => row.id === 'cash')?.closedOn, undefined)
  assert.throws(() => applyRound(closed, '2026-02-28', [{ assetId: 'cash', cents: 2 }]))
})

test('versleuteld herstel, ongeldig bestand en wijzigingen bij oudere back-up', async () => {
  const original = fixture()
  const newer = applyRound(original, '2026-02-28', [{ assetId: 'cash', cents: 950_000 }])
  const password = 'een eigen back-upwachtwoord'
  const file = await encrypt(original, password)
  assert.notEqual(file, await encrypt(original, password))
  assert.deepEqual(await decrypt(file, password), original)
  await assert.rejects(decrypt(file, 'fout'))
  await assert.rejects(decrypt(file.slice(0, -12), password))
  assert.throws(() => validate({ ...original, measurements: [...original.measurements, original.measurements[0]] }))
  assert.throws(() => validate({ ...original, measurements: [{ assetId: 'missing', date: '2026-01-31', cents: 100 }] }))
  assert.match(changes(newer, original).join(', '), /Sparen.*28 februari 2026.*verdwijnt/)
  assert.match(csv(original), /10000,00/)
})

test('verkoop verschuift alleen de direct beschikbare middelen', () => {
  const date = '2026-01-31'
  let data = blank()
  for (const [kind, cents] of [['property', 40_000_000], ['mortgage', 25_000_000], ['investment', 3_000_000], ['savings', 2_000_000]] as const) {
    data = addAsset(data, { id: kind, name: kind, kind }, date, cents)
  }
  function amounts(day: string) {
    const { total, liquid, direct } = snapshot(data, day)
    return [total, liquid, direct]
  }
  data = validate(data)
  assert.deepEqual(amounts(date), [20_000_000, 5_000_000, 2_000_000])
  data = applyRound(data, '2026-02-28', [{ assetId: 'investment', cents: 2_000_000 }, { assetId: 'savings', cents: 3_000_000 }])
  assert.deepEqual(amounts('2026-02-28'), [20_000_000, 5_000_000, 3_000_000])
  data = applyRound(data, '2026-03-31', [{ assetId: 'mortgage', cents: 24_500_000 }, { assetId: 'savings', cents: 2_500_000 }])
  assert.deepEqual(amounts('2026-03-31'), [20_000_000, 4_500_000, 2_500_000])
  assert.deepEqual(amounts(date), [20_000_000, 5_000_000, 2_000_000])
  data = validate(changeCategory(data, 'savings', 'savings', 'locked'))
  assert.deepEqual(amounts(date), [20_000_000, 3_000_000, 0])
})
