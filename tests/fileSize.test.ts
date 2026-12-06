import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blank, maxLedgerBytes, validate, type Ledger } from '../src/ledger.ts';
import { csv, decrypt, encrypt, fileSizeError, maxBackupBytes, maxCsvBytes, parseCsv } from '../src/backup.ts';

const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

/**
 * The largest ledger the server stores, built to blow up the most in a CSV export: one asset with a name of 200 quotes,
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
  while (size(build(count * 2)) <= maxLedgerBytes) {
    count *= 2;
  }
  for (let step = count / 2; step >= 1; step /= 2) {
    if (size(build(count + step)) <= maxLedgerBytes) {
      count += step;
    }
  }
  assert.ok(size(build(count + 1)) > maxLedgerBytes);
  return build(count);
}

test('de grootste administratie die de server bewaart, past als CSV en als back-up onder de bestandsgrens en wordt weer ingelezen', async () => {
  const ledger = largestLedger();
  const exported = csv(ledger);
  assert.ok(bytes(exported) <= maxCsvBytes, `${bytes(exported)} bytes CSV`);
  assert.equal(fileSizeError(bytes(exported), 'csv'), undefined);
  assert.deepEqual(parseCsv(exported, ledger).measurements, ledger.measurements);
  const password = 'een lang wachtwoord';
  const backup = await encrypt(ledger, password);
  assert.ok(bytes(backup) <= maxBackupBytes, `${bytes(backup)} bytes back-up`);
  assert.equal(fileSizeError(bytes(backup), 'backup'), undefined);
  assert.deepEqual(await decrypt(backup, password), ledger);
});

test('een bestand boven de grens wordt geweigerd voordat het wordt ingelezen', () => {
  assert.equal(fileSizeError(maxCsvBytes, 'csv'), undefined);
  assert.match(fileSizeError(maxCsvBytes + 1, 'csv')!, /te groot.*10 MB/);
  assert.equal(fileSizeError(maxBackupBytes, 'backup'), undefined);
  assert.match(fileSizeError(maxBackupBytes + 1, 'backup')!, /te groot.*1,5 MB/);
});
