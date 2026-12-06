import { blank, type Ledger, type Stored } from '../src/ledger.ts';
import { fromRows, toRows, type AssetRow, type ContributionRow, type GoalAssetRow, type GoalRow, type LedgerRow,
  type LoanTermRow, type MeasurementRow, type NoteRow } from './rows.ts';

/** The part of the D1 API that the storage uses; in tests node:sqlite fills this role. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}
export interface Database {
  prepare(sql: string): Statement;
  /** Runs the statements in one transaction and returns the rows of each; a batch of reads sees one snapshot. */
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>;
}

export class ConflictError extends Error {
  constructor() { super('De administratie is gewijzigd in een ander venster of op een ander apparaat.'); }
}

/** Email addresses are stored trimmed and in lower case, so Ann@example.nl and ann@example.nl are one user. */
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

/** Returns the id of the user with this email address, or null if there is no such user. */
export async function findUserId(db: Database, email: string) {
  const row = await db.prepare('SELECT id FROM users WHERE email = ?').bind(normalizeEmail(email)).first<{ id: string }>();
  return row?.id ?? null;
}

/** Returns the id of the user with this email address, creating the user if needed. */
export async function userId(db: Database, email: string) {
  await db.batch([db.prepare('INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT (email) DO NOTHING').bind(crypto.randomUUID(), normalizeEmail(email))]);
  return (await findUserId(db, email))!;
}

/**
 * Reads the revision and all rows of a ledger in one batch. A batch runs as one transaction, so the rows and the
 * revision come from the same version even while a save runs; separate queries could mix two versions.
 */
export async function loadLedger(db: Database, user: string): Promise<Stored> {
  const select = (sql: string) => db.prepare(sql).bind(user);
  const results = (await db.batch([
    select('SELECT revision, rhythm, chart, include_debt_return, milestone_step FROM ledgers WHERE user_id = ?'),
    select('SELECT id, position, name, kind, availability, closed_on, color, interest_method, debit_day FROM assets WHERE user_id = ?'),
    select('SELECT asset_id, date, cents FROM measurements WHERE user_id = ? ORDER BY date, asset_id'),
    select('SELECT asset_id, from_date, to_date, cents FROM contributions WHERE user_id = ? ORDER BY to_date, asset_id'),
    select('SELECT asset_id, from_date, rate, payment_cents FROM loan_terms WHERE user_id = ?'),
    select('SELECT date, text FROM notes WHERE user_id = ? ORDER BY date'),
    select('SELECT id, position, name, cents FROM goals WHERE user_id = ?'),
    select('SELECT goal_id, asset_id, position FROM goal_assets WHERE user_id = ?'),
  ])).map(result => result.results);
  const [ledgers, assets, measurements, contributions, loanTerms, notes, goals, goalAssets] = results as [LedgerRow[], AssetRow[],
    MeasurementRow[], ContributionRow[], LoanTermRow[], NoteRow[], GoalRow[], GoalAssetRow[]];
  const ledger = ledgers[0];
  if (!ledger) { return { revision: 0, data: blank() }; }
  const { revision, ...settings } = ledger;
  return { revision, data: fromRows({ ledger: settings, assets, measurements, contributions, loanTerms, notes, goals, goalAssets }) };
}

/** Replaces the whole ledger in one transaction, but only if the revision still equals expected. */
export async function saveLedger(db: Database, user: string, expected: number, data: Ledger): Promise<Stored> {
  const rows = toRows(data);
  const revision = expected + 1;
  const insert = (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    return db.prepare(`INSERT INTO ${table} (user_id, ${columns.join(', ')}) VALUES (?${', ?'.repeat(columns.length)})`)
      .bind(user, ...Object.values(row));
  };
  const statements = [
    db.prepare('INSERT INTO revision_guard (user_id, ok) VALUES (?, COALESCE((SELECT revision FROM ledgers WHERE user_id = ?), 0) = ?)')
      .bind(user, user, expected),
    ...['goal_assets', 'goals', 'notes', 'contributions', 'measurements', 'loan_terms', 'assets']
      .map(table => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(user)),
    db.prepare(`INSERT INTO ledgers (user_id, revision, rhythm, chart, include_debt_return, milestone_step) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET revision = excluded.revision, rhythm = excluded.rhythm, chart = excluded.chart,
      include_debt_return = excluded.include_debt_return, milestone_step = excluded.milestone_step,
      updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
      .bind(user, revision, rows.ledger.rhythm, rows.ledger.chart, rows.ledger.include_debt_return, rows.ledger.milestone_step),
    ...rows.assets.map(row => insert('assets', row)),
    ...rows.loanTerms.map(row => insert('loan_terms', row)),
    ...rows.measurements.map(row => insert('measurements', row)),
    ...rows.contributions.map(row => insert('contributions', row)),
    ...rows.notes.map(row => insert('notes', row)),
    ...rows.goals.map(row => insert('goals', row)),
    ...rows.goalAssets.map(row => insert('goal_assets', row)),
    db.prepare('DELETE FROM revision_guard WHERE user_id = ?').bind(user),
  ];
  try { await db.batch(statements); }
  catch (error) {
    if (/CHECK constraint failed: ok = 1/.test(String(error))) { throw new ConflictError(); }
    throw error;
  }
  return { revision, data };
}
