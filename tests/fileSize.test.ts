import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blank, maxSaveBytes } from '../src/ledger/model.ts';
import { validate } from '../src/ledger/validate.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { csv } from '../src/backup/csv.ts';
import { decrypt, encrypt } from '../src/backup/crypto.ts';
import { fileSizeError, maxBackupBytes, maxCsvBytes, readImport } from '../src/backup/files.ts';
import { parseCsv } from '../src/backup/csv.ts';

const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

/**
 * The largest ledger the server stores, built to blow up the most in a CSV export: one asset with a name of 200 quotes,
 * the longest name validate allows,
 * which each double in a CSV cell, and every column filled, repeated on every row.
 */
function largestLedger(): Ledger {
  const start = Date.UTC(1950, 0, 1);
  const build = (count: number) => {
    const rows = Array.from({ length: count }, (_, index) => ({
      assetId: 'a', date: new Date(start + index * 864e5).toISOString().slice(0, 10), cents: index === count - 1 ? 0 : -999_999_999_999,
    }));
    return validate({ ...blank(), measurements: rows,
      assets: [{ id: 'a', name: '"'.repeat(200), kind: 'investment', availability: 'convertible', closedOn: rows.at(-1)!.date, color: '#123456' }] });
  };
  // The body the app sends holds the ledger id and the revision besides the data.
  const size = (ledger: Ledger) => bytes(JSON.stringify({ ledger: crypto.randomUUID(), expected: 1_000_000, data: ledger }));
  let count = 1;
  while (size(build(count * 2)) <= maxSaveBytes) {
    count *= 2;
  }
  for (let step = count / 2; step >= 1; step /= 2) {
    if (size(build(count + step)) <= maxSaveBytes) {
      count += step;
    }
  }
  assert.ok(size(build(count + 1)) > maxSaveBytes);
  return build(count);
}

test('de grootste administratie die de server bewaart, past als CSV en als back-up onder de bestandsgrens en wordt weer ingelezen', async () => {
  const ledger = largestLedger();
  const exported = csv(ledger);
  assert.ok(bytes(exported) <= maxCsvBytes, `${bytes(exported)} bytes CSV`);
  assert.equal(fileSizeError(bytes(exported), 'csv'), undefined);
  const imported = parseCsv(exported, blank());
  assert.deepEqual([imported.assets, imported.measurements], [ledger.assets, ledger.measurements]);
  assert.throws(() => validate({ ...ledger, assets: [{ ...ledger.assets[0], name: '"'.repeat(201) }] }));
  const password = 'een lang wachtwoord';
  const backup = await encrypt(ledger, password);
  assert.ok(bytes(backup) <= maxBackupBytes, `${bytes(backup)} bytes back-up`);
  assert.equal(fileSizeError(bytes(backup), 'backup'), undefined);
  assert.deepEqual(await decrypt(backup, password), ledger);
});

test('een bestand boven de grens wordt geweigerd voordat het wordt ingelezen', () => {
  assert.equal(fileSizeError(maxCsvBytes, 'csv'), undefined);
  assert.equal(fileSizeError(12_345_678, 'csv'), 'Dit bestand is 12,3 MB, te groot voor een CSV-export van Vermogenteller (hoogstens 10 MB). Kies een ander bestand.');
  assert.equal(fileSizeError(maxBackupBytes, 'backup'), undefined);
  assert.match(fileSizeError(maxBackupBytes + 1, 'backup')!, /te groot voor een back-up .*hoogstens 1,5 MB/);
});

test('een te groot bestand wordt niet gelezen, een bestand op de grens wel', async () => {
  let read = 0;
  const file = (size: number) => ({ size, text: async () => { read += 1; return 'inhoud'; } });
  await assert.rejects(readImport(file(maxCsvBytes + 1), 'csv'), /te groot/);
  await assert.rejects(readImport(file(maxBackupBytes + 1), 'backup'), /te groot/);
  assert.equal(read, 0);
  assert.equal(await readImport(file(maxBackupBytes), 'backup'), 'inhoud');
  assert.equal(read, 1);
});
