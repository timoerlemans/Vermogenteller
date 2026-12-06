import type { Source } from './sources.ts';

/** The one user whose data the MCP server may read. */
export type Account = { db: Source; userId: string; email: string };

/**
 * One balance as the MCP tool receives it: date, amount in cents and the optional net contribution since the previous balance.
 * Without inleg an existing contribution stays; inleg null removes the contribution that ends on an overwritten date.
 */
type BalanceInput = { datum: string; centen: number; inleg?: number | null };

export type BalanceRequest = { post: string; standen: BalanceInput[]; overschrijven?: boolean; opslaan?: boolean; revisie?: number };
