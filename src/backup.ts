import { allowsZeroGoal, availabilityLabels, defaultAvailability, isDebt, isDate, dateLabel, euros, inputCents, kinds, maxSaveBytes, parseCents, validate,
  type Asset, type Availability, type Contribution, type Kind, type Ledger, type Measurement } from './ledger.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const iterations = 600_000;

function encode(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) { binary += String.fromCharCode(byte); }
  return btoa(binary);
}

function decode(value: string) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/**
 * The shortest password for a new backup. A backup file can be attacked offline, so the password is its main defence.
 * decrypt accepts any password, so older backups with a shorter one can still be restored.
 */
export const minPasswordLength = 12;

/** The errors of the password fields of a new backup, by the same rules as encrypt. */
export function passwordErrors(password: string, confirmation: string) {
  return {
    password: !password ? 'Kies een back-upwachtwoord.'
      // Counts characters, not UTF-16 code units, so an emoji counts once.
      : [...password].length < minPasswordLength ? 'Kies een back-upwachtwoord van minstens ' + minPasswordLength + ' tekens.' : undefined,
    confirmation: !confirmation ? 'Herhaal je back-upwachtwoord.'
      : confirmation !== password ? 'De twee wachtwoorden komen niet overeen.' : undefined,
  };
}

export async function encrypt(data: Ledger, password: string) {
  const { password: error } = passwordErrors(password, password);
  if (error) { throw new Error(error); }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const secret = await key(password, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, encoder.encode(JSON.stringify(data)));
  return JSON.stringify({ format: 'vermogenteller', version: 1, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(cipher)) });
}

/**
 * A backup that is a valid backup file but does not open with the password. AES-GCM cannot tell a wrong password from
 * a damaged file, so the message names both; a form shows it at the password field.
 */
export class BackupPasswordError extends Error {
  constructor() {
    super('De back-up gaat niet open met dit wachtwoord. Controleer het wachtwoord, of het bestand is beschadigd.');
  }
}

export async function decrypt(text: string, password: string) {
  let salt: Uint8Array<ArrayBuffer>, iv: Uint8Array<ArrayBuffer>, cipher: Uint8Array<ArrayBuffer>;
  try {
    const file = JSON.parse(text);
    if (file?.format !== 'vermogenteller' || file.version !== 1 ||
        ![file.salt, file.iv, file.data].every(value => typeof value === 'string')) { throw new Error(); }
    salt = decode(file.salt);
    iv = decode(file.iv);
    cipher = decode(file.data);
    if (salt.length !== 16 || iv.length !== 12 || cipher.length < 16) { throw new Error(); }
  } catch {
    throw new Error('Dit is geen versleutelde back-up van Vermogenteller. Kies een ander bestand.');
  }
  let plain: unknown;
  try {
    const secret = await key(password, salt);
    plain = JSON.parse(decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, secret, cipher)));
  } catch {
    throw new BackupPasswordError();
  }
  return validate(plain);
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

/**
 * The largest file read for a restore, checked before reading it, so that a wrong or huge file cannot freeze the tab.
 * A backup of the largest ledger the server stores is its JSON encrypted and in base64, so 4/3 of maxSaveBytes plus
 * a small envelope; 1.5 MB leaves room for that. tests/fileSize.test.ts checks it with the largest such ledger.
 */
export const maxBackupBytes = 1.5 * maxSaveBytes;

/**
 * The largest CSV read for an import. A CSV repeats the name, id and details of an asset on every row, and doubles the
 * quotes in a name; since validate allows names of at most 200 characters, the export of the largest ledger can be
 * about nine times its JSON; 10 MB leaves room for that.
 */
export const maxCsvBytes = 10 * maxSaveBytes;

export type ImportFormat = 'csv' | 'backup';

const megabytes = (size: number) => (size / 1_000_000).toLocaleString('nl-NL', { maximumFractionDigits: 1 }) + ' MB';

/** Why a file of size bytes is too large to read as a CSV or a backup, or undefined when it is not. */
export function fileSizeError(size: number, format: ImportFormat) {
  const max = format === 'csv' ? maxCsvBytes : maxBackupBytes;
  if (size <= max) { return undefined; }
  const what = format === 'csv' ? 'een CSV-export' : 'een back-up';
  return `Dit bestand is ${megabytes(size)}, te groot voor ${what} van Vermogenteller (hoogstens ${megabytes(max)}). Kies een ander bestand.`;
}

/** Reads a chosen file as text, after checking its size, so a file that is too large is never read. */
export function readImport(file: Pick<File, 'size' | 'text'>, format: ImportFormat) {
  const error = fileSizeError(file.size, format);
  if (error) { return Promise.reject(new Error(error)); }
  return file.text();
}

const csvHeader = ['Post', 'Type', 'Peildatum', 'Saldo', 'Inleg vanaf', 'Netto-inleg', 'Id', 'Beschikbaarheid', 'Gesloten op', 'Kleur'];

/**
 * Prevents a spreadsheet from reading user-supplied text as a formula; unescapeFormula reverses it.
 * Text that already looks escaped gets a second quote, so every value survives export and import unchanged.
 */
function escapeFormula(value: string) {
  return /^'*\s*[=+@-]/.test(value) ? "'" + value : value;
}

function unescapeFormula(value: string) {
  return /^'+\s*[=+@-]/.test(value) ? value.slice(1) : value;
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

function csvRows(text: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let line = 1;
  let start = 1;
  let quoted = false;
  let closed = false;
  const source = text.replace(/^﻿/, '');
  const broken = () => new Error(`Regel ${line}: een aanhalingsteken in de CSV staat op een onverwachte plek of is niet afgesloten.`);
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
    else if (char === '"') { if (cell || closed) { throw broken(); } quoted = true; }
    else { if (closed) { throw broken(); } cell += char; }
  }
  if (quoted) { throw broken(); }
  endRow();
  return rows;
}

/** Reads a vermogenteller CSV export back; preferences and notes come from the current ledger. */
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
      assets.set(id, { id, name, kind, ...(availability ? { availability } : {}), ...(closedOn ? { closedOn } : {}), ...(color ? { color } : {}) });
    }
    measurements.push({ assetId: id, date, cents: amount(balance) });
    if (from || contribution) {
      if (!isDate(from)) { fail(`ongeldige datum „${from}” bij Inleg vanaf.`); }
      contributions.push({ assetId: id, from, to: date, cents: amount(contribution) });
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
  } catch {
    throw new Error('De gegevens in deze CSV spreken elkaar tegen, bijvoorbeeld een dubbele peildatum of een inlegperiode zonder stand.');
  }
}
