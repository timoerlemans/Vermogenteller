import type { Preferences } from './ledger.ts';

/** The preferences on the settings page that are saved as soon as they change. */
export type Choices = Pick<Preferences, 'rhythm' | 'chart' | 'includeDebtReturn' | 'milestoneStep'>;
export const choiceKeys = ['rhythm', 'chart', 'includeDebtReturn', 'milestoneStep'] as const;

/** Drops the choices of a finished save from the draft, but keeps choices made while that save was running. */
export function withoutAttempt(draft: Partial<Choices>, attempt: Partial<Choices>): Partial<Choices> {
  const next: Partial<Choices> = { ...draft };
  for (const key of choiceKeys) {
    if (key in attempt && next[key] === attempt[key]) {
      delete next[key];
    }
  }
  return next;
}
