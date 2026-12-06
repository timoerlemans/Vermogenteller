// The JSON contract of /api/ledger, shared by the Worker and the browser. zod/mini keeps the browser bundle small.
// The schemas check the shape of a request or response; validate in ledger.ts checks the ledger itself.
import * as z from 'zod/mini';
import type { Ledger } from './ledger.ts';

/** A revision of a ledger: a safe, non-negative integer. */
export const revision = z.int().check(z.nonnegative());

/**
 * The body of PUT /api/ledger. The id of the ledger is compared with the account before anything else, and the ledger is
 * left to validate, so a missing or broken one gets the reason why.
 */
export const saveRequest = z.object({ ledger: z.string(), expected: revision, data: z.optional(z.unknown()) });
export type SaveRequest = Omit<z.infer<typeof saveRequest>, 'data'> & { data: Ledger };

/**
 * The lists and settings a ledger consists of; the server validated their content when it was saved. Loose objects
 * keep the fields the schema does not name, such as the other preferences.
 */
const ledgerShape = z.looseObject({
  assets: z.array(z.unknown()), measurements: z.array(z.unknown()), contributions: z.array(z.unknown()),
  notes: z.array(z.unknown()), preferences: z.looseObject({ goals: z.array(z.unknown()) }),
});

/** The answer to GET /api/ledger: the newest revision of the ledger of the account, with its address and ledger id. */
export const loadResponse = z.object({ revision, data: ledgerShape, email: z.string(), ledger: z.string() });
export type LoadResponse = Omit<z.infer<typeof loadResponse>, 'data'> & { data: Ledger };

/** The answer to a successful PUT /api/ledger. */
export const saveResponse = z.object({ revision });
export type SaveResponse = z.infer<typeof saveResponse>;

/** The answer to a refused request; reason marks a save from a tab that belongs to another account. */
// reason is any string here, so an unknown reason from a newer Worker still shows its message.
export const errorResponse = z.object({ error: z.string(), reason: z.optional(z.string()) });
export type ErrorResponse = { error: string; reason?: 'account' };
