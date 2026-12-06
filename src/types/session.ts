import type { Ledger, Stored } from './ledger.ts';
import type { LoadResponse } from '../apiContract.ts';

/** Where the ledger is kept: the fetch adapter in storage.ts in the app, an in-memory one in tests. */
export interface LedgerStore {
  load(): Promise<LoadResponse>;
  /**
   * Saves data on top of revision expected of the given ledger; rejects with a ConflictError when the stored revision is
   * another one, and with an AccountChangedError when the user is logged in as someone else than the owner of that ledger.
   */
  store(expected: number, data: Ledger, ledger: string): Promise<Stored>;
}

/**
 * A change to save. A whole ledger is based on the version the caller saw, so it is refused when that version is no longer
 * the newest. A function is applied to the newest version when its turn comes, so it never overwrites an earlier save.
 */
export type Change = Ledger | ((current: Ledger) => Ledger);

export type SessionState = {
  stored: Stored;
  email: string;
  loading: boolean;
  loadError: LoadFailure | null;
  /** Whether saves are waiting or running. */
  saving: boolean;
  /** Whether the last save failed; the next successful save clears it. */
  saveFailed: boolean;
};

/**
 * Why the ledger could not be loaded, or can no longer be used, and the way out: logging in again, reloading the page
 * for the account the tab is logged in as now, or trying again.
 */
export type LoadFailure = { message: string; action: 'login' | 'reload' | 'retry' };

/** What the app tells the user about where their data stands; shared by the sidebar and the top bar. */
export type SaveStatus = 'loading' | 'offline' | 'example' | 'saving' | 'failed' | 'saved';
