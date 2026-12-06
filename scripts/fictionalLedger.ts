// Fictional ledgers of a chosen size for the benchmarks in scripts/.
import { validate } from '../src/ledger/validate.ts';
import type { Asset, Contribution, Kind, Ledger, Measurement } from '../src/types/ledger.ts';

const kindCycle: Kind[] = ['investment', 'savings', 'investment', 'debt', 'property', 'mortgage', 'savings', 'other', 'investment', 'savings'];

/** A valid ledger with the given number of posts, each measured once a week, with weekly contributions on investments. */
export function weeklyLedger(assetCount: number, weeks: number): Ledger {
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
