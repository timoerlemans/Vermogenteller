// Restore and import: reading a chosen backup or CSV, the ledger it would give on top of the current one, and the
// changes the user confirms. Saving the result, and what the app does after it, is up to the caller.
import type { Ledger } from './types/ledger.ts';
import { errorMessage } from './messages.ts';
import type { ImportFormat, Proposal, RestoreFailure, RestoreSource } from './types/backup.ts';
import { BackupPasswordError, decrypt } from './backup/crypto.ts';
import { parseCsv } from './backup/csv.ts';
import { changes } from './backup/diff.ts';
import { readImport } from './backup/files.ts';

/**
 * Reads a chosen file: decrypts a backup with the password, or checks a CSV against the current ledger, so a CSV
 * that does not fit is reported at the file field. A failure says at which field to fix it.
 */
export async function readSource(file: Pick<File, 'size' | 'text'>, format: ImportFormat, password: string, current: Ledger)
  : Promise<{ source: RestoreSource } | { failure: RestoreFailure }> {
  try {
    const text = await readImport(file, format);
    if (format === 'csv') {
      parseCsv(text, current);
      return { source: { csv: text } };
    }
    return { source: { backup: await decrypt(text, password) } };
  } catch (error) {
    return { failure: { field: error instanceof BackupPasswordError ? 'password' : 'file', text: errorMessage(error) } };
  }
}

/**
 * The proposal of a source on top of the current ledger. A CSV keeps the current notes, preferences and goals, so it
 * is read again for every newer version, and may no longer fit; the error says why.
 */
export function prepare(source: RestoreSource, current: Ledger): { proposal: Proposal } | { error: string } {
  let data: Ledger;
  try { data = 'backup' in source ? source.backup : parseCsv(source.csv, current); }
  catch (error) { return { error: errorMessage(error) }; }
  return { proposal: { data, changes: changes(current, data) } };
}
