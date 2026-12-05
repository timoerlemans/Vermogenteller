import type { Preferences } from './ledger.ts';

/** The preferences on the settings page that are saved as soon as they change. */
export type Choices = Pick<Preferences, 'rhythm' | 'chart' | 'includeDebtReturn' | 'milestoneStep'>;
export const choiceKeys = ['rhythm', 'chart', 'includeDebtReturn', 'milestoneStep'] as const;

/** Whether the draft holds a choice that differs from the saved preferences. */
export function hasPendingChoice(saved: Choices, draft: Partial<Choices>) {
  return choiceKeys.some(key => key in draft && draft[key] !== saved[key]);
}

/** Drops the choices of a failed save from the draft, but keeps choices made while that save was running. */
export function withoutAttempt(draft: Partial<Choices>, attempt: Partial<Choices>): Partial<Choices> {
  const next: Partial<Choices> = { ...draft };
  for (const key of choiceKeys) {
    if (key in attempt && next[key] === attempt[key]) {
      delete next[key];
    }
  }
  return next;
}
