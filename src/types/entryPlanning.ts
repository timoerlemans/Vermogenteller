import type { Availability, Kind } from './ledger.ts';

/** 'zero' means no net contribution, so the whole change in value counts as return. */
export type ContributionDraft = { mode: 'unknown' | 'zero' | 'amount'; amount: string };

export type EntryDraft = { balance?: string; contribution?: ContributionDraft };

export type ClosureDraft = { confirmed: boolean; contribution?: ContributionDraft; recipientId?: string; recipient?: EntryDraft };

export type ContributionField = { kind: 'hidden' } | { kind: 'aggregate'; from: string } | {
  kind: 'input';
  draft: ContributionDraft;
  suggested?: boolean;
  /** Proposed from the monthly payment of a loan. */
  calculated?: boolean;
  /** The 'zero' choice is offered as calculating the return automatically. */
  automatic?: boolean;
  split?: { from: string; to: string; cents: number; remaining?: number; error?: string };
};

export type ContributionDefaults = {
  /** Proposes the contribution of the previous period, like a fixed monthly contribution. */
  suggest?: boolean;
  /** Offers 'zero' as an automatic return and, for a new balance, picks it by default. */
  automatic?: boolean;
  newBalance?: boolean;
  /** The amount paid on a loan since the previous balance, which goes before the previous period's contribution. */
  calculated?: number;
};

export type NewAssetDraft = { name: string; kind: Kind; availability?: Availability; date: string; balance: string };
