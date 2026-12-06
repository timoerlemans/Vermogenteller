import { isDate } from './domain/dates.ts';
import { parseCents, validCents } from './domain/money.ts';
import { dateLabel } from './format.ts';
import { isDebt } from './ledger/model.ts';
import { applyRound, contributionEntry } from './ledger/operations.ts';
import { activeOn, find, history } from './ledger/queries.ts';
import { validate } from './ledger/validate.ts';
import { problemText } from './messages.ts';
import type { BalanceCheck, BalanceEntry, Ledger } from './types/ledger.ts';
import type { BalanceError, BalanceProposal, BalanceStatus, CheckedRow, ParsedLine, TextRow } from './types/balances.ts';

/** Reads a date as YYYY-MM-DD or as D-M-YYYY (also with / or . as separator). */
export function parseDate(raw: string) {
  const value = raw.trim();
  if (isDate(value)) { return value; }
  const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if (!match) { return null; }
  const date = [match[3], match[2].padStart(2, '0'), match[1].padStart(2, '0')].join('-');
  return isDate(date) ? date : null;
}

function parseAmount(raw: string) {
  return parseCents(raw.replace(/€/g, '').replace(/\s/g, ''));
}

/**
 * Parses balances pasted from a spreadsheet: one line per reference date with the date, the balance and
 * optionally the net contribution, separated by a tab or a semicolon. A header line at the top is skipped.
 */
export function parseBalanceLines(text: string): ParsedLine[] {
  const parsed: ParsedLine[] = [];
  let first = true;
  text.split(/\r?\n/).forEach((text, index) => {
    if (!text.trim()) { return; }
    const [date, balance, contribution, ...rest] = text.split(/\t|;/).map(part => part.trim());
    const line = index + 1;
    const header = first && !/\d/.test(date);
    first = false;
    if (header) { return; }
    const fail = (error: string) => { parsed.push({ line, text, error }); };
    const day = parseDate(date);
    if (!day) { return fail('Vul een datum in, bijvoorbeeld 31-12-2024.'); }
    if (!balance) { return fail('Vul een saldo in.'); }
    if (rest.some(Boolean)) { return fail('Gebruik hoogstens drie kolommen: datum, saldo en netto-inleg.'); }
    const cents = parseAmount(balance);
    if (!cents.ok) { return fail(problemText(cents.error)); }
    const entry: BalanceEntry = { date: day, cents: cents.value };
    if (contribution) {
      const flow = parseAmount(contribution);
      if (!flow.ok) { return fail(problemText(flow.error)); }
      entry.contribution = flow.value;
    }
    parsed.push({ line, text, entry });
  });
  return parsed;
}

/**
 * Checks a series of balances for one asset and builds the resulting ledger.
 * The rows are applied in date order with the same rules as applyRound, so a balance inside a
 * contribution period splits that period like an intermediate measurement does.
 * Existing balances are skipped unless overwrite is set. The result is null if a row is invalid.
 * An overwritten balance with a contribution of null loses the contribution period that ends on its date.
 */
export function planMeasurements(data: Ledger, assetId: string, rows: readonly BalanceEntry[], overwrite = false, now: string) {
  const found = find(data, assetId);
  if (!found.ok) { throw new Error(problemText(found.error)); }
  const asset = found.value;
  const existing = new Map(history(data, assetId).map(row => [row.date, row.cents]));
  const checks: BalanceCheck[] = rows.map(row => ({ ...row, status: 'new' }));
  const invalid = (index: number, error: string) => { checks[index] = { ...rows[index], status: 'invalid', error }; };
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if (!isDate(row.date)) { return invalid(index, 'Ongeldige datum.'); }
    if (seen.has(row.date)) { return invalid(index, 'Deze datum komt vaker voor.'); }
    seen.add(row.date);
    if (row.date > now) { return invalid(index, 'Deze datum ligt in de toekomst.'); }
    if (!activeOn(asset, row.date)) { return invalid(index, 'De post is op deze datum al gesloten.'); }
    if (!validCents(row.cents)) { return invalid(index, 'Ongeldig bedrag.'); }
    if (isDebt(asset.kind) && row.cents < 0) { return invalid(index, 'Vul voor een schuld het openstaande bedrag als positief getal in.'); }
    if (row.contribution != null && !validCents(row.contribution)) { return invalid(index, 'Ongeldige netto-inleg.'); }
    const old = existing.get(row.date);
    if (old !== undefined) {
      checks[index] = overwrite ? { ...row, status: 'overwrite', existing: old } : { ...row, status: 'skip', existing: old };
    }
  });

  let result = data;
  const order = checks.map((check, index) => ({ check, index }))
    .filter(({ check }) => check.status === 'new' || check.status === 'overwrite')
    .sort((a, b) => a.check.date.localeCompare(b.check.date));
  for (const { check, index } of order) {
    const entry = contributionEntry(result, asset, check.date);
    if (check.contribution !== undefined && entry.kind === 'aggregate') {
      invalid(index, 'Voor deze datum is alleen de totale inleg vanaf ' + dateLabel(entry.from) + ' bekend.'); continue;
    }
    if (check.contribution === null) {
      if (entry.kind === 'input' && entry.saved !== undefined) { checks[index] = { ...check, removedContribution: entry.saved } as BalanceCheck; }
    } else if (check.contribution !== undefined) {
      if (entry.kind === 'hidden') { invalid(index, 'Voor de eerste stand van een post kun je geen netto-inleg vastleggen.'); continue; }
      checks[index] = { ...check, contributionFrom: entry.kind === 'input' && entry.split ? entry.split.from : history(result, assetId).findLast(row => row.date < check.date)!.date } as BalanceCheck;
    }
    const next = applyRound(result, check.date, [{ assetId, cents: check.cents, ...(check.contribution !== undefined ? { contribution: check.contribution } : {}) }]);
    if (next.ok) { result = next.value; }
    else { invalid(index, problemText(next.error)); }
  }
  const valid = checks.every(check => check.status !== 'invalid');
  return { checks, result: valid ? result : null };
}

function proposal<Row extends CheckedRow | TextRow>(rows: Row[], result: Ledger | null): BalanceProposal<Row> {
  const counts: Record<BalanceStatus, number> = { new: 0, overwrite: 0, skip: 0, invalid: 0 };
  const errors: BalanceError[] = [];
  for (const row of rows) {
    if ('error' in row) {
      counts.invalid++;
      errors.push({ line: row.line, message: row.error });
    } else {
      counts[row.check.status]++;
      if (row.check.status === 'invalid') { errors.push({ date: row.check.date, message: row.check.error }); }
    }
  }
  const savable = counts.invalid ? null : result;
  return { rows, counts, applied: savable ? counts.new + counts.overwrite : 0, errors, result: savable };
}

/**
 * Checks a series of balances for one asset against the ledger. Existing balances are skipped unless
 * overwrite is set; the rows keep the order of the entries.
 */
export function proposeBalances(data: Ledger, assetId: string, entries: readonly BalanceEntry[], overwrite = false, now: string): BalanceProposal<CheckedRow> {
  const plan = planMeasurements(data, assetId, entries, overwrite, now);
  return proposal(plan.checks.map(check => ({ check })), plan.result);
}

/** Like proposeBalances, for pasted spreadsheet rows, retaining their original line numbers. */
export function proposeBalanceText(data: Ledger, assetId: string, text: string, overwrite = false, now: string): BalanceProposal<TextRow> {
  const lines = parseBalanceLines(text);
  const entries = lines.flatMap(line => 'entry' in line ? [line.entry] : []);
  const plan = planMeasurements(data, assetId, entries, overwrite, now);
  let next = 0;
  const rows = lines.map((line): TextRow => 'entry' in line ? { line: line.line, check: plan.checks[next++] } : line);
  return proposal(rows, plan.result);
}

export function formatBalanceError(error: BalanceError, dateFormat: 'local' | 'iso' = 'local'): string {
  if ('line' in error) { return 'Regel ' + error.line + ': ' + error.message; }
  const date = dateFormat === 'local' && isDate(error.date) ? dateLabel(error.date) : error.date;
  return date + ': ' + error.message;
}

/** The validated ledger with the proposed balances; throws the first error when a row is invalid. */
export function saveBalances({ result, errors }: BalanceProposal<unknown>): Ledger {
  if (!result) {
    const [error] = errors;
    throw new Error(error ? formatBalanceError(error) : 'Deze standen kunnen niet worden opgeslagen.');
  }
  return validate(result);
}
