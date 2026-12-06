import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrap } from '../src/domain/result.ts';
import { csv } from '../src/backup/csv.ts';
import { encrypt } from '../src/backup/crypto.ts';
import { parseCsv } from '../src/backup/csv.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset } from '../src/ledger/operations.ts';
import { sample, sorted } from './fixtures.ts';


test('een CSV-export wordt zonder verlies teruggelezen', () => {
  const data = sample();
  const restored = parseCsv(csv(data), data);

  assert.deepEqual(sorted(restored), sorted(data));
});

test('een gedownload CSV-bestand wordt zonder verlies teruggelezen', async () => {
  const data = sample();
  const file = new File([csv(data)], 'vermogenteller.csv', { type: 'text/csv;charset=utf-8' });

  assert.deepEqual(sorted(parseCsv(await file.text(), data)), sorted(data));
});

test('CSV-import verwijst bij een versleutelde back-up naar Back-up herstellen', async () => {
  const backup = await encrypt(sample(), 'testwachtwoord');

  assert.throws(() => parseCsv(backup, blank()), /versleutelde back-up.*Back-up herstellen/);
});

test('de CSV-import neemt voorkeuren en notities over uit de huidige administratie', () => {
  const data = sample();
  const current = { ...blank(), preferences: { ...blank().preferences, rhythm: 'week' as const, milestoneStep: 0 } };
  const restored = parseCsv(csv(data), current);

  assert.equal(restored.preferences.rhythm, 'week');
  assert.equal(restored.preferences.milestoneStep, 0);
  assert.deepEqual(restored.preferences.goals, []);
  assert.deepEqual(restored.notes, []);
  assert.deepEqual(restored.assets, data.assets.map(({ loan: _loan, ...asset }) => asset));
});

test('de CSV-import neemt leninggegevens over uit de huidige administratie', () => {
  const data = sample();
  assert.deepEqual(parseCsv(csv(data), data).assets.find(row => row.id === 'loan')?.loan, data.assets.find(row => row.id === 'loan')?.loan);
  assert.equal(parseCsv(csv(data), blank()).assets.find(row => row.id === 'loan')?.loan, undefined);
});

test('doelen met verdwenen posten vervallen of worden ingekort bij een CSV-import', () => {
  const data = sample();
  const current = { ...data, preferences: { ...data.preferences, goals: [
    { id: 'buffer', name: 'Buffer', cents: 1_000_000, assetIds: ['save', 'old'] },
    { id: 'gone', name: 'Weg', cents: 0, assetIds: ['old'] },
  ] } };
  const restored = parseCsv(csv(data), current);

  assert.deepEqual(restored.preferences.goals, [{ id: 'buffer', name: 'Buffer', cents: 1_000_000, assetIds: ['save'] }]);
});

test('een oude CSV-export met zes kolommen wordt ingelezen', () => {
  const text = '﻿' + [
    '"Post";"Type";"Peildatum";"Saldo";"Inleg vanaf";"Netto-inleg"',
    '"Sparen";"Spaargeld";"2026-01-31";"1.000,00";"";""',
    '"\'=Lening";"Schuld";"2026-01-31";"500,00";"";""',
    '"Sparen";"Spaargeld";"2026-02-28";"1.250,50";"2026-01-31";"200,00"',
  ].join('\r\n');
  const restored = parseCsv(text, blank());

  assert.deepEqual(restored.assets.map(({ name, kind }) => ({ name, kind })),
    [{ name: 'Sparen', kind: 'savings' }, { name: '=Lening', kind: 'debt' }]);
  assert.equal(restored.assets[0].availability, undefined);
  assert.deepEqual(restored.measurements.filter(row => row.assetId === restored.assets[0].id).map(row => row.cents), [100_000, 125_050]);
  assert.deepEqual(restored.contributions.map(({ from, to, cents }) => ({ from, to, cents })),
    [{ from: '2026-01-31', to: '2026-02-28', cents: 20_000 }]);
});

test('een naam die met een formuleteken begint, blijft na export en import gelijk', () => {
  const data = sample();
  assert.match(csv(data), /"'=Studieschuld"/);
  assert.equal(parseCsv(csv(data), data).assets.find(asset => asset.id === 'loan')!.name, '=Studieschuld');
});

test('een id die met een formuleteken begint, wordt in de CSV geëscaped en blijft na import gelijk', () => {
  const data = unwrap(addAsset(blank(), { id: '=loan', name: 'Lening', kind: 'debt' }, '2026-01-31', 100_000));
  const text = csv(data);
  assert.match(text, /"'=loan"/);
  const restored = parseCsv(text, data);
  assert.deepEqual(restored.assets.map(asset => asset.id), ['=loan']);
  assert.deepEqual(restored.measurements.map(row => row.assetId), ['=loan']);
});

test('een naam die al met een apostrof en formuleteken begint, blijft na export en import gelijk', () => {
  const data = unwrap(addAsset(blank(), { id: 'cash', name: "'=Sparen", kind: 'savings' }, '2026-01-31', 100_000));
  assert.equal(parseCsv(csv(data), data).assets[0].name, "'=Sparen");
});

test('een id die al met een apostrof en formuleteken begint, blijft na export en import gelijk', () => {
  const data = unwrap(addAsset(blank(), { id: "'=loan", name: 'Lening', kind: 'debt' }, '2026-01-31', 100_000));
  assert.deepEqual(parseCsv(csv(data), data).assets.map(asset => asset.id), ["'=loan"]);
});

test('een kapotte CSV geeft een Nederlandse foutmelding met het regelnummer', () => {
  const header = '"Post";"Type";"Peildatum";"Saldo";"Inleg vanaf";"Netto-inleg"';
  assert.throws(() => parseCsv('', blank()), /geen vermogenteller-export/);
  assert.throws(() => parseCsv('"Naam";"Bedrag"\r\n"a";"1"', blank()), /geen vermogenteller-export/);
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Spaargeld";"2026-01-31";"veel";"";""', blank()), /Regel 2.*bedrag/);
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Auto";"2026-01-31";"1,00";"";""', blank()), /Regel 2.*soort/);
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Spaargeld";"31-01-2026";"1,00";"";""', blank()), /Regel 2.*datum/);
  assert.throws(() => parseCsv(header + '\r\n"Sparen";"Spaargeld";"2026-01-31"', blank()), /Regel 2.*kolommen/);
  assert.throws(() => parseCsv(header + '\r\n"Sparen;"Spaargeld"', blank()), /aanhalingsteken/);
});
