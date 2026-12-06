// Times overviewOf on fictional ledgers with weekly balances, to make the cost of long series visible (issue #119).
// Run with: npm run bench:overview. To compare with an earlier version, check out its src/ (git checkout <ref> -- src) and run it again.
import { performance } from 'node:perf_hooks';
import { overviewOf } from '../src/overviewData.ts';
import { weeklyLedger } from './fictionalLedger.ts';

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const scenarios = [[5, 52], [10, 156], [20, 260]] as const;
const runs = Number(process.env.RUNS ?? 9);
const rows = scenarios.map(([assetCount, weeks]) => {
  const data = weeklyLedger(assetCount, weeks);
  const date = data.measurements.reduce((last, row) => row.date > last ? row.date : last, '');
  // A cold run gets a copy of the measurement list, as after a change, so nothing derived from the list is reused.
  const run = (cold: boolean) => {
    const ledger = cold ? { ...data, measurements: [...data.measurements] } : data;
    const begin = performance.now();
    overviewOf(ledger, date, { range: 'all', debtRange: 'all' });
    return performance.now() - begin;
  };
  run(false);
  const time = (cold: boolean) => Math.round(median(Array.from({ length: runs }, () => run(cold))) * 10) / 10;
  return {
    scenario: `${assetCount} posten × ${weeks} weken`, measurements: data.measurements.length,
    kB: Math.round(JSON.stringify(data).length / 1000), 'ms koud': time(true), 'ms warm': time(false),
  };
});
console.table(rows);
