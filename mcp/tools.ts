import { readFileSync } from 'node:fs';
import { lifetimeReturn, monthlyReturns, returns, snapshot, today, type Ledger } from '../src/ledger.ts';
import { findUserId, loadLedger, normalizeEmail } from '../worker/repository.ts';
import { inline, type Source } from './sources.ts';

export const maxRows = 500;

/** Every table with a user_id column; the SQL tool only sees the rows of the current user in these. */
export const userTables = ['ledgers', 'assets', 'measurements', 'contributions', 'notes', 'goals', 'goal_assets', 'revision_guard'];

/** The one user whose data the MCP server may read. */
export type Account = { db: Source; userId: string; email: string };

export async function openAccount(db: Source, email: string): Promise<Account> {
  const userId = await findUserId(db, email);
  if (!userId) { throw new Error('Er is geen gebruiker met e-mailadres ' + email + '.'); }
  return { db, userId, email: normalizeEmail(email) };
}

export function schema() {
  return readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');
}

/** The email address, revision and number of assets of the current user's ledger. */
export async function ledgerInfo({ db, userId }: Account) {
  return db.prepare(`SELECT u.email, u.created_at, l.revision, l.updated_at,
    (SELECT COUNT(*) FROM assets a WHERE a.user_id = u.id) AS assets
    FROM users u LEFT JOIN ledgers l ON l.user_id = u.id WHERE u.id = ?`).bind(userId).first();
}

async function ledgerOf({ db, userId }: Account): Promise<Ledger> {
  return (await loadLedger(db, userId)).data;
}

/** Net worth on a reference date, calculated the same way as the overview in the app. Amounts in cents. */
export async function wealth(account: Account, date = today()) {
  const data = await ledgerOf(account);
  const result = snapshot(data, date);
  return {
    date, total: result.total, assets: result.assets, debts: result.debts, liquid: result.liquid, direct: result.direct,
    lifetimeReturn: lifetimeReturn(data, date),
    rows: result.rows.map(row => ({ name: row.name, kind: row.kind, availability: row.availability ?? null, measuredOn: row.date, cents: row.cents })),
  };
}

/** Returns and contributions per month and per period between reference dates. Amounts in cents. */
export async function performance(account: Account, through = today()) {
  const data = await ledgerOf(account);
  return { months: monthlyReturns(data, through), periods: returns(data, through) };
}

// SQLite also allows WITH before DELETE, INSERT, UPDATE and REPLACE; the remote D1 has no read-only mode.
const writes = /\b(insert|update|delete|replace\s+into|drop|create|alter|attach|detach|pragma|vacuum|reindex|analyze|begin|commit|rollback|savepoint|release)\b/i;
// A schema-qualified name such as main.assets or "main"."assets" would bypass the per-user CTEs below.
const escapes = /(\b(main|temp|temporary)|#)\s*\.|\b(sqlite_dbpage|dbstat)\b/i;

/**
 * Keeps only the keywords, at the same positions: comments become spaces and quoted text becomes #.
 * Quoted text still marks its place, so "main".assets is caught as a schema-qualified name.
 */
function keywords(query: string) {
  return query.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
    match => (/^(--|\/\*)/.test(match) ? ' ' : '#').repeat(match.length));
}

/** Shadows users and every user table with a CTE that only holds the rows of this user. */
function scope(userId: string) {
  const id = inline('?', [userId]);
  return [`users AS (SELECT * FROM main.users WHERE id = ${id})`,
    ...userTables.map(table => `${table} AS (SELECT * FROM main.${table} WHERE user_id = ${id})`)].join(', ');
}

/** Runs a single read-only query that only sees the data of the current user. */
export async function sql({ db, userId }: Account, text: string) {
  const query = text.trim().replace(/;\s*$/, '');
  const code = keywords(query);
  if (!/^\s*(select|with)\b/i.test(code) || code.includes(';') || writes.test(code)) {
    throw new Error('Alleen één SELECT- of WITH-query is toegestaan.');
  }
  if (escapes.test(code)) {
    throw new Error('Gebruik tabelnamen zonder schema, zoals assets in plaats van main.assets.');
  }
  const lead = /^\s*with\s+(recursive\s+)?/i.exec(code);
  const scoped = lead
    ? `WITH ${lead[1] ? 'RECURSIVE ' : ''}${scope(userId)}, ${query.slice(lead[0].length)}`
    : `WITH ${scope(userId)}\n${query}`;
  const rows = await db.query(scoped);
  return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
}
