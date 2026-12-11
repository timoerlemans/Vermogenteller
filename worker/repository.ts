import { blank } from '../src/ledger/model.ts';
import { check } from '../src/ledger/validate.ts';
import { violationText } from '../src/messages.ts';
import type { LedgerViolation } from '../src/types/problems.ts';
import type { Ledger, Stored } from '../src/types/ledger.ts';
import type { Database } from './types/database.ts';
import type { AssetRow, ContributionRow, GoalAssetRow, GoalRow, LedgerRow, LoanTermRow, MeasurementRow, NoteRow, Rows } from './types/rows.ts';

/** The tables that hold a ledger, children before their parents, so they can be emptied in this order. */
const ledgerTables = ['goal_assets', 'goals', 'notes', 'contributions', 'measurements', 'loan_terms', 'assets'] as const;

/** Every table with a user_id column. The MCP SQL tool only shows the rows of the current user in these. */
export const userTables: readonly string[] = ['ledgers', ...ledgerTables, 'revision_guard'];

/** Converts a ledger into rows per table; the order of assets and goals goes into position. */
function toRows(data: Ledger): Rows {
  const { rhythm, chart, includeDebtReturn, milestoneStep, goals } = data.preferences;
  return {
    ledger: { rhythm, chart, include_debt_return: includeDebtReturn ? 1 : 0, milestone_step: milestoneStep },
    assets: data.assets.map((asset, position) => ({
      id: asset.id, position, name: asset.name, kind: asset.kind,
      availability: asset.availability ?? null, closed_on: asset.closedOn ?? null, color: asset.color ?? null,
      interest_method: asset.loan?.method ?? null, debit_day: asset.loan?.debitDay ?? null,
    })),
    measurements: data.measurements.map(row => ({ asset_id: row.assetId, date: row.date, cents: row.cents })),
    contributions: data.contributions.map(row => ({ asset_id: row.assetId, from_date: row.from, to_date: row.to, cents: row.cents })),
    loanTerms: data.assets.flatMap(asset => (asset.loan?.terms ?? [])
      .map(term => ({ asset_id: asset.id, from_date: term.from, rate: term.rate, payment_cents: term.payment }))),
    notes: data.notes.map(({ date, text }) => ({ date, text })),
    goals: goals.map((goal, position) => ({ id: goal.id, position, name: goal.name, cents: goal.cents })),
    goalAssets: goals.flatMap(goal => goal.assetIds.map((assetId, position) => ({ goal_id: goal.id, asset_id: assetId, position }))),
  };
}

/** The rule a ledger breaks and where, such as assetColor in assets[0]; without any of the user's data. */
function violationCode({ rule, place }: LedgerViolation) {
  if (!place) { return rule; }
  return rule + ' in ' + place.list + (place.index === undefined ? '' : '[' + place.index + ']');
}

/** Rebuilds the ledger from the rows and validates it with the same rules as the app. */
function fromRows(rows: Rows): Ledger {
  const byPosition = <T extends { position: number }>(list: T[]) => [...list].sort((a, b) => a.position - b.position);
  const assetsByGoal = new Map<string, GoalAssetRow[]>();
  for (const row of rows.goalAssets) {
    const list = assetsByGoal.get(row.goal_id);
    if (list) { list.push(row); } else { assetsByGoal.set(row.goal_id, [row]); }
  }
  const termsByAsset = new Map<string, LoanTermRow[]>();
  for (const row of rows.loanTerms) {
    const list = termsByAsset.get(row.asset_id);
    if (list) { list.push(row); } else { termsByAsset.set(row.asset_id, [row]); }
  }
  const checked = check({
    assets: byPosition(rows.assets).map(row => ({
      id: row.id, name: row.name, kind: row.kind,
      ...(row.availability ? { availability: row.availability } : {}),
      ...(row.closed_on ? { closedOn: row.closed_on } : {}),
      ...(row.color ? { color: row.color } : {}),
      ...(row.interest_method !== null ? { loan: {
        method: row.interest_method, debitDay: row.debit_day,
        terms: [...termsByAsset.get(row.id) ?? []].sort((a, b) => a.from_date.localeCompare(b.from_date))
          .map(term => ({ from: term.from_date, rate: term.rate, payment: term.payment_cents })),
      } } : {}),
    })),
    measurements: rows.measurements.map(row => ({ assetId: row.asset_id, date: row.date, cents: row.cents })),
    contributions: rows.contributions.map(row => ({ assetId: row.asset_id, from: row.from_date, to: row.to_date, cents: row.cents })),
    notes: rows.notes.map(({ date, text }) => ({ date, text })),
    preferences: {
      rhythm: rows.ledger.rhythm, chart: rows.ledger.chart,
      includeDebtReturn: rows.ledger.include_debt_return === 1, milestoneStep: rows.ledger.milestone_step,
      goals: byPosition(rows.goals).map(goal => ({
        id: goal.id, name: goal.name, cents: goal.cents,
        assetIds: byPosition(assetsByGoal.get(goal.id) ?? []).map(row => row.asset_id),
      })),
    },
  });
  // A stored ledger was valid when it was saved, so this is a bug. The message goes to the Worker logs, so it names the
  // broken rule and its place, never the text of the violation, which quotes the names of the user's assets and goals.
  if (!checked.ok) { throw new Error('De opgeslagen administratie is ongeldig: ' + violationCode(checked.error) + '.'); }
  return checked.value;
}

export class ConflictError extends Error {
  constructor() { super('De administratie is gewijzigd in een ander venster of op een ander apparaat.'); }
}

export class InvalidLedgerError extends Error {
  readonly violation: LedgerViolation;
  constructor(violation: LedgerViolation) {
    super('De administratie is ongeldig en is niet opgeslagen: ' + violationText(violation) + '.');
    this.violation = violation;
  }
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

/** Returns the id of the user with this email address, creating the user if needed; a known user costs no write. */
export async function userId(db: Database, email: string) {
  const known = await findUserId(db, email);
  if (known) {
    return known;
  }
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

/**
 * Validates the ledger and replaces the stored one with it in one transaction, but only if the revision still equals
 * expected. An invalid ledger throws InvalidLedgerError and changes nothing.
 */
export async function saveLedger(db: Database, user: string, expected: number, value: unknown): Promise<Stored> {
  const checked = check(value);
  if (!checked.ok) { throw new InvalidLedgerError(checked.error); }
  const data = checked.value;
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
    ...ledgerTables.map(table => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(user)),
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
