// Measures what saving one changed balance costs in a local D1 run by Wrangler (Miniflare), for ledgers of four sizes
// (issue #113). The baseline is saveLedger, which replaces every row of the user; for comparison it also runs a targeted
// update of the one row, with the same revision check, as a prototype that the app does not use.
// Run with: npm run bench:save. RUNS sets the number of saves per scenario (default 9); the table shows medians.
import { performance } from 'node:perf_hooks';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { schema } from '../db/sqlite.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { check } from '../src/ledger/validate.ts';
import { saveLedger, userId } from '../worker/repository.ts';
import type { Database } from '../worker/types/database.ts';
import { weeklyLedger } from './fictionalLedger.ts';

type Meta = { rows_written?: number; rows_read?: number };

const runs = Number(process.env.RUNS ?? 9);
// The last scenario is the largest of npm run bench:overview. Its batch of about 6,300 statements is too large for the
// local proxy of getPlatformProxy (fetch failed), while the real D1 has no limit on the statements in a batch; the
// table then shows the error instead of numbers.
const scenarios = [[5, 52], [10, 156], [20, 156], [20, 260]] as const;

// An in-memory D1 of its own, so the measurement never touches the data of npm run dev:api.
const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false });
const d1 = proxy.env.DB;
await d1.batch(unstable_splitSqlQuery(schema()).map(statement => d1.prepare(statement)));

/** The statements, rows written and rows read of the batches since the last reset, as D1 reports them. */
const counted = { statements: 0, written: 0, read: 0 };
// The binding of Wrangler and the D1 interface of the repository describe the same calls with their own types.
const db: Database = {
  prepare: query => d1.prepare(query) as unknown as ReturnType<Database['prepare']>,
  batch: async statements => {
    const results = await d1.batch(statements as unknown as D1PreparedStatement[]);
    counted.statements += statements.length;
    for (const result of results) {
      const meta = result.meta as Meta;
      counted.written += meta.rows_written ?? 0;
      counted.read += meta.rows_read ?? 0;
    }
    return results;
  },
};

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** The ledger with the newest balance of the first post raised by step cents. */
function changed(data: Ledger, step: number): Ledger {
  const index = data.measurements.findLastIndex(row => row.assetId === 'post-0');
  return { ...data, measurements: data.measurements.map((row, at) => at === index ? { ...row, cents: row.cents + step } : row) };
}

/** The same change as one UPDATE, inside the revision check of saveLedger: the guard row, the row, and the revision. */
async function targeted(user: string, expected: number, data: Ledger, step: number) {
  const row = data.measurements.findLast(item => item.assetId === 'post-0')!;
  await db.batch([
    db.prepare('INSERT INTO revision_guard (user_id, ok) VALUES (?, COALESCE((SELECT revision FROM ledgers WHERE user_id = ?), 0) = ?)')
      .bind(user, user, expected),
    db.prepare('UPDATE measurements SET cents = ? WHERE user_id = ? AND asset_id = ? AND date = ?').bind(row.cents + step, user, row.assetId, row.date),
    db.prepare("UPDATE ledgers SET revision = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE user_id = ?").bind(expected + 1, user),
    db.prepare('DELETE FROM revision_guard WHERE user_id = ?').bind(user),
  ]);
}

/** Runs save runs times and returns the median time with the counts of one save, which must be the same every round. */
async function measure(save: (round: number) => Promise<void>) {
  const times: number[] = [];
  let counts: typeof counted | undefined;
  for (let round = 0; round < runs; round += 1) {
    Object.assign(counted, { statements: 0, written: 0, read: 0 });
    const begin = performance.now();
    await save(round);
    times.push(performance.now() - begin);
    if (counts && JSON.stringify(counts) !== JSON.stringify(counted)) {
      throw new Error(`De tellingen verschillen per ronde: ${JSON.stringify(counts)} en ${JSON.stringify(counted)}.`);
    }
    counts = { ...counted };
  }
  return { ms: Math.round(median(times) * 10) / 10, ...counts! };
}

/** The median time of the validation that saveLedger runs before it writes; the targeted prototype skips it. */
function checkTime(data: Ledger) {
  const times = Array.from({ length: runs }, (_, round) => {
    const value = changed(data, round + 1);
    const begin = performance.now();
    check(value);
    return performance.now() - begin;
  });
  return Math.round(median(times) * 10) / 10;
}

/** The prototype must refuse a stale revision the way saveLedger does, or its numbers say nothing. */
async function assertRefusesStale(user: string, stale: number, data: Ledger) {
  try {
    await targeted(user, stale, data, 1);
  } catch (error) {
    if (/CHECK constraint failed: ok = 1/.test(String(error))) {
      return;
    }
    throw error;
  }
  throw new Error('Het gerichte prototype accepteerde een verouderde revisie.');
}

const rows: Record<string, unknown>[] = [];
for (const [assetCount, weeks] of scenarios) {
  const data = weeklyLedger(assetCount, weeks);
  const scenario = `${assetCount} posten × ${weeks} weken`;
  const user = await userId(db, `bench-${assetCount}-${weeks}@example.nl`);
  const rowCount = 1 + data.assets.length + data.measurements.length + data.contributions.length + data.preferences.goals.length
    + data.preferences.goals.reduce((sum, goal) => sum + goal.assetIds.length, 0);
  const size = { scenario, rijen: rowCount, kB: Math.round(JSON.stringify(data).length / 1000) };
  let revision = 1;
  let full, update;
  try {
    await saveLedger(db, user, 0, data);
    full = await measure(async round => {
      await saveLedger(db, user, revision, changed(data, round + 1));
      revision += 1;
    });
    update = await measure(async round => {
      await targeted(user, revision, data, round + 1);
      revision += 1;
    });
    await assertRefusesStale(user, revision - 1, data);
  } catch (error) {
    rows.push({ ...size, fout: error instanceof Error ? error.message : String(error) });
    continue;
  }
  rows.push({
    ...size, 'volledig ms': full.ms, 'waarvan controle ms': checkTime(data), 'volledig statements': full.statements, 'volledig geschreven': full.written, 'volledig gelezen': full.read,
    'gericht ms': update.ms, 'gericht statements': update.statements, 'gericht geschreven': update.written, 'gericht gelezen': update.read,
  });
}
console.table(rows);
await proxy.dispose();
