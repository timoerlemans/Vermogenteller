import { parseBalanceLines } from './entryPlanning.ts';
import { isDate } from './domain/dates.ts';
import { dateLabel } from './format.ts';
import { planMeasurements } from './ledger/operations.ts';
import { validate } from './ledger/validate.ts';
import type { BalanceCheck, BalanceEntry, Ledger } from './types/ledger.ts';

type BalanceStatus = BalanceCheck['status'];

type CheckedRow = { check: BalanceCheck };
type TextRow = (CheckedRow & { line: number }) | { line: number; text: string; error: string };
type BalanceError = ({ date: string } | { line: number }) & { message: string };

/** What saving a series of balances for one asset would do; build it with proposeBalances and apply it with saveBalances. */
type BalanceProposal<Row> = {
  readonly rows: readonly Row[];
  /** Rows per status; unreadable lines count as invalid. */
  readonly counts: Readonly<Record<BalanceStatus, number>>;
  /** The number of balances that saving adds or overwrites, or zero when saving is blocked. */
  readonly applied: number;
  /** Errors in row order, each with its date or line number. */
  readonly errors: readonly BalanceError[];
  readonly result: Ledger | null;
};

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
