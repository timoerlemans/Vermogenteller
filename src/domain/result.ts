import type { Problem } from '../types/problems.ts';
import type { Result } from '../types/result.ts';

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

/** A problem raised where a caller cannot go on without the value, such as a change applied while saving. */
export class ProblemError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem.code);
    this.name = 'ProblemError';
    this.problem = problem;
  }
}

/** The value of a result; throws a ProblemError with its problem when there is none. */
export function unwrap<T>(result: Result<T, Problem>): T {
  if (!result.ok) { throw new ProblemError(result.error); }
  return result.value;
}
