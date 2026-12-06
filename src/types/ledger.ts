import type { GoalFieldProblem } from './problems.ts';
export type InterestMethod = 'nominal' | 'effective';
/** One period of a loan: from this date on, the annual rate in thousandths of a percent and the monthly payment in cents. */
export type LoanTerm = { from: string; rate: number; payment: number };
/** debitDay 0 means the last working day (Monday to Friday) of the month; 1 to 31 is a fixed day, capped at the month's end. */
export type Loan = { method: InterestMethod; debitDay: number; terms: LoanTerm[] };
export type Kind = 'savings' | 'investment' | 'property' | 'mortgage' | 'other' | 'debt';
export type Availability = 'direct' | 'convertible' | 'locked';

export type Asset = { id: string; name: string; kind: Kind; availability?: Availability; closedOn?: string; color?: string; loan?: Loan };
export type Measurement = { assetId: string; date: string; cents: number };
export type Contribution = { assetId: string; from: string; to: string; cents: number };
export type Goal = { id: string; name: string; cents: number; assetIds: string[] };
export type Note = { date: string; text: string };
export type Preferences = {
  rhythm: 'month' | 'week'; chart: 'line' | 'bar'; goals: Goal[]; includeDebtReturn: boolean; milestoneStep: number;
};
export type Ledger = {
  assets: Asset[];
  measurements: Measurement[];
  contributions: Contribution[];
  notes: Note[];
  preferences: Preferences;
};
/** A ledger with the server revision it was loaded or saved at; revision 0 means nothing is stored yet. */
export type Stored = { revision: number; data: Ledger };
export type Edit = { assetId: string; cents: number; contribution?: number | null };

/** A savings goal in the settings form, with the target amount as typed text. */
export type GoalDraft = Omit<Goal, 'cents'> & { amount: string };
/** The errors of the fields of one savings goal in the settings form. */
export type GoalErrors = { name?: GoalFieldProblem; amount?: GoalFieldProblem; assetIds?: GoalFieldProblem };

/**
 * A goal that cannot be saved as it is: changed both here and elsewhere since the version the form started from, or
 * counting a post that was removed elsewhere. undefined is a removed goal.
 */
export type GoalConflict = { reason: 'changed' | 'removedPost'; mine?: Goal; theirs?: Goal };

/** Everything the edit form can change about an asset at once. Leave loan out to keep the current one; null switches it off. */
export type AssetChange = { name: string; color?: string; kind: Kind; availability?: Availability; loan?: Loan | null };

/**
 * One balance of a series. contribution is the net contribution up to this date; null removes the contribution period
 * that ends on this date, undefined keeps it.
 */
export type BalanceEntry = { date: string; cents: number; contribution?: number | null };
export type BalanceCheck = BalanceEntry & (
  | { status: 'new' | 'overwrite'; existing?: number; contributionFrom?: string; removedContribution?: number }
  | { status: 'skip'; existing: number }
  | { status: 'invalid'; error: string }
);

/** Where in a ledger validate found a problem: a list and the position of the row in it, counted from 0. */
export type LedgerPlace = { list: 'assets' | 'measurements' | 'contributions' | 'notes' | 'goals' | 'preferences'; index?: number };

/** The preferences on the settings page that are saved as soon as they change. */
export type Choices = Pick<Preferences, 'rhythm' | 'chart' | 'includeDebtReturn' | 'milestoneStep'>;
