// Times overviewOf on fictional ledgers with weekly balances, to make the cost of long series visible (issue #119).
// Run with: npm run bench:overview. To compare with an earlier version, check out its src/ (git checkout <ref> -- src) and run it again.
import { performance } from 'node:perf_hooks';
import { validate } from '../src/ledger/validate.ts';
import type { Asset, Contribution, Kind, Ledger, Measurement } from '../src/types/ledger.ts';
import { overviewOf } from '../src/overviewData.ts';

const kindCycle: Kind[] = ['investment', 'savings', 'investment', 'debt', 'property', 'mortgage', 'savings', 'other', 'investment', 'savings'];

/** A valid ledger with the given number of posts, each measured once a week, with weekly contributions on investments. */
function weeklyLedger(assetCount: number, weeks: number): Ledger {
  const start = Date.UTC(2021, 0, 3);
  const dates = Array.from({ length: weeks }, (_, week) => new Date(start + week * 7 * 86_400_000).toISOString().slice(0, 10));
  const assets: Asset[] = [];
  const measurements: Measurement[] = [];
  const contributions: Contribution[] = [];
  for (let index = 0; index < assetCount; index += 1) {
    const kind = kindCycle[index % kindCycle.length];
    const id = 'post-' + index;
    // One in five posts closes before the end, so closed posts are part of the work.
    const closedOn = index % 5 === 4 ? dates[Math.floor(weeks * 0.8)] : undefined;
    assets.push({ id, name: 'Post ' + index, kind, ...(closedOn ? { closedOn } : {}) });
    let cents = 1_000_000 + index * 250_000;
    dates.forEach((date, week) => {
      if (closedOn && date > closedOn) { return; }
      const contribution = kind === 'investment' ? 5_000 : 0;
      // A closed post ends with a zero balance on its closing date.
      cents = date === closedOn ? 0 : Math.max(0, cents + contribution + ((week * 7919 + index * 104_729) % 20_000) - 9_000);
      measurements.push({ assetId: id, date, cents });
      if (week > 0 && kind === 'investment') {
        contributions.push({ assetId: id, from: dates[week - 1], to: date, cents: contribution });
      }
    });
  }
  return validate({
    assets, measurements, contributions, notes: [],
    preferences: {
      rhythm: 'week', chart: 'line', includeDebtReturn: true, milestoneStep: 1_000_000,
      goals: [{ id: 'goal', name: 'Buffer', cents: 50_000_000, assetIds: assets.slice(0, 3).map(row => row.id) }],
    },
  });
}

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
