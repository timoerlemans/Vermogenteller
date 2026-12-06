import { AccountChangedError, SessionExpiredError } from './storage.ts';

/**
 * Why the ledger could not be loaded, or can no longer be used, and the way out: logging in again, reloading the page
 * for the account the tab is logged in as now, or trying again.
 */
export type LoadFailure = { message: string; action: 'login' | 'reload' | 'retry' };

// The button below the message says what to do, so the message itself does not.
const sessionExpiredMessage = 'Je sessie is verlopen.';

export function loadFailure(failure: unknown): LoadFailure {
  if (failure instanceof SessionExpiredError) {
    return { message: sessionExpiredMessage, action: 'login' };
  }
  if (failure instanceof AccountChangedError) {
    return { message: failure.message, action: 'reload' };
  }
  return { message: failure instanceof Error ? failure.message : 'Er is iets misgegaan.', action: 'retry' };
}
