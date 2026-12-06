import type { Database, Statement } from '../worker/types/database.ts';

/** A statement that remembers its SQL and bound values, so a batch can run it later. */
export type BoundStatement = Statement & { sql: string; values: unknown[] };

export type Execute = <T>(sql: string, values: unknown[]) => Promise<T[]>;

export type Batch = Database['batch'];
