import type { BalanceCheck, BalanceEntry, Ledger } from './ledger.ts';

export type ParsedLine = { line: number; text: string } & ({ entry: BalanceEntry } | { error: string });

export type BalanceStatus = BalanceCheck['status'];

export type CheckedRow = { check: BalanceCheck };

export type TextRow = (CheckedRow & { line: number }) | { line: number; text: string; error: string };

export type BalanceError = ({ date: string } | { line: number }) & { message: string };

/** What saving a series of balances for one asset would do; build it with proposeBalances and apply it with saveBalances. */
export type BalanceProposal<Row> = {
  readonly rows: readonly Row[];
  /** Rows per status; unreadable lines count as invalid. */
  readonly counts: Readonly<Record<BalanceStatus, number>>;
  /** The number of balances that saving adds or overwrites, or zero when saving is blocked. */
  readonly applied: number;
  /** Errors in row order, each with its date or line number. */
  readonly errors: readonly BalanceError[];
  readonly result: Ledger | null;
};
