import type { Asset, Availability, Kind, Ledger } from '../types/ledger.ts';

/** The highest loan rate, in thousandths of a percent: 30%. */
export const maxRate = 30_000;
/** The kinds of post, in the order the app lists them. */
export const kindKeys = ['savings', 'investment', 'property', 'mortgage', 'other', 'debt'] as const satisfies readonly Kind[];
export const availabilityKeys = ['direct', 'convertible', 'locked'] as const satisfies readonly Availability[];

/** The most bytes of JSON the server accepts for one save, the ledger id and revision included. */
export const maxSaveBytes = 1_000_000;
export function defaultAvailability(kind: Kind): Availability {
  if (kind === 'savings') { return 'direct'; }
  if (kind === 'investment') { return 'convertible'; }
  return 'locked';
}

/** Possible milestone steps in cents; 0 turns milestones off. */
export const milestoneSteps = [0, 500_000, 1_000_000, 2_500_000] as const;
export function isDebt(kind: Kind) {
  return kind === 'debt' || kind === 'mortgage';
}

/** A balance as the app shows it: a debt is stored as a positive amount and shown as a negative one. */
export function shownCents(kind: Kind, cents: number) {
  return isDebt(kind) ? -cents : cents;
}

export function allowsZeroGoal(assets: readonly Asset[], assetIds: readonly string[]) {
  return assetIds.length > 0 && assetIds.every(id => assets.some(asset => asset.id === id && isDebt(asset.kind)));
}

export function blank(): Ledger {
  return {
    assets: [], measurements: [], contributions: [], notes: [],
    preferences: { rhythm: 'month', chart: 'line', goals: [], includeDebtReturn: true, milestoneStep: 1_000_000 },
  };
}

export function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}
