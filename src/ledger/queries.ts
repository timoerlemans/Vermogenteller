import { err, ok } from '../domain/result.ts';
import { defaultAvailability, isDebt } from './model.ts';
import type { Asset, Ledger, Measurement } from '../types/ledger.ts';
import type { LedgerProblem } from '../types/problems.ts';
import type { Result } from '../types/result.ts';

export function noteOn(data: Ledger, date: string) {
  return data.notes.find(row => row.date === date)?.text ?? '';
}

// Sorted histories per measurement list. A ledger is never changed in place: every change makes a new list.
const histories = new WeakMap<readonly Measurement[], Map<string, readonly Measurement[]>>();
const noHistory: readonly Measurement[] = Object.freeze([]);

/** The measurements of a post, oldest first. The list is shared between callers, so it is frozen. */
export function history(data: Ledger, assetId: string): readonly Measurement[] {
  let byAsset = histories.get(data.measurements);
  if (!byAsset) {
    const grouped = new Map<string, Measurement[]>();
    for (const row of data.measurements) {
      const rows = grouped.get(row.assetId);
      if (rows) { rows.push(row); } else { grouped.set(row.assetId, [row]); }
    }
    byAsset = new Map([...grouped].map(([id, rows]) => [id, Object.freeze(rows.sort((x, y) => x.date.localeCompare(y.date)))]));
    histories.set(data.measurements, byAsset);
  }
  return byAsset.get(assetId) ?? noHistory;
}

/** The last measurement on or before the date, found by binary search in a history. */
export function latestOn(points: readonly Measurement[], date: string) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle].date <= date) { low = middle + 1; } else { high = middle; }
  }
  return low ? points[low - 1] : undefined;
}

export function activeOn(asset: Asset, date: string) {
  return !asset.closedOn || asset.closedOn > date;
}

export function snapshot(data: Ledger, date: string, selected?: string[]) {
  const rows = data.assets.flatMap(asset => {
    if (!activeOn(asset, date) || (selected && !selected.includes(asset.id))) { return []; }
    const point = latestOn(history(data, asset.id), date);
    return point ? [{ ...asset, ...point }] : [];
  });
  const assets = rows.filter(row => !isDebt(row.kind)).reduce((sum, row) => sum + row.cents, 0);
  const debts = rows.filter(row => isDebt(row.kind)).reduce((sum, row) => sum + row.cents, 0);
  // The debts split into the mortgage and all other debts, which add up to debts.
  const mortgageRows = rows.filter(row => row.kind === 'mortgage');
  const otherDebtRows = rows.filter(row => isDebt(row.kind) && row.kind !== 'mortgage');
  const mortgage = mortgageRows.reduce((sum, row) => sum + row.cents, 0);
  const liquidRows = rows.filter(row => !isDebt(row.kind) && (row.availability ?? defaultAvailability(row.kind)) !== 'locked');
  const directRows = liquidRows.filter(row => (row.availability ?? defaultAvailability(row.kind)) === 'direct');
  return {
    rows, assets, debts, total: assets - debts, liquidRows, directRows,
    mortgage, otherDebts: debts - mortgage, mortgageRows, otherDebtRows,
    liquid: liquidRows.reduce((sum, row) => sum + row.cents, 0),
    direct: directRows.reduce((sum, row) => sum + row.cents, 0),
  };
}

export function find(data: Ledger, assetId: string): Result<Asset, LedgerProblem> {
  const asset = data.assets.find(row => row.id === assetId);
  return asset ? ok(asset) : err({ code: 'assetMissing' });
}

/** What deleting an asset removes with it; an asset that no longer exists removes nothing. */
export function deleteImpact(data: Ledger, assetId: string) {
  const goals = data.preferences.goals.filter(goal => goal.assetIds.includes(assetId));
  return {
    measurements: data.measurements.filter(row => row.assetId === assetId).length,
    contributions: data.contributions.filter(row => row.assetId === assetId).length,
    goals: goals.filter(goal => goal.assetIds.length > 1).map(goal => goal.name),
    dropped: goals.filter(goal => goal.assetIds.length === 1).map(goal => goal.name),
  };
}
