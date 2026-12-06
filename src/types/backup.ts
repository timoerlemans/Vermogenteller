import type { Ledger } from './ledger.ts';

export type ImportFormat = 'csv' | 'backup';

/** What a chosen file holds: a CSV is read again on top of each newer version, a decrypted backup stays as it is. */
export type RestoreSource = { csv: string } | { backup: Ledger };

/** Why a chosen file did not open, at the field the user can fix it in. */
export type RestoreFailure = { field: 'file' | 'password'; text: string };

/** The ledger a restore would save, with the changes to the current one that the user confirms. */
export type Proposal = { data: Ledger; changes: string[] };
