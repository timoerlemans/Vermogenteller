import type { Availability, Kind } from './ledger.ts';

/**
 * 'zero' means no net contribution, so the whole change in value counts as return. 'difference' is the opposite: no
 * return, so the whole change in value counts as contributed or withdrawn.
 */
export type ContributionDraft = { mode: 'unknown' | 'zero' | 'difference' | 'amount'; amount: string };

export type EntryDraft = { balance?: string; contribution?: ContributionDraft };

export type ClosureDraft = { confirmed: boolean; contribution?: ContributionDraft; recipientId?: string; recipient?: EntryDraft };

export type ContributionField = { kind: 'hidden' } | { kind: 'aggregate'; from: string } | {
  kind: 'input';
  draft: ContributionDraft;
  suggested?: boolean;
  /** Proposed from the monthly payment of a loan. */
  calculated?: boolean;
  /** The 'zero' choice is offered as calculating the return automatically, and 'difference' is offered too. */
  automatic?: boolean;
  /** The contribution that 'difference' comes down to, once the balance is known. */
  difference?: number;
  split?: { from: string; to: string; cents: number; remaining?: number; error?: string };
};

export type ContributionDefaults = {
  /** Proposes the contribution of the previous period, like a fixed monthly contribution. */
  suggest?: boolean;
  /** Offers 'zero' as an automatic return and, for a new balance, picks it by default. */
  automatic?: boolean;
  newBalance?: boolean;
  /** The balance entered for the date, which the 'difference' choice needs. */
  balance?: number;
  /** The amount paid on a loan since the previous balance, which goes before the previous period's contribution. */
  calculated?: number;
};

export type NewAssetDraft = { name: string; kind: Kind; availability?: Availability; date: string; balance: string };
