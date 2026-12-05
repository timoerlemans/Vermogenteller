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

export interface LoadSteps<T> {
  /** Called before loading starts, to show that it is loading and to clear an earlier failure. */
  begin(): void;
  loaded(value: T): void;
  failed(failure: LoadFailure): void;
  /** Called after loaded or failed, also when loaded throws. */
  ended(): void;
}

/**
 * Loads unless a load is already running: running is set synchronously, so that a second click
 * on retry in the same tick does not start a second load. Returns the load, or null when skipped.
 */
export function startLoad<T>(running: { current: boolean }, load: () => Promise<T>, steps: LoadSteps<T>): Promise<void> | null {
  if (running.current) {
    return null;
  }
  running.current = true;
  steps.begin();
  return load().then(steps.loaded).catch(failure => {
    steps.failed(loadFailure(failure));
  }).finally(() => {
    running.current = false;
    steps.ended();
  });
}
