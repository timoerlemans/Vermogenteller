import type { Ledger } from './ledger.ts';

export type Toast = { text: string; id: number };

/** The history a dialog needs; window in the browser, a fake in the tests. */
export type DialogHistoryWindow = {
  history: { readonly state: unknown; pushState(state: unknown, unused: string): void; back(): void };
  addEventListener(type: 'popstate', listener: (event: { state: unknown }) => void): void;
  removeEventListener(type: 'popstate', listener: (event: { state: unknown }) => void): void;
};

export type Save = (next: Ledger, message: string) => Promise<void>;

/**
 * A note typed on Bijwerken, with the stored note at the moment typing started: a note changed elsewhere since (after a
 * save conflict) does not count as input.
 */
export type NoteDraft = { start: string; text: string };
