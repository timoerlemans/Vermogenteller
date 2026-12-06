import type { GoalConflict, Ledger, LedgerPlace } from './ledger.ts';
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

/** A row named by its name, or by its position from 1 when it has no usable name. */
export type RowLabel = { name: string } | { number: number };

/** The rule a stored or imported ledger breaks, with what the text about it names. A row whose own checks fail is named
 * by a RowLabel or its number; a rule about valid assets names the asset by its name. */
type LedgerRule =
  | { rule: 'lists' | 'notesList' | 'preferences' | 'goalsList' }
  | { rule: 'assetRecord' | 'assetName' | 'measurementInvalid' | 'measurementAsset' | 'contributionInvalid' | 'contributionAsset'
      | 'noteDate' | 'goalRecord' | 'goalName'; number: number; }
  | { rule: 'assetId' | 'assetDuplicateId' | 'assetKind' | 'assetAvailability' | 'assetClosedOn' | 'assetColor' | 'assetLoan'; asset: RowLabel }
  | { rule: 'measurementDuplicate' | 'measurementNegativeDebt'; asset: string; date: string }
  | { rule: 'measurementAfterClose'; asset: string; date: string; closedOn: string }
  | { rule: 'closedWithoutZero'; asset: string; closedOn: string }
  | { rule: 'assetNoMeasurement'; asset: string }
  | { rule: 'contributionOffMeasurement'; asset: string; from: string; to: string }
  | { rule: 'contributionOverlap'; asset: string; earlierTo: string; laterFrom: string }
  | { rule: 'noteText' | 'noteDuplicate'; date: string }
  | { rule: 'goalId' | 'goalAmount' | 'goalAssets' | 'goalZeroAssets'; goal: RowLabel };

/** A broken rule and the row that breaks it. */
export type LedgerViolation = LedgerRule & { place?: LedgerPlace };

export type Problem = LedgerProblem | GoalFieldProblem | GoalProblem | { code: 'invalidLedger'; violation: LedgerViolation };
