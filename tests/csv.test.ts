import test from 'node:test'
import assert from 'node:assert/strict'
import { csv, encrypt, parseCsv } from '../src/backup.ts'
import { addAsset, applyRound, blank, closeAsset, editAsset, setNote, type Ledger } from '../src/ledger.ts'

function sample(): Ledger {
  let data = addAsset(blank(), { id: 'save', name: 'Spaarrekening', kind: 'savings', availability: 'locked' }, '2026-01-31', 500_000)
  data = addAsset(data, { id: 'loan', name: '=Studieschuld', kind: 'debt' }, '2026-01-31', 1_000_000)
  data = addAsset(data, { id: 'fund', name: 'Fonds; "groei"', kind: 'investment' }, '2026-01-31', 200_000)
  data = editAsset(data, 'fund', { name: 'Fonds; "groei"', color: '#336699' })
  data = applyRound(data, '2026-02-28', [
    { assetId: 'save', cents: 560_000, contribution: 50_000 },
    { assetId: 'loan', cents: 990_000, contribution: 12_000 },
    { assetId: 'fund', cents: 210_050, contribution: -1_250 },
  ])
  data = closeAsset(data, 'fund', '2026-03-31', { assetId: 'save', cents: 770_050 }, null)
  data = setNote(data, '2026-02-28', 'Bonus gespaard')
  data.preferences.goals = [{ id: 'buffer', name: 'Buffer', cents: 1_000_000, assetIds: ['save', 'fund'] }]
  return data
}

function sorted(data: Ledger) {
  const key = (row: { assetId: string; date?: string; from?: string }) => row.assetId + (row.date ?? row.from)
  return { ...data, measurements: [...data.measurements].sort((a, b) => key(a).localeCompare(key(b))),
    contributions: [...data.contributions].sort((a, b) => key(a).localeCompare(key(b))) }
}

test('een CSV-export wordt zonder verlies teruggelezen', () => {
  const data = sample()
  const restored = parseCsv(csv(data), data)

  assert.deepEqual(sorted(restored), sorted(data))
})

test('een gedownload CSV-bestand wordt zonder verlies teruggelezen', async () => {
  const data = sample()
  const file = new File([csv(data)], 'vermogenteller.csv', { type: 'text/csv;charset=utf-8' })

  assert.deepEqual(sorted(parseCsv(await file.text(), data)), sorted(data))
})

test('CSV-import verwijst bij een versleutelde back-up naar Back-up herstellen', async () => {
  const backup = await encrypt(sample(), 'testwachtwoord')

  assert.throws(() => parseCsv(backup, blank()), /versleutelde back-up.*Back-up herstellen/)
})

test('de CSV-import neemt voorkeuren en notities over uit de huidige administratie', () => {
  const data = sample()
  const current = { ...blank(), preferences: { ...blank().preferences, rhythm: 'week' as const, milestoneStep: 0 } }
  const restored = parseCsv(csv(data), current)

  assert.equal(restored.preferences.rhythm, 'week')
  assert.equal(restored.preferences.milestoneStep, 0)
  assert.deepEqual(restored.preferences.goals, [])
  assert.deepEqual(restored.notes, [])
  assert.deepEqual(restored.assets, data.assets)
})

test('doelen met verdwenen posten vervallen of worden ingekort bij een CSV-import', () => {
  const data = sample()
  const current = { ...data, preferences: { ...data.preferences, goals: [
    { id: 'buffer', name: 'Buffer', cents: 1_000_000, assetIds: ['save', 'old'] },
    { id: 'gone', name: 'Weg', cents: 0, assetIds: ['old'] },
  ] } }
  const restored = parseCsv(csv(data), current)

  assert.deepEqual(restored.preferences.goals, [{ id: 'buffer', name: 'Buffer', cents: 1_000_000, assetIds: ['save'] }])
})

test('een oude CSV-export met zes kolommen wordt ingelezen', () => {
  const text = '﻿' + [
    '"Post";"Type";"Peildatum";"Saldo";"Inleg vanaf";"Netto-inleg"',
    '"Sparen";"Spaargeld";"2026-01-31";"1.000,00";"";""',
    '"\'=Lening";"Schuld";"2026-01-31";"500,00";"";""',
    '"Sparen";"Spaargeld";"2026-02-28";"1.250,50";"2026-01-31";"200,00"',
  ].join('\r\n')
  const restored = parseCsv(text, blank())

  assert.deepEqual(restored.assets.map(({ name, kind }) => ({ name, kind })),
    [{ name: 'Sparen', kind: 'savings' }, { name: '=Lening', kind: 'debt' }])
  assert.equal(restored.assets[0].availability, undefined)
  assert.deepEqual(restored.measurements.filter(row => row.assetId === restored.assets[0].id).map(row => row.cents), [100_000, 125_050])
  assert.deepEqual(restored.contributions.map(({ from, to, cents }) => ({ from, to, cents })),
    [{ from: '2026-01-31', to: '2026-02-28', cents: 20_000 }])
})

test('een naam die met een formuleteken begint, blijft na export en import gelijk', () => {
  const data = sample()
  assert.match(csv(data), /"'=Studieschuld"/)
  assert.equal(parseCsv(csv(data), data).assets.find(asset => asset.id === 'loan')!.name, '=Studieschuld')
})

test('een kapotte CSV geeft een Nederlandse foutmelding met het regelnummer', () => {
  const header = '"Post";"Type";"Peildatum";"Saldo";"Inleg vanaf";"Netto-inleg"'
  assert.throws(() => parseCsv('', blank()), /geen vermogenteller-export/)
  assert.throws(() => parseCsv('"Naam";"Bedrag"\r\n"a";"1"', blank()), /geen vermogenteller-export/)
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Spaargeld";"2026-01-31";"veel";"";""', blank()), /Regel 2.*bedrag/)
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Auto";"2026-01-31";"1,00";"";""', blank()), /Regel 2.*soort/)
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Spaargeld";"31-01-2026";"1,00";"";""', blank()), /Regel 2.*datum/)
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Spaargeld";"2026-01-31"', blank()), /Regel 2.*kolommen/)
  assert.throws(() => parseCsv(header + '\r\n"Sparen;"Spaargeld"', blank()), /aanhalingsteken/)
})
