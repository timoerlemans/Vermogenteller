import { amountError } from './ledger.ts';

/**
 * The error to show at an amount field: the given error or else why the value is not an amount, but not while the
 * user is still typing this value. typed is the value as the user last typed it, or undefined once they left the
 * field or pressed Enter; a value that changes from elsewhere shows its error right away.
 */
export function shownAmountError(value: string, typed: string | undefined, error?: string) {
  const message = error ?? amountError(value);
  return message && typed !== value ? message : undefined;
}

/** The attributes that tie an input to its error message, for screen readers. */
export function errorAttributes(shown: string | undefined, errorId: string) {
  return shown ? { 'aria-invalid': true, 'aria-describedby': errorId } as const : {};
}
