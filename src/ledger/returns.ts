import { previousMonth } from '../domain/dates.ts';
import { isDebt } from './model.ts';
import { history } from './queries.ts';
import type { Asset, Ledger } from '../types/ledger.ts';

// Investments always show their return; other assets only after their first recorded contribution.
function tracked(data: Ledger, asset: Asset) {
  return asset.kind === 'investment' || data.contributions.some(row => row.assetId === asset.id);
}

/** Change in value from the net worth perspective: a falling debt is an increase. */
export function netChange(asset: Asset, from: number, to: number) {
  return isDebt(asset.kind) ? from - to : to - from;
}

export function returns(data: Ledger, through = '9999-12-31') {
  return data.assets.filter(row => tracked(data, row)).flatMap(asset => {
    const points = history(data, asset.id);
    // Validation keeps the periods of a post apart, so one pointer over them, sorted, follows the points in date order.
    const periods = data.contributions.filter(row => row.assetId === asset.id && row.to <= through)
      .sort((a, b) => a.from.localeCompare(b.from));
    const byDate = new Map(points.map(row => [row.date, row]));
    let next = 0;
    return points.flatMap((end, index) => {
      if (!index || end.date > through) { return []; }
      while (next < periods.length && periods[next].to < end.date) { next += 1; }
      const period = periods[next];
      const known = period?.to === end.date ? period : undefined;
      if (!known && period && period.from < end.date) { return []; }
      const start = known ? byDate.get(known.from)! : points[index - 1];
      const delta = netChange(asset, start.cents, end.cents);
      return [{
        assetId: asset.id, name: asset.name, debt: isDebt(asset.kind), from: start.date, to: end.date, delta,
        contribution: known?.cents ?? null, gain: known ? delta - known.cents : null,
      }];
    });
  }).sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
}

/** Summed contributions and returns over all known periods, with the return as a percentage of the opening balance plus contributions. */
export function lifetimeReturn(data: Ledger, date: string, assetId?: string) {
  const rows = returns(data, date).filter(row => row.gain !== null &&
    (assetId ? row.assetId === assetId : data.preferences.includeDebtReturn || !row.debt));
  if (!rows.length) { return null; }
  let base = 0;
  const started = new Set<string>();
  for (const row of rows) {
    if (row.debt) { continue; }
    if (!started.has(row.assetId)) {
      started.add(row.assetId);
      base += history(data, row.assetId).find(point => point.date === row.from)!.cents;
    }
    base += row.contribution!;
  }
  const gain = rows.reduce((total, row) => total + row.gain!, 0);
  return {
    contribution: rows.reduce((total, row) => total + row.contribution!, 0),
    gain,
    pct: base > 0 ? Math.round(gain / base * 1000) / 10 : null,
  };
}

export function monthlyReturns(data: Ledger, through: string) {
  const rows = returns(data, through);
  const months = [...new Set(rows.map(row => row.to.slice(0, 7)))];
  const investments = data.assets
    .filter(asset => tracked(data, asset) && (data.preferences.includeDebtReturn || !isDebt(asset.kind)))
    .map(asset => ({
      ...asset,
      openedOn: asset.kind === 'investment' ? history(data, asset.id)[0].date
        : data.contributions.filter(row => row.assetId === asset.id).reduce((first, row) => row.from < first ? row.from : first, '9999-12-31'),
    }));
  return months.flatMap(month => {
    // A contribution on the starting reference date belongs to the previous interval.
    const boundary = previousMonth(month + '-01');
    const last = new Date(month + '-01T00:00:00Z');
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    const lastDay = last.toISOString().slice(0, 10);
    const end = lastDay < through ? lastDay : through;
    let gain = 0;
    let contribution = 0;
    let measured = false;
    for (const asset of investments) {
      let cursor = asset.openedOn > boundary ? asset.openedOn : boundary;
      const assetEnd = asset.closedOn && asset.closedOn < end ? asset.closedOn : end;
      if (cursor >= assetEnd) { continue; }
      for (const row of rows) {
        if (row.assetId !== asset.id || row.from !== cursor || row.to > assetEnd ||
            row.gain === null || row.contribution === null) { continue; }
        gain += row.gain;
        contribution += row.contribution;
        measured = true;
        cursor = row.to;
      }
      if (cursor < assetEnd) { return []; }
    }
    return measured ? [{ month, gain, contribution }] : [];
  });
}
