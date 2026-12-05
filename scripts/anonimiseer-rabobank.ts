// Turns a Rabobank transaction export (CSV) of savings accounts into an anonymous
// list of month-end balances: one `datum,saldo` row per month, nothing else.
// With several accounts in one export, the balance is the total of all accounts.
//
// Usage: node scripts/anonimiseer-rabobank.ts <invoer.csv> [uitvoer.csv]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Decodes UTF-8 (with or without BOM) and falls back to Latin-1 for older exports. */
export function decode(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  catch {
    text = new TextDecoder('latin1').decode(bytes);
  }
  return text.replace(/^﻿/, '');
}

export function parseRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      }
      else if (char === '"') {
        quoted = false;
      }
      else {
        if (char === '\n') {
          line++;
        }
        field += char;
      }
    }
    else if (char === '"' && field === '') {
      quoted = true;
    }
    else if (char === ',') {
      row.push(field);
      field = '';
    }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      line++;
    }
    else {
      field += char;
    }
  }
  if (quoted) {
    throw new Error(`Regel ${line}: een aanhalingsteken is niet afgesloten.`);
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell !== ''));
}

/** Parses a Rabobank amount such as `+10.250,00` or `-12,5` into cents. */
export function parseCents(value: string): number {
  const match = /^([+-]?)(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?$/.exec(value.trim());
  if (!match) {
    throw new Error(`Onbekend bedrag: "${value}".`);
  }
  const cents = Number(match[2].replace(/\./g, '')) * 100 + Number((match[3] ?? '0').padEnd(2, '0'));
  return match[1] === '-' ? -cents : cents;
}

/** Accepts `YYYY-MM-DD` and `DD-MM-YYYY` and returns `YYYY-MM-DD`. */
function parseDate(value: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) {
    return value;
  }
  const dutch = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (dutch) {
    return `${dutch[3]}-${dutch[2]}-${dutch[1]}`;
  }
  throw new Error(`Onbekende datum: "${value}".`);
}

function formatCents(cents: number) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function nextMonth(month: string) {
  const [year, number] = month.split('-').map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
}

function monthEnd(month: string) {
  const [year, number] = month.split('-').map(Number);
  const day = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

interface Transaction { date: string; sequence: string; index: number; amount: number; balance: number }

/** Returns `datum,saldo` with the balance at the end of every month the export covers. */
export function monthEndBalances(text: string): string {
  const [header, ...rows] = parseRows(text);
  if (!header) {
    throw new Error('Het bestand is leeg.');
  }
  const missing = ['Datum', 'Bedrag', 'Saldo na trn'].filter((name) => !header.includes(name));
  if (missing.length > 0) {
    throw new Error(`Dit lijkt geen Rabobank-transactieoverzicht: de kolom(men) ${missing.map((name) => `"${name}"`).join(', ')} ontbreken.`);
  }
  if (rows.length === 0) {
    throw new Error('Het bestand bevat geen transacties.');
  }
  const column = (name: string) => header.indexOf(name);
  const accounts = new Map<string, Transaction[]>();
  rows.forEach((cells, index) => {
    const line = index + 2;
    if (cells.length !== header.length) {
      throw new Error(`Regel ${line}: ${cells.length} kolommen in plaats van ${header.length}.`);
    }
    try {
      const account = column('IBAN/BBAN') >= 0 ? cells[column('IBAN/BBAN')] : '';
      const transaction = {
        date: parseDate(cells[column('Datum')]),
        sequence: column('Volgnr') >= 0 ? cells[column('Volgnr')].padStart(30, '0') : '',
        index,
        amount: parseCents(cells[column('Bedrag')]),
        balance: parseCents(cells[column('Saldo na trn')]),
      };
      accounts.set(account, [...(accounts.get(account) ?? []), transaction]);
    }
    catch (error) {
      throw new Error(`Regel ${line}: ${error instanceof Error ? error.message : error}`);
    }
  });

  // Per account: the balance before its first transaction and the last balance of each month.
  const ledgers = [...accounts.values()].map((transactions) => {
    transactions.sort((a, b) => a.date.localeCompare(b.date) || a.sequence.localeCompare(b.sequence) || a.index - b.index);
    const months = new Map<string, number>();
    for (const transaction of transactions) {
      months.set(transaction.date.slice(0, 7), transaction.balance);
    }
    return { opening: transactions[0].balance - transactions[0].amount, months };
  });
  const allMonths = ledgers.flatMap((ledger) => [...ledger.months.keys()]).sort();
  const last = allMonths[allMonths.length - 1];

  const current = ledgers.map((ledger) => ledger.opening);
  const lines = ['datum,saldo'];
  for (let month = allMonths[0]; month <= last; month = nextMonth(month)) {
    ledgers.forEach((ledger, index) => {
      current[index] = ledger.months.get(month) ?? current[index];
    });
    lines.push(`${monthEnd(month)},${formatCents(current.reduce((sum, cents) => sum + cents, 0))}`);
  }
  return lines.join('\n') + '\n';
}

function main(args: string[]) {
  const [input, given] = args;
  if (!input || args.length > 2) {
    console.error('Gebruik: node scripts/anonimiseer-rabobank.ts <invoer.csv> [uitvoer.csv]');
    process.exit(1);
  }
  const target = given ?? join(dirname(input), `${basename(input, extname(input))}-anoniem.csv`);
  if (resolve(target) === resolve(input)) {
    console.error('Het uitvoerbestand mag niet hetzelfde zijn als het invoerbestand.');
    process.exit(1);
  }
  if (!existsSync(input)) {
    console.error(`Bestand niet gevonden: ${input}`);
    process.exit(1);
  }
  try {
    writeFileSync(target, monthEndBalances(decode(readFileSync(input))), 'utf-8');
  }
  catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  console.log(`Geanonimiseerd: ${target}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
