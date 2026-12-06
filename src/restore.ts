// Restore and import: reading a chosen backup or CSV, the ledger it would give on top of the current one, and the
// changes the user confirms. Saving the result, and what the app does after it, is up to the caller.
import { isDate } from './domain/dates.ts';
import { parseCents } from './domain/money.ts';
import { dateLabel, euros } from './format.ts';
import { availabilityLabels, kinds } from './labels.ts';
import { allowsZeroGoal, defaultAvailability, isDebt } from './ledger/model.ts';
import { LedgerError, validate } from './ledger/validate.ts';
import type { Asset, Availability, Contribution, Kind, Ledger, Measurement } from './types/ledger.ts';
import { BackupPasswordError, csvHeader, decrypt, readImport, type ImportFormat } from './backup.ts';

/** What a chosen file holds: a CSV is read again on top of each newer version, a decrypted backup stays as it is. */
export type RestoreSource = { csv: string } | { backup: Ledger };

/** Why a chosen file did not open, at the field the user can fix it in. */
export type RestoreFailure = { field: 'file' | 'password'; text: string };

/** The ledger a restore would save, with the changes to the current one that the user confirms. */
export type Proposal = { data: Ledger; changes: string[] };

const errorText = (error: unknown) => error instanceof Error ? error.message : 'Er is iets misgegaan.';

/**
 * Reads a chosen file: decrypts a backup with the password, or checks a CSV against the current ledger, so a CSV
 * that does not fit is reported at the file field. A failure says at which field to fix it.
 */
export async function readSource(file: Pick<File, 'size' | 'text'>, format: ImportFormat, password: string, current: Ledger)
  : Promise<{ source: RestoreSource } | { failure: RestoreFailure }> {
  try {
    const text = await readImport(file, format);
    if (format === 'csv') {
      parseCsv(text, current);
      return { source: { csv: text } };
    }
    return { source: { backup: await decrypt(text, password) } };
  } catch (error) {
    return { failure: { field: error instanceof BackupPasswordError ? 'password' : 'file', text: errorText(error) } };
  }
}

/**
 * The proposal of a source on top of the current ledger. A CSV keeps the current notes, preferences and goals, so it
 * is read again for every newer version, and may no longer fit; the error says why.
 */
export function prepare(source: RestoreSource, current: Ledger): { proposal: Proposal } | { error: string } {
  let data: Ledger;
  try { data = 'backup' in source ? source.backup : parseCsv(source.csv, current); }
  catch (error) { return { error: errorText(error) }; }
  return { proposal: { data, changes: changes(current, data) } };
}

export function changes(before: Ledger, after: Ledger) {
  const result: string[] = [];
  const names = new Map([...before.assets, ...after.assets].map(row => [row.id, row.name]));
  function compare<T>(old: T[], next: T[], id: (row: T) => string, label: (row: T) => string) {
    const older = new Map(old.map(row => [id(row), row]));
    const newer = new Map(next.map(row => [id(row), row]));
    for (const [key, row] of older) {
      const replacement = newer.get(key);
      if (!replacement) { result.push(label(row) + ' verdwijnt'); }
      else if (JSON.stringify(row) !== JSON.stringify(replacement)) { result.push(label(row) + ' wijzigt naar ' + label(replacement)); }
    }
    for (const [key, row] of newer) { if (!older.has(key)) { result.push(label(row) + ' wordt toegevoegd'); } }
  }
  const withoutLoan = before.assets.map(({ loan: _loan, ...row }) => row);
  const nextWithoutLoan = after.assets.map(({ loan: _loan, ...row }) => row);
  compare(withoutLoan, nextWithoutLoan, row => row.id, row => row.name + ' (' + kinds[row.kind] +
    (isDebt(row.kind) ? '' : ', ' + availabilityLabels[row.availability ?? defaultAvailability(row.kind)]) + (row.closedOn ? ', gesloten op ' + dateLabel(row.closedOn) : '') +
    (row.color ? ', kleur ' + row.color : '') + ')');
  for (const asset of after.assets) {
    const old = before.assets.find(row => row.id === asset.id);
    if (old && JSON.stringify(old.loan) !== JSON.stringify(asset.loan)) { result.push('Rente en maandbedrag van ' + asset.name + ' wijzigen'); }
  }
  const order = (data: Ledger, other: Ledger) => data.assets.map(row => row.id).filter(id => other.assets.some(row => row.id === id));
  if (JSON.stringify(order(before, after)) !== JSON.stringify(order(after, before))) { result.push('De volgorde van de posten wijzigt'); }
  const identity = (id: string, ...dates: string[]) => JSON.stringify([id, ...dates]);
  compare(before.measurements, after.measurements, row => identity(row.assetId, row.date),
    row => `${names.get(row.assetId)} op ${dateLabel(row.date)} (${euros(row.cents)})`);
  compare(before.contributions, after.contributions, row => identity(row.assetId, row.from, row.to),
    row => `Inleg ${names.get(row.assetId)} van ${dateLabel(row.from)} tot ${dateLabel(row.to)} (${euros(row.cents)})`);
  compare(before.notes, after.notes, row => row.date, row => 'Notitie bij ' + dateLabel(row.date));
  if (JSON.stringify(before.preferences) !== JSON.stringify(after.preferences)) { result.push('Spaardoelen of voorkeuren wijzigen'); }
  return result;
}

function unescapeFormula(value: string) {
  return /^'+\s*[=+@-]/.test(value) ? value.slice(1) : value;
}

function csvRows(text: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let line = 1;
  let start = 1;
  let quoted = false;
  // The line where the open quote started, so a quote that is never closed is reported where it is.
  let opened = 1;
  let closed = false;
  const source = text.replace(/^﻿/, '');
  const broken = (at = line) => new Error(`Regel ${at}: een aanhalingsteken in de CSV staat op een onverwachte plek of is niet afgesloten.`);
  const endRow = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0].trim()) { rows.push({ line: start, cells }); }
    cells = [];
    cell = '';
    closed = false;
    start = line;
  };
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') { quoted = false; closed = true; }
      else { if (char === '\n') { line++; } cell += char; }
    } else if (char === ';') { cells.push(cell); cell = ''; closed = false; }
    else if (char === '\r' && source[index + 1] === '\n') { continue; }
    else if (char === '\n' || char === '\r') { line++; endRow(); }
    else if (char === '"') { if (cell || closed) { throw broken(); } quoted = true; opened = line; }
    else { if (closed) { throw broken(); } cell += char; }
  }
  if (quoted) { throw broken(opened); }
  endRow();
  return rows;
}

/**
 * Reads a vermogenteller CSV export back; preferences and notes come from the current ledger.
 * A problem names the line of the CSV where it is.
 */
export function parseCsv(text: string, current: Ledger): Ledger {
  if (text.trimStart().startsWith('{')) {
    let format: unknown;
    try { format = JSON.parse(text.trimStart())?.format; }
    catch { /* Let the CSV parser handle invalid input. */ }
    if (format === 'vermogenteller') {
      throw new Error('Dit bestand is een versleutelde back-up. Kies in Instellingen voor „Back-up herstellen” en vul je back-upwachtwoord in.');
    }
  }
  const rows = csvRows(text);
  const header = rows.shift();
  const width = header?.cells.length;
  if (!header || (width !== 6 && width !== csvHeader.length) ||
      header.cells.some((cell, index) => cell.trim() !== csvHeader[index])) {
    throw new Error('Dit bestand is geen vermogenteller-export. Kies een CSV die je via Instellingen hebt gedownload.');
  }
  const kindByLabel = new Map(Object.entries(kinds).map(([kind, label]) => [label as string, kind as Kind]));
  const availabilityByLabel = new Map(Object.entries(availabilityLabels).map(([key, label]) => [label as string, key as Availability]));
  const assets = new Map<string, Asset>();
  const idByName = new Map<string, string>();
  const measurements: Measurement[] = [];
  const contributions: Contribution[] = [];
  // The CSV line of each asset, measurement and contribution, so a rule that validate finds broken points at a line.
  const assetLines = new Map<string, number>();
  const measurementLines: number[] = [];
  const contributionLines: number[] = [];
  for (const { line, cells } of rows) {
    const fail = (message: string): never => { throw new Error(`Regel ${line}: ${message}`); };
    if (cells.length !== width) { fail(`verwacht ${width} kolommen, maar vond er ${cells.length}.`); }
    const [rawName, kindLabel, date, balance, from, contribution, rawId = '', availabilityLabel = '', closedOn = '', color = ''] = cells.map(cell => cell.trim());
    const name = unescapeFormula(rawName);
    if (!name) { fail('de naam van de post ontbreekt.'); }
    const kind = kindByLabel.get(kindLabel) ?? fail(`onbekende soort „${kindLabel}”.`);
    if (!isDate(date)) { fail(`ongeldige datum „${date}”, gebruik JJJJ-MM-DD.`); }
    const amount = (raw: string) => { try { return parseCents(raw); } catch { return fail(`ongeldig bedrag „${raw}”.`); } };
    const id = unescapeFormula(rawId) || (idByName.get(name) ?? 'csv-' + (idByName.size + 1));
    idByName.set(name, id);
    if (!assets.has(id)) {
      const availability = availabilityLabel ? availabilityByLabel.get(availabilityLabel) ?? fail(`onbekende beschikbaarheid „${availabilityLabel}”.`) : undefined;
      if (closedOn && !isDate(closedOn)) { fail(`ongeldige sluitdatum „${closedOn}”.`); }
      assetLines.set(id, line);
      assets.set(id, { id, name, kind, ...(availability ? { availability } : {}), ...(closedOn ? { closedOn } : {}), ...(color ? { color } : {}) });
    }
    measurements.push({ assetId: id, date, cents: amount(balance) });
    measurementLines.push(line);
    if (from || contribution) {
      if (!isDate(from)) { fail(`ongeldige datum „${from}” bij Inleg vanaf.`); }
      contributions.push({ assetId: id, from, to: date, cents: amount(contribution) });
      contributionLines.push(line);
    }
  }
  // The CSV has no loan columns; keep the loan of the same debt in the current ledger.
  const assetList = [...assets.values()].map(asset => {
    const loan = current.assets.find(row => row.id === asset.id)?.loan;
    return loan && isDebt(asset.kind) ? { ...asset, loan } : asset;
  });
  const goals = current.preferences.goals
    .map(goal => ({ ...goal, assetIds: goal.assetIds.filter(id => assets.has(id)) }))
    .filter(goal => goal.assetIds.length && (goal.cents > 0 || allowsZeroGoal(assetList, goal.assetIds)));
  try {
    return validate({ assets: assetList, measurements, contributions, notes: current.notes, preferences: { ...current.preferences, goals } });
  } catch (error) {
    if (!(error instanceof LedgerError)) { throw error; }
    const { list, index = -1 } = error.place ?? {};
    const line = list === 'measurements' ? measurementLines[index] : list === 'contributions' ? contributionLines[index]
      : list === 'assets' ? assetLines.get(assetList[index]?.id) : undefined;
    // Notes, preferences and goals come from the current ledger, so a problem there has no line in the CSV.
    const reason = error.reason[0].toUpperCase() + error.reason.slice(1) + '.';
    throw new Error(line ? `Regel ${line}: ${error.reason}.` : `De CSV past niet bij je administratie: ${reason}`, { cause: error });
  }
}
