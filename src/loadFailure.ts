import { errorMessage } from './messages.ts';
import { AccountChangedError, SessionExpiredError } from './storage.ts';
import type { LoadFailure } from './types/session.ts';

// The button below the message says what to do, so the message itself does not.
const sessionExpiredMessage = 'Je sessie is verlopen.';

export function loadFailure(failure: unknown): LoadFailure {
  if (failure instanceof SessionExpiredError) {
    return { message: sessionExpiredMessage, action: 'login' };
  }
  if (failure instanceof AccountChangedError) {
    return { message: failure.message, action: 'reload' };
  }
  return { message: errorMessage(failure), action: 'retry' };
}
