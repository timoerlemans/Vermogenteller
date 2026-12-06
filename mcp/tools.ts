import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { formatBalanceError, proposeBalances, saveBalances } from '../src/balances.ts';
import { history, lifetimeReturn, monthlyReturns, returns, snapshot,
  type Asset, type BalanceCheck, type BalanceEntry, type Ledger, type Stored } from '../src/ledger.ts';
import { ConflictError, findUserId, loadLedger, normalizeEmail, saveLedger } from '../worker/repository.ts';
import { inline, type Source } from './sources.ts';

export const maxRows = 500;
/** The most bytes of rows, as JSON, that the sql tool returns; larger results are cut off at a whole row. */
export const maxResultBytes = 1_000_000;

/** Every table with a user_id column; the SQL tool only sees the rows of the current user in these. */
export const userTables = ['ledgers', 'assets', 'measurements', 'contributions', 'loan_terms', 'notes', 'goals', 'goal_assets', 'revision_guard'];

/** The one user whose data the MCP server may read. */
export type Account = { db: Source; userId: string; email: string };

export async function openAccount(db: Source, email: string): Promise<Account> {
  const userId = await findUserId(db, email);
  if (!userId) { throw new Error('Er is geen gebruiker met e-mailadres ' + email + '.'); }
  return { db, userId, email: normalizeEmail(email) };
}

const migrations = new URL('../migrations/', import.meta.url);

/** All migrations in name order, which together describe the current schema. */
export function schema() {
  return readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()
    .map(name => readFileSync(new URL(name, migrations), 'utf8')).join('\n');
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
export async function wealth(account: Account, date: string) {
  const data = await ledgerOf(account);
  const result = snapshot(data, date);
  return {
    date, total: result.total, assets: result.assets, debts: result.debts, liquid: result.liquid, direct: result.direct,
    lifetimeReturn: lifetimeReturn(data, date),
    rows: result.rows.map(row => ({ id: row.id, name: row.name, kind: row.kind, availability: row.availability ?? null, measuredOn: row.date, cents: row.cents })),
  };
}

/** Returns and contributions per month and per period between reference dates. Amounts in cents. */
export async function performance(account: Account, through: string) {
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

/** Whether every parenthesis in the code closes one that opened before it, and all of them close. */
function balanced(code: string) {
  let depth = 0;
  for (const char of code) {
    if (char === '(') {
      depth++;
    } else if (char === ')' && --depth < 0) {
      return false;
    }
  }
  return depth === 0;
}

/** Shadows users and every user table with a CTE that only holds the rows of this user. */
function scope(userId: string) {
  const id = inline('?', [userId]);
  return [`users AS (SELECT * FROM main.users WHERE id = ${id})`,
    ...userTables.map(table => `${table} AS (SELECT * FROM main.${table} WHERE user_id = ${id})`)].join(', ');
}

// The core check is a write transaction (Transaction with p2 other than 0) or a cursor opened for writing;
// the other opcodes change the schema or the file. Insert and Delete are left out: a recursive CTE or DISTINCT
// also uses them, on a temporary table, and they never touch a real table without OpenWrite.
const writeOpcodes = new Set(['OpenWrite', 'SqlExec', 'Clear', 'Destroy', 'CreateBtree',
  'DropTable', 'DropIndex', 'DropTrigger', 'ParseSchema', 'SetCookie', 'Vacuum', 'IncrVacuum', 'JournalMode', 'VUpdate', 'VCreate', 'VDestroy']);
let shadow: DatabaseSync | undefined;

/**
 * Lets SQLite itself compile the query against an empty copy of the schema and rejects it if the program writes.
 * This backs up the denylist, which is the only barrier on the remote D1 that Wrangler opens with full rights.
 */
export function assertReadOnly(query: string) {
  if (!shadow) {
    shadow = new DatabaseSync(':memory:');
    shadow.exec(schema());
    shadow.exec('PRAGMA query_only = 1');
  }
  const text = 'EXPLAIN ' + query;
  let statement;
  try { statement = shadow.prepare(text); }
  catch (error) {
    throw new Error('De query is ongeldig volgens de lokale controle van het schema: ' + (error instanceof Error ? error.message : String(error)));
  }
  // prepare compiles only the first statement and ignores the rest, so anything after it is refused here.
  if (text.slice(statement.sourceSQL.length).trim()) {
    throw new Error('De SQL-tool mag alleen lezen, en maar één query tegelijk uitvoeren.');
  }
  const program = statement.all() as { opcode: string; p2: number }[];
  if (program.some(step => writeOpcodes.has(step.opcode) || (step.opcode === 'Transaction' && step.p2 !== 0))) {
    throw new Error('De SQL-tool mag alleen lezen.');
  }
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
  // The query goes inside a subquery below; a parenthesis too many would close it early, and what follows would read
  // the real tables outside the scope of this user. An unclosed string or comment could likewise swallow the end.
  if (!balanced(code) || /['"`[]/.test(code) || /\/\*(?![\s\S]*\*\/)/.test(query)) {
    throw new Error('De query heeft haakjes, aanhalingstekens of commentaar die niet goed zijn afgesloten.');
  }
  const lead = /^\s*with\s+(recursive\s+)?/i.exec(code);
  const scoped = lead
    ? `WITH ${lead[1] ? 'RECURSIVE ' : ''}${scope(userId)}, ${query.slice(lead[0].length)}`
    : `WITH ${scope(userId)}\n${query}`;
  // The database stops after one row more than the tool returns, which is enough to tell that rows were left out.
  const limited = `SELECT * FROM (\n${scoped}\n) LIMIT ${maxRows + 1}`;
  assertReadOnly(limited);
  const rows = await db.query(limited);
  const kept: Record<string, unknown>[] = [];
  let bytes = 2;
  for (const row of rows.slice(0, maxRows)) {
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes > maxResultBytes) {
      break;
    }
    kept.push(row);
  }
  return { rows: kept, truncated: rows.length > kept.length };
}

/** Finds an asset by id or by its exact name, ignoring case. */
export function findAsset(data: Ledger, key: string): Asset {
  const byId = data.assets.find(asset => asset.id === key);
  if (byId) { return byId; }
  const name = key.trim().toLowerCase();
  const matches = data.assets.filter(asset => asset.name.trim().toLowerCase() === name);
  if (matches.length === 1) { return matches[0]; }
  const available = data.assets.map(asset => `${asset.name} (${asset.id})`).join(', ') || 'geen';
  throw new Error((matches.length ? `Er zijn meerdere posten met de naam ${key}; gebruik de id.` : `Er is geen post ${key}.`)
    + ' Beschikbare posten: ' + available + '.');
}

/**
 * One balance as the MCP tool receives it: date, amount in cents and the optional net contribution since the previous balance.
 * Without inleg an existing contribution stays; inleg null removes the contribution that ends on an overwritten date.
 */
export type BalanceInput = { datum: string; centen: number; inleg?: number | null };
export type BalanceRequest = { post: string; standen: BalanceInput[]; overschrijven?: boolean; opslaan?: boolean; revisie?: number };

/** One row of the preview: the balance, its status and, where relevant, the existing amount, the contribution period, the removed contribution or the error. */
function previewRow(check: BalanceCheck) {
  return {
    date: check.date, cents: check.cents, contribution: check.contribution ?? null, status: check.status,
    ...(check.status === 'invalid' ? { error: check.error } : {}),
    ...(check.status !== 'invalid' && check.existing !== undefined ? { existing: check.existing } : {}),
    ...((check.status === 'new' || check.status === 'overwrite') && check.contributionFrom ? { contributionFrom: check.contributionFrom } : {}),
    ...((check.status === 'new' || check.status === 'overwrite') && check.removedContribution !== undefined ? { removedContribution: check.removedContribution } : {}),
  };
}

/** Checks the balances against the stored ledger, the same way the bulk entry dialog in the app does. */
function previewBalances(stored: Stored, request: BalanceRequest, now: string) {
  const asset = findAsset(stored.data, request.post);
  const overwrite = request.overschrijven ?? false;
  const entries: BalanceEntry[] = request.standen.map(row => ({ date: row.datum, cents: row.centen, contribution: row.inleg }));
  const proposal = proposeBalances(stored.data, asset.id, entries, overwrite, now);
  return {
    asset, proposal,
    summary: { id: asset.id, name: asset.name, kind: asset.kind },
    counts: { ...proposal.counts },
    rows: proposal.rows.map(({ check }) => previewRow(check)),
  };
}

/** The newest balance of an asset, or null if it has none. */
function latestBalance(data: Ledger, assetId: string) {
  const point = history(data, assetId).at(-1);
  return point ? { date: point.date, cents: point.cents } : null;
}

/** The error for a ledger that changed since the preview; the caller throws it. */
function conflictError() {
  return new Error(new ConflictError().message + ' Vraag een nieuwe voorvertoning op.');
}

/**
 * Previews a series of balances for one asset, or saves them when opslaan is set.
 * Saving needs the revision of the preview, so nothing is written if the ledger changed in the meantime.
 */
export async function addBalances({ db, userId }: Account, request: BalanceRequest, now: string) {
  const stored = await loadLedger(db, userId);
  const preview = previewBalances(stored, request, now);
  const { asset, counts, proposal, summary } = preview;
  if (!request.opslaan) {
    return { saved: false, post: summary, revisie: stored.revision, counts, rows: preview.rows };
  }

  if (request.revisie === undefined) { throw new Error('Geef bij opslaan de revisie uit de voorvertoning mee.'); }
  if (counts.invalid) {
    const errors = proposal.errors.map(error => formatBalanceError(error, 'iso'));
    throw new Error(`Er is niets opgeslagen, want ${counts.invalid === 1 ? 'één regel is' : counts.invalid + ' regels zijn'} ongeldig:\n` + errors.join('\n'));
  }
  if (request.revisie !== stored.revision) { throw conflictError(); }
  const outcome = { post: summary, added: counts.new, overwritten: counts.overwrite, skipped: counts.skip };
  if (!proposal.applied) {
    return { saved: false, revisie: stored.revision, ...outcome, latest: latestBalance(stored.data, asset.id) };
  }

  const data = saveBalances(proposal);
  let saved;
  try { saved = await saveLedger(db, userId, request.revisie, data); }
  catch (error) {
    if (error instanceof ConflictError) { throw conflictError(); }
    throw error;
  }
  return { saved: true, revisie: saved.revision, ...outcome, latest: latestBalance(saved.data, asset.id) };
}
