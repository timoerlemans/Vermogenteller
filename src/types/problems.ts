import type { GoalConflict, Ledger } from './ledger.ts';
import type { Result } from './result.ts';

/** Why a typed amount cannot be read. */
export type MoneyProblem = { code: 'amountFormat' } | { code: 'amountRange' };

/** Why an edit of the ledger is refused. */
export type LedgerProblem = MoneyProblem
  | { code: 'invalidDate' }
  | { code: 'dateAfterToday' }
  | { code: 'noteTooLong' }
  | { code: 'assetMissing' }
  | { code: 'assetExists' }
  | { code: 'nameMissing' }
  | { code: 'invalidColor' }
  | { code: 'loanNotDebt' }
  | { code: 'invalidLoan' }
  | { code: 'debtFreeGoal' }
  | { code: 'negativeBalances' }
  | { code: 'duplicateAsset' }
  | { code: 'assetClosed' }
  | { code: 'negativeDebt' }
  | { code: 'invalidContribution' }
  | { code: 'remainderRange' }
  | { code: 'invalidClosure' }
  | { code: 'recipientInactive' }
  | { code: 'measurementMissing' }
  | { code: 'closingDateFixed' }
  | { code: 'dateTaken' }
  | { code: 'contributionPeriods' };

/** The ledger after an edit, or the problem that refuses it. */
export type LedgerEdit = Result<Ledger, LedgerProblem>;

/** Why a field of a savings goal is invalid. */
export type GoalFieldProblem = MoneyProblem
  | { code: 'goalNameMissing' } | { code: 'goalNegative' } | { code: 'goalZero' } | { code: 'goalAssetsMissing' };

/** Why goals cannot be saved: a field of a goal, named by its name or else by its position from 1, or a conflict. */
export type GoalProblem =
  | { code: 'goalField'; field: 'name' | 'amount' | 'assetIds'; goal: string | number; problem: GoalFieldProblem }
  | { code: 'goalConflict'; conflicts: GoalConflict[] };

export type Problem = LedgerProblem | GoalFieldProblem | GoalProblem;
