import { SessionExpiredError } from './storage.ts';

/** Why the ledger could not be loaded, and whether logging in again (rather than retrying) is the way out. */
export type LoadFailure = { message: string; sessionExpired: boolean };

// The button below the message says what to do, so the message itself does not.
const sessionExpiredMessage = 'Je sessie is verlopen.';

export function loadFailure(failure: unknown): LoadFailure {
  if (failure instanceof SessionExpiredError) {
    return { message: sessionExpiredMessage, sessionExpired: true };
  }
  return { message: failure instanceof Error ? failure.message : 'Er is iets misgegaan.', sessionExpired: false };
}
