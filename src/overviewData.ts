import { previousMonth } from './domain/dates.ts';
import { monthShort } from './format.ts';
import { kinds } from './labels.ts';
import { isDebt, shownCents } from './ledger/model.ts';
import { activeOn, history, snapshot } from './ledger/queries.ts';
import { lifetimeReturn, monthlyReturns, netChange, returns } from './ledger/returns.ts';
import type { Kind, Ledger } from './types/ledger.ts';

const overviewRanges = [3, 6, 12, 36, 60, 'all'] as const;
export type OverviewRange = (typeof overviewRanges)[number];
/** Reads a stored chart period back, falling back to the given period for anything unknown. */
export function rangeOf(value: string | null, fallback: OverviewRange): OverviewRange {
  return overviewRanges.find(range => String(range) === value) ?? fallback;
}
/** The axis label of a date or month: the short month, with the year for periods of a year or longer, like "jan '24". */
export function chartLabel(date: string, range: OverviewRange) {
  const month = monthShort(date);
  return range !== 3 && range !== 6 ? month + " '" + date.slice(2, 4) : month;
}
/** The values the wealth chart can show; each is a field of every point in `overviewOf(...).wealth.points`. */
export const chartSeriesKeys = ['total', 'liquid', 'direct', 'investments'] as const;
export type ChartSeries = (typeof chartSeriesKeys)[number];
/** Reads a stored series choice back, falling back to total wealth for anything unknown. */
export function chartSeriesOf(value: string | null): ChartSeries {
  return chartSeriesKeys.find(key => key === value) ?? 'total';
}
export const debtSeriesKeys = ['debt', 'loans', 'mortgage'] as const;
export type DebtSeries = (typeof debtSeriesKeys)[number];
/** Reads a stored debt series choice back, falling back to all debts for anything unknown. */
export function debtSeriesOf(value: string | null): DebtSeries {
  return debtSeriesKeys.find(key => key === value) ?? 'debt';
}
type Month = { month: string; contribution: number | null; gain: number | null };

function firstDate(date: string, range: OverviewRange, dates: string[]) {
  if (range === 'all') { return dates[0] ?? date; }
  const first = new Date(date.slice(0, 7) + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() - (range - 1));
  return first.toISOString().slice(0, 10);
}

function monthlySeries(data: Ledger, from: string, date: string): Month[] {
  const firstMonth = from.slice(0, 7);
  const lastMonth = date.slice(0, 7);
  const values = new Map(monthlyReturns(data, date)
    .filter(row => row.month >= firstMonth)
    .map(row => [row.month, row]));
  if (!values.size) { return []; }

  const cursor = new Date(firstMonth + '-01T00:00:00Z');
  const end = new Date(lastMonth + '-01T00:00:00Z');
  const months: Month[] = [];
  while (cursor <= end) {
    const month = cursor.toISOString().slice(0, 7);
    months.push(values.get(month) ?? { month, contribution: null, gain: null });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

/** A share as a percentage with one decimal. */
function percent(part: number, whole: number) {
  return Math.round(part / whole * 1000) / 10;
}

function peakDebtThrough(data: Ledger, assetIds: readonly string[], date: string) {
  const changes = new Map<string, number>();
  for (const id of assetIds) {
    let previous = 0;
    for (const point of history(data, id)) {
      if (point.date > date) { break; }
      changes.set(point.date, (changes.get(point.date) ?? 0) + point.cents - previous);
      previous = point.cents;
    }
  }
  let debt = 0;
  let peak = 0;
  for (const day of [...changes.keys()].sort()) {
    debt += changes.get(day)!;
    peak = Math.max(peak, debt);
  }
  return peak;
}

/** The first balance date of the posts of the given kinds, up to the given date. */
function firstBalance(data: Ledger, include: (kind: Kind) => boolean, date: string) {
  const ids = new Set(data.assets.filter(asset => include(asset.kind)).map(asset => asset.id));
  return data.measurements.filter(row => ids.has(row.assetId) && row.date <= date).map(row => row.date).sort()[0];
}

/** A snapshot per date, computed once for every chart, the comparison and the milestones of one overview. */
function snapshots(data: Ledger) {
  const known = new Map<string, ReturnType<typeof snapshot>>();
  return (date: string) => {
    let values = known.get(date);
    if (!values) {
      values = snapshot(data, date);
      known.set(date, values);
    }
    return values;
  };
}

/** What the overview page lets the user choose; the debt chart has its own period, which defaults to that of the other charts. */
export type OverviewChoices = {
  range: OverviewRange; debtRange?: OverviewRange; trendAssetId?: string; series?: ChartSeries; debtSeries?: DebtSeries;
};

/**
 * Everything the overview page shows, for the given choices and ready to render: chart points with their axis labels,
 * the debt series that can actually be shown, the month statement, the insights, goals with their bar values, and
 * balances with the sign they are shown with.
 */
export function overviewOf(data: Ledger, date: string, choices: OverviewChoices) {
  const { range, debtRange = range, trendAssetId = '', series = 'total' } = choices;
  const at = snapshots(data);
  const dates = [...new Set(data.measurements.map(row => row.date).filter(point => point <= date))].sort();
  const from = firstDate(date, range, dates);
  const debtFrom = firstDate(date, debtRange, dates);
  const current = at(date);
  const boundary = previousMonth(date);
  const hasComparison = dates.some(point => point <= boundary) && dates.some(point => point > boundary);
  const delta = hasComparison ? current.total - at(boundary).total : null;
  // Lists of balances carry shown, the amount with the sign the page shows; chart points stay positive, since a debt
  // chart plots the outstanding amount and its change, and netChange keeps its own rule for what counts as an improvement.
  const withShown = <T extends { kind: Kind; cents: number }>(rows: T[]) => rows.map(row => ({ ...row, shown: shownCents(row.kind, row.cents) }));
  const outstanding = <T extends { cents: number }>(rows: T[]) => rows.map(row => ({ ...row, shown: row.cents }));

  const byKind = new Map<Kind, number>();
  for (const row of current.rows) {
    if (!isDebt(row.kind) && row.cents > 0) { byKind.set(row.kind, (byKind.get(row.kind) ?? 0) + row.cents); }
  }
  const grouped = [...byKind].map(([kind, value]) => ({ kind, name: kinds[kind], value }))
    .sort((a, b) => b.value - a.value);
  const splitTotal = grouped.reduce((sum, row) => sum + row.value, 0);

  const chart = dates.filter(point => point >= from).map(point => {
    const values = at(point);
    const investments = values.rows.filter(row => row.kind === 'investment').reduce((sum, row) => sum + row.cents, 0);
    const amounts: Record<ChartSeries, number> = { total: values.total, liquid: values.liquid, direct: values.direct, investments };
    return { date: point, label: chartLabel(point, range), ...amounts };
  });
  // Each debt series starts at the first balance of its own posts, so a mortgage taken out later does not start at zero.
  // Both together starts once loans and mortgage both have a balance, so the mortgage does not show as a jump from the loans alone.
  const loansStart = firstBalance(data, kind => kind === 'debt', date);
  const mortgageStart = firstBalance(data, kind => kind === 'mortgage', date);
  const debtStart: Record<DebtSeries, string | undefined> = {
    debt: loansStart && mortgageStart ? (loansStart > mortgageStart ? loansStart : mortgageStart) : loansStart ?? mortgageStart,
    loans: loansStart,
    mortgage: mortgageStart,
  };
  const debtChart = dates.filter(point => point >= debtFrom).map(point => {
    const values = at(point);
    const mortgage = values.rows.filter(row => row.kind === 'mortgage').reduce((sum, row) => sum + row.cents, 0);
    const amounts: Record<DebtSeries, number> = { debt: values.debts, loans: values.debts - mortgage, mortgage };
    const debts = Object.fromEntries(debtSeriesKeys.map(key => [key, debtStart[key] !== undefined && point >= debtStart[key] ? amounts[key] : null])) as Record<DebtSeries, number | null>;
    return { date: point, label: chartLabel(point, debtRange), ...debts };
  });
  const hasLoansAndMortgage = data.assets.some(row => row.kind === 'debt') && data.assets.some(row => row.kind === 'mortgage');
  // The choice between loans and mortgage only exists when there are both; otherwise the chart shows all debts.
  const debtSeries: DebtSeries = hasLoansAndMortgage ? choices.debtSeries ?? 'debt' : 'debt';
  const debtPoints = debtChart.filter(row => row[debtSeries] !== null);
  const debtFirst = debtPoints[0];
  const debtLast = debtPoints.at(-1);
  const selectedAsset = data.assets.find(row => row.id === trendAssetId) ?? data.assets[0];
  const assetChart = selectedAsset ? history(data, selectedAsset.id)
    .filter(row => row.date >= from && row.date <= date)
    .map(row => ({ date: row.date, label: chartLabel(row.date, range), balance: row.cents })) : [];

  const goals = data.preferences.goals.map(goal => {
    const assets = data.assets.filter(row => goal.assetIds.includes(row.id));
    const assetNames = assets.map(row => row.name);
    const balance = snapshot(data, date, goal.assetIds);
    const detail = { id: goal.id, name: goal.name, cents: goal.cents, assetNames };
    if (goal.cents === 0) {
      const known = assets.every(asset => !activeOn(asset, date) || balance.rows.some(row => row.id === asset.id));
      const remaining = known ? balance.debts : null;
      const peak = peakDebtThrough(data, goal.assetIds, date);
      const repaid = remaining === null ? null : Math.max(0, peak - remaining);
      const pct = remaining === null ? null : remaining === 0 ? 100 : Math.min(99.9, percent(peak - remaining, peak));
      return { ...detail, kind: 'debt-free' as const, value: remaining, remaining, pct, peak, repaid };
    }
    const value = balance.total;
    const pct = percent(value, goal.cents);
    // The bar stays between empty and full; the percentage next to it may go below zero or beyond a hundred.
    return { ...detail, kind: 'savings' as const, value, pct, bar: Math.min(100, Math.max(pct, 0)), remaining: Math.max(0, goal.cents - value) };
  });

  const hasStand = dates.length > 0;
  const month = lastCompleteMonth(data, date);
  const lifetime = lifetimeReturn(data, date);
  const marks = milestones(data, date, at);
  const versus = (now: number | null, before: number | null | undefined) =>
    now === null || before === undefined || before === null ? null : now - before;
  const monthly = monthlySeries(data, from, date).map(row => ({ ...row, label: chartLabel(row.month, range) }));

  return {
    hasStand, delta, grouped, splitTotal, goals,
    current: {
      ...current, rows: withShown(current.rows), liquidRows: withShown(current.liquidRows), directRows: withShown(current.directRows),
      // The debt cards show the outstanding amount, so their rows do too.
      debtRows: outstanding([...current.mortgageRows, ...current.otherDebtRows]),
      mortgageRows: outstanding(current.mortgageRows), otherDebtRows: outstanding(current.otherDebtRows),
    },
    note: data.notes.findLast(row => row.date <= date && row.date > boundary) ?? null,
    insights: hasStand && (month.contribution !== null || lifetime || marks) ? {
      month: { ...month, change: { contribution: versus(month.contribution, month.previous?.contribution), gain: versus(month.gain, month.previous?.gain) } },
      lifetime, milestones: marks && { ...marks, bar: Math.max(0, marks.next.pct) },
    } : null,
    wealth: { series, points: chart },
    debt: data.assets.some(row => isDebt(row.kind)) ? {
      series: debtSeries, choosable: hasLoansAndMortgage, points: debtPoints,
      change: debtFirst && debtLast && debtPoints.length > 1 ? { from: debtFirst.date, cents: debtLast[debtSeries]! - debtFirst[debtSeries]! } : null,
    } : null,
    asset: { selected: selectedAsset, points: assetChart },
    statement: monthStatement(data, lastCompleteMonthEnd(date)),
    contributions: data.assets.some(row => row.kind === 'investment') || data.contributions.length > 0
      ? { monthly, periods: returns(data, date).reverse() } : null,
  };
}

export type OverviewModel = ReturnType<typeof overviewOf>;

const sum = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) : null;

/** The last day of the most recent month that has fully passed on the given date. */
export function lastCompleteMonthEnd(date: string) {
  const next = new Date(date + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCMonth() === new Date(date + 'T00:00:00Z').getUTCMonth() ? previousMonth(date) : date;
}

/** Month-end close: per asset the balance on the reference date, the change from the previous month, and this month's contributions and return. */
export function monthStatement(data: Ledger, date: string) {
  const month = date.slice(0, 7);
  const now = snapshot(data, date);
  const before = snapshot(data, previousMonth(date));
  const periods = returns(data, date).filter(row => row.to.slice(0, 7) === month);
  const rows = data.assets.flatMap(asset => {
    const closed = !!asset.closedOn && asset.closedOn.slice(0, 7) === month && asset.closedOn <= date;
    const current = now.rows.find(row => row.id === asset.id);
    if (!current && !closed) { return []; }
    const balance = current?.cents ?? 0;
    const previous = before.rows.find(row => row.id === asset.id)?.cents ?? null;
    const own = periods.filter(row => row.assetId === asset.id);
    const complete = own.length > 0 && own.every(row => row.contribution !== null);
    return [{
      id: asset.id, name: asset.name, kind: asset.kind, color: asset.color, debt: isDebt(asset.kind), closed, balance, previous,
      shown: shownCents(asset.kind, balance),
      change: previous === null ? null : netChange(asset, previous, balance),
      contribution: complete ? sum(own.map(row => row.contribution!)) : null,
      gain: complete ? sum(own.map(row => row.gain!)) : null,
    }];
  });
  const counted = rows.filter(row => !row.debt || data.preferences.includeDebtReturn);
  const debtChanges = rows.filter(row => row.debt && row.change !== null).map(row => row.change!);
  return {
    month, date, rows,
    totals: {
      assets: now.assets, debts: now.debts, total: now.total,
      change: before.rows.length ? now.total - before.total : null,
      repaid: sum(debtChanges),
      contribution: sum(counted.flatMap(row => row.contribution ?? [])),
      gain: sum(counted.flatMap(row => row.gain ?? [])),
    },
  };
}

export type MonthStatement = ReturnType<typeof monthStatement>;

/**
 * Net worth milestones: every multiple of the step above the first balance, with the first reference date on which it
 * was reached. at gives the snapshot of a date, so an overview can share the ones it already computed.
 */
export function milestones(data: Ledger, date: string, at = (point: string) => snapshot(data, point)) {
  const step = data.preferences.milestoneStep;
  const dates = [...new Set(data.measurements.map(row => row.date).filter(point => point <= date))].sort();
  if (!step || !dates.length) { return null; }
  const series = dates.map(point => ({ date: point, total: at(point).total }));
  const start = series[0].total;
  const reached: { cents: number; date: string }[] = [];
  let level = (Math.floor(start / step) + 1) * step;
  for (const point of series) {
    while (point.total >= level) {
      reached.push({ cents: level, date: point.date });
      level += step;
    }
  }
  const current = series.at(-1)!.total;
  const next = (Math.floor(current / step) + 1) * step;
  return {
    step, start, reached,
    next: { cents: next, remaining: next - current, pct: Math.round((current - (next - step)) / step * 100) },
  };
}

/** Contribution and return of the most recent complete month, compared with the month before. */
export function lastCompleteMonth(data: Ledger, date: string) {
  date = lastCompleteMonthEnd(date);
  const rows = monthlyReturns(data, date);
  const month = date.slice(0, 7);
  const current = rows.find(row => row.month === month);
  const before = rows.find(row => row.month === previousMonth(date).slice(0, 7));
  return {
    month, contribution: current?.contribution ?? null, gain: current?.gain ?? null,
    previous: before ? { month: before.month, contribution: before.contribution, gain: before.gain } : null,
  };
}
