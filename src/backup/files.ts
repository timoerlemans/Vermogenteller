// The size limits of a file chosen for a restore or an import, checked before it is read.
import { megabytes } from '../format.ts';
import { maxSaveBytes } from '../ledger/model.ts';
import type { ImportFormat } from '../types/backup.ts';

/**
 * The largest file read for a restore, checked before reading it, so that a wrong or huge file cannot freeze the tab.
 * A backup of the largest ledger the server stores is its JSON encrypted and in base64, so 4/3 of maxSaveBytes plus
 * a small envelope; 1.5 MB leaves room for that. tests/fileSize.test.ts checks it with the largest such ledger.
 */
export const maxBackupBytes = 1.5 * maxSaveBytes;

/**
 * The largest CSV read for an import. A CSV repeats the name, id and details of an asset on every row, and doubles the
 * quotes in a name; since validate allows names of at most 200 characters, the export of the largest ledger can be
 * about nine times its JSON; 10 MB leaves room for that.
 */
export const maxCsvBytes = 10 * maxSaveBytes;

/** Why a file of size bytes is too large to read as a CSV or a backup, or undefined when it is not. */
export function fileSizeError(size: number, format: ImportFormat) {
  const max = format === 'csv' ? maxCsvBytes : maxBackupBytes;
  if (size <= max) { return undefined; }
  const what = format === 'csv' ? 'een CSV-export' : 'een back-up';
  return `Dit bestand is ${megabytes(size)}, te groot voor ${what} van Vermogenteller (hoogstens ${megabytes(max)}). Kies een ander bestand.`;
}

/** Reads a chosen file as text, after checking its size, so a file that is too large is never read. */
export function readImport(file: Pick<File, 'size' | 'text'>, format: ImportFormat) {
  const error = fileSizeError(file.size, format);
  if (error) { return Promise.reject(new Error(error)); }
  return file.text();
}
