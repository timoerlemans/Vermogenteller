/** The part of the D1 API that the storage uses; in tests node:sqlite fills this role. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface Database {
  prepare(sql: string): Statement;
  /** Runs the statements in one transaction and returns the rows of each; a batch of reads sees one snapshot. */
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>;
}
