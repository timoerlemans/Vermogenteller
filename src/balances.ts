import { parseBalanceLines } from './entryPlanning.ts';
import { dateLabel, isDate, planMeasurements, today, validate, type BalanceCheck, type BalanceEntry, type Ledger } from './ledger.ts';

export type BalanceStatus = BalanceCheck['status'];

/** One row of a proposal: a checked balance, or a pasted line that could not be read (always invalid). */
export type ProposalRow = { line?: number; check: BalanceCheck } | { line: number; text: string; error: string };

/** What saving a series of balances for one asset would do; build it with proposeBalances and apply it with saveBalances. */
export type BalanceProposal = {
  readonly assetId: string;
  readonly rows: readonly ProposalRow[];
  /** Rows per status; unreadable lines count as invalid. */
  readonly counts: Readonly<Record<BalanceStatus, number>>;
  /** The number of balances that saving adds or overwrites. */
  readonly applied: number;
  /** The first errors in row order, each prefixed with the date or the line number. */
  readonly errors: readonly string[];
  readonly result: Ledger | null;
};

function proposal(assetId: string, rows: ProposalRow[], result: Ledger | null, applied: number): BalanceProposal {
  const counts: Record<BalanceStatus, number> = { new: 0, overwrite: 0, skip: 0, invalid: 0 };
  const errors: string[] = [];
  for (const row of rows) {
    if ('error' in row) {
      counts.invalid++;
      errors.push('Regel ' + row.line + ': ' + row.error);
    } else {
      counts[row.check.status]++;
      if (row.check.status === 'invalid') { errors.push((isDate(row.check.date) ? dateLabel(row.check.date) : row.check.date) + ': ' + row.check.error); }
    }
  }
  return { assetId, rows, counts, applied, errors, result: counts.invalid ? null : result };
}

/**
 * Checks a series of balances for one asset against the ledger. Existing balances are skipped unless
 * overwrite is set; the rows keep the order of the entries.
 */
export function proposeBalances(data: Ledger, assetId: string, entries: readonly BalanceEntry[], overwrite = false, now = today()): BalanceProposal {
  const plan = planMeasurements(data, assetId, entries, overwrite, now);
  return proposal(assetId, plan.checks.map(check => ({ check })), plan.result, plan.count);
}

/** Like proposeBalances, for balances pasted from a spreadsheet: one row per non-empty line, with its line number. */
export function proposeBalanceText(data: Ledger, assetId: string, text: string, overwrite = false, now = today()): BalanceProposal {
  const lines = parseBalanceLines(text);
  const entries = lines.flatMap(line => 'entry' in line ? [line.entry] : []);
  const plan = planMeasurements(data, assetId, entries, overwrite, now);
  let next = 0;
  const rows = lines.map((line): ProposalRow => 'entry' in line ? { line: line.line, check: plan.checks[next++] } : line);
  return proposal(assetId, rows, plan.result, plan.count);
}

/** The validated ledger with the proposed balances; throws the first error when a row is invalid. */
export function saveBalances(proposal: BalanceProposal): Ledger {
  if (!proposal.result) { throw new Error(proposal.errors[0] ?? 'Deze standen kunnen niet worden opgeslagen.'); }
  return validate(proposal.result);
}
