import type { Database } from '../../worker/types/database.ts';

/**
 * A database source that the Worker storage layer can read from and that can run raw SQL. query runs the SQL of the
 * sql tool, within the limits of the source.
 */
export type Source = Database & { query(sql: string): Promise<Record<string, unknown>[]> };

/** How long a query of the sql tool may run, and how many bytes its result may take on the way to the MCP server. */
export type QueryLimits = { timeoutMs: number; maxBytes: number };

export type D1Response<T> = { success: boolean; errors?: { message: string }[]; result?: { results: T[] }[] };
