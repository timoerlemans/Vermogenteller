// The CSV export of a ledger, and reading such a CSV back on top of the current ledger.
import { inputCents } from '../format.ts';
import { availabilityLabels, kinds } from '../labels.ts';
import { isDate } from '../domain/dates.ts';
import { parseCents } from '../domain/money.ts';
import { allowsZeroGoal, isDebt } from '../ledger/model.ts';
import { check } from '../ledger/validate.ts';
import { violationText } from '../messages.ts';
import type { Asset, Availability, Contribution, Kind, Ledger, Measurement } from '../types/ledger.ts';

const csvHeader = ['Post', 'Type', 'Peildatum', 'Saldo', 'Inleg vanaf', 'Netto-inleg', 'Id', 'Beschikbaarheid', 'Gesloten op', 'Kleur'];

/**
 * Prevents a spreadsheet from reading user-supplied text as a formula; unescapeFormula below reverses it.
 * Text that already looks escaped gets a second quote, so every value survives export and import unchanged.
 */
function escapeFormula(value: string) {
  return /^'*\s*[=+@-]/.test(value) ? "'" + value : value;
}

export function csv(data: Ledger) {
  const cell = (value: string) => '"' + value.replace(/"/g, '""') + '"';
  const rows = [csvHeader];
  const order = new Map(data.assets.map((asset, index) => [asset.id, index]));
  const measurements = [...data.measurements].sort((a, b) =>
    order.get(a.assetId)! - order.get(b.assetId)! || a.date.localeCompare(b.date));
  for (const measurement of measurements) {
    const asset = data.assets.find(row => row.id === measurement.assetId)!;
    const period = data.contributions.find(row => row.assetId === asset.id && row.to === measurement.date);
    rows.push([escapeFormula(asset.name), kinds[asset.kind], measurement.date, inputCents(measurement.cents), period?.from ?? '', period ? inputCents(period.cents) : '',
      escapeFormula(asset.id), asset.availability ? availabilityLabels[asset.availability] : '', asset.closedOn ?? '', asset.color ?? '']);
  }
  return '﻿' + rows.map(row => row.map(cell).join(';')).join('\r\n');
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
    const amount = (raw: string) => { const cents = parseCents(raw); return cents.ok ? cents.value : fail(`ongeldig bedrag „${raw}”.`); };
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
  const checked = check({ assets: assetList, measurements, contributions, notes: current.notes, preferences: { ...current.preferences, goals } });
  if (checked.ok) { return checked.value; }
  const { list, index = -1 } = checked.error.place ?? {};
  const line = list === 'measurements' ? measurementLines[index] : list === 'contributions' ? contributionLines[index]
    : list === 'assets' ? assetLines.get(assetList[index]?.id) : undefined;
  // Notes, preferences and goals come from the current ledger, so a problem there has no line in the CSV.
  const reason = violationText(checked.error);
  throw new Error(line ? `Regel ${line}: ${reason}.` : `De CSV past niet bij je administratie: ${reason[0].toUpperCase() + reason.slice(1)}.`);
}
