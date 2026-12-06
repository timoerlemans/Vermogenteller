// Encrypted backups: a ledger as JSON, encrypted with AES-GCM under a key derived from a password.
import { validate } from '../ledger/validate.ts';
import type { Ledger } from '../types/ledger.ts';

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
