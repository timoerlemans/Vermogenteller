import type { ChartSeries, DebtSeries, OverviewRange } from '../overviewData.ts';

export type Month = { month: string; contribution: number | null; gain: number | null };

/** What the overview page lets the user choose; the debt chart has its own period, which defaults to that of the other charts. */
export type OverviewChoices = {
  range: OverviewRange; debtRange?: OverviewRange; trendAssetId?: string; series?: ChartSeries; debtSeries?: DebtSeries;
};

export type ChartRow = { key: string; label: string; value: string };
