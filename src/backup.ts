import { inputCents, megabytes } from './format.ts';
import { availabilityLabels, kinds } from './labels.ts';
import { maxSaveBytes } from './ledger/model.ts';
import { validate } from './ledger/validate.ts';
import type { Ledger } from './types/ledger.ts';
import type { ImportFormat } from './types/backup.ts';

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

export const csvHeader = ['Post', 'Type', 'Peildatum', 'Saldo', 'Inleg vanaf', 'Netto-inleg', 'Id', 'Beschikbaarheid', 'Gesloten op', 'Kleur'];

/**
 * Prevents a spreadsheet from reading user-supplied text as a formula; unescapeFormula in restore.ts reverses it.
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
