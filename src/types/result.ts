/** The outcome of a check or an edit: the value, or the problem that stops it. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
