import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrap } from '../src/domain/result.ts';
import { csv } from '../src/backup/csv.ts';
import { encrypt } from '../src/backup/crypto.ts';
import { blank } from '../src/ledger/model.ts';
import { setNote } from '../src/ledger/operations.ts';
import { check, validate } from '../src/ledger/validate.ts';
import { errorMessage } from '../src/messages.ts';
import { parseCsv } from '../src/backup/csv.ts';
import { prepare, readSource } from '../src/restore.ts';
import { sample } from './fixtures.ts';

const file = (text: string) => ({ size: text.length, text: async () => text });
const header = '"Post";"Type";"Peildatum";"Saldo";"Inleg vanaf";"Netto-inleg"';

test('een back-up met het goede wachtwoord geeft een voorstel met de wijzigingen', async () => {
  const backup = await encrypt(sample(), 'een lang wachtwoord');
  const read = await readSource(file(backup), 'backup', 'een lang wachtwoord', blank());
  assert.ok('source' in read);
  const prepared = prepare(read.source, blank());
  assert.ok('proposal' in prepared);
  assert.deepEqual(prepared.proposal.data, sample());
  assert.ok(prepared.proposal.changes.includes('Spaarrekening (Spaargeld, Vastgezet) wordt toegevoegd'));
});

test('een fout wachtwoord hoort bij het wachtwoordveld, een ander bestand bij het bestandsveld', async () => {
  const backup = await encrypt(sample(), 'een lang wachtwoord');
  assert.deepEqual((await readSource(file(backup), 'backup', 'fout', blank())), {
    failure: { field: 'password', text: 'De back-up gaat niet open met dit wachtwoord. Controleer het wachtwoord, of het bestand is beschadigd.' },
  });
  const csvAsBackup = await readSource(file(csv(sample())), 'backup', 'een lang wachtwoord', blank());
  assert.ok('failure' in csvAsBackup && csvAsBackup.failure.field === 'file');
  const backupAsCsv = await readSource(file(backup), 'csv', '', blank());
  assert.ok('failure' in backupAsCsv && backupAsCsv.failure.field === 'file' && /versleutelde back-up/.test(backupAsCsv.failure.text));
});

test('een CSV wordt opnieuw gelezen op een nieuwere versie, en zegt waarom hij daar niet meer past', async () => {
  const text = header + '\r\n"Sparen";"Spaargeld";"2026-01-31";"10,00";"";""';
  const read = await readSource(file(text), 'csv', '', blank());
  assert.ok('source' in read);
  const newer = unwrap(setNote(blank(), '2026-01-31', 'Notitie van een ander venster'));
  const prepared = prepare(read.source, newer);
  assert.ok('proposal' in prepared);
  assert.deepEqual(prepared.proposal.data.notes, newer.notes);
  // The current notes come along, so a broken note in a newer version makes the CSV no longer fit.
  const broken = { ...newer, notes: [{ date: '2026-01-31', text: '' }] };
  const refused = prepare(read.source, broken);
  assert.ok('error' in refused);
  assert.match(refused.error, /^De CSV past niet bij je administratie: De notitie bij 2026-01-31 is leeg/);
});

test('een tegenstrijdige CSV noemt de regel en de reden', () => {
  const twice = header + '\r\n"Sparen";"Spaargeld";"2026-01-31";"10,00";"";""\r\n"Sparen";"Spaargeld";"2026-01-31";"12,00";"";""';
  assert.throws(() => parseCsv(twice, blank()), /^Error: Regel 3: „Sparen” heeft twee standen op 2026-01-31\.$/);
  const gap = header + '\r\n"Fonds";"Beleggingen";"2026-02-28";"10,00";"2026-01-31";"5,00"';
  assert.throws(() => parseCsv(gap, blank()), /^Error: Regel 2: de inleg van „Fonds” van 2026-01-31 tot 2026-02-28 begint of eindigt niet op een stand\.$/);
});

test('validate noemt de regel en de plaats van een rij die niet klopt', () => {
  const data = sample();
  const refused = (value: unknown) => {
    const result = check(value);
    return result.ok ? assert.fail('geaccepteerd') : result.error;
  };
  assert.deepEqual(refused({ ...data, assets: [...data.assets, { ...data.assets[0] }] }),
    { rule: 'assetDuplicateId', asset: { name: 'Spaarrekening' }, place: { list: 'assets', index: 3 } });
  assert.deepEqual(refused({ ...data, measurements: [...data.measurements, { assetId: 'loan', date: '2026-04-30', cents: -1 }] }),
    { rule: 'measurementNegativeDebt', asset: '=Studieschuld', date: '2026-04-30', place: { list: 'measurements', index: data.measurements.length } });
  const closed = { rule: 'closedWithoutZero', asset: 'Fonds; "groei"', closedOn: '2026-03-31' } as const;
  assert.deepEqual(refused({ ...data, measurements: data.measurements.filter(row => row.assetId !== 'fund' || row.date !== '2026-03-31') }),
    { ...closed, place: { list: 'assets', index: 2 } });
  const open = data.measurements.findIndex(row => row.assetId === 'fund' && row.date === '2026-03-31');
  assert.deepEqual(refused({ ...data, measurements: data.measurements.map((row, index) => index === open ? { ...row, cents: 500 } : row) }),
    { ...closed, place: { list: 'measurements', index: open } });
  assert.deepEqual(refused({ ...data, preferences: { ...data.preferences, goals: [{ ...data.preferences.goals[0], cents: -5 }] } }),
    { rule: 'goalAmount', goal: { name: 'Buffer' }, place: { list: 'goals', index: 0 } });
  assert.throws(() => validate({ ...data, notes: 'geen lijst' }),
    (error: unknown) => errorMessage(error) === 'De administratie in dit bestand is ongeldig: de notities zijn geen lijst.');
});

test('regelnummers kloppen met lege regels, LF-regeleinden en een cel over meerdere regels', () => {
  const lines = (...rows: string[]) => rows.join('\n');
  const row = (name: string, date: string, cents: string, from = '', contribution = '') =>
    `"${name}";"Beleggingen";"${date}";"${cents}";"${from}";"${contribution}"`;
  // A blank line and a name over two lines move the line of the duplicate balance to 6.
  const text = lines(header, row('Fonds', '2026-01-31', '1,00'), '', row('Twee\nregels', '2026-01-31', '1,00'), row('Fonds', '2026-01-31', '2,00'));
  assert.throws(() => parseCsv(text, blank()), /^Error: Regel 6: „Fonds” heeft twee standen op 2026-01-31\.$/);
  // Periods are sorted for the overlap check; the line still is the one of the later row in the file.
  const overlap = lines(header, row('Fonds', '2026-01-31', '1,00'), row('Fonds', '2026-03-31', '3,00', '2026-01-31', '1,00'),
    row('Fonds', '2026-02-28', '2,00', '2026-01-31', '1,00'));
  assert.throws(() => parseCsv(overlap, blank()), /^Error: Regel [34]: de inlegperiodes van „Fonds” overlappen/);
});

test('een aanhalingsteken dat niet sluit, wordt gemeld op de regel waar het opent', () => {
  const text = [header, '"Sparen";"Spaargeld";"2026-01-31";"1,00";"";""', '"Sparen;Spaargeld;2026-02-28;1,00;;',
    'Sparen;Spaargeld;2026-03-31;1,00;;', 'Sparen;Spaargeld;2026-04-30;1,00;;'].join('\r\n');
  assert.throws(() => parseCsv(text, blank()), /^Error: Regel 3: een aanhalingsteken/);
});
