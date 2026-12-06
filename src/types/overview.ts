import type { ChartSeries, DebtSeries, OverviewRange } from '../overviewData.ts';
import type { Kind } from './ledger.ts';

export type Month = { month: string; contribution: number | null; gain: number | null };

/** What the overview page lets the user choose; the debt chart has its own period, which defaults to that of the other charts. */
export type OverviewChoices = {
  range: OverviewRange; debtRange?: OverviewRange; trendAssetId?: string; series?: ChartSeries; debtSeries?: DebtSeries;
};

export type ChartRow = { key: string; label: string; value: string };

/** One asset in the month-end close: its balance, the shown amount, and the change, contribution and return in the month. */
type StatementRow = {
  id: string; name: string; kind: Kind; color?: string; debt: boolean; closed: boolean; balance: number; previous: number | null;
  shown: number; change: number | null; contribution: number | null; gain: number | null;
};

/** The month-end close of a month, as of its reference date. */
export type MonthStatement = {
  month: string; date: string; rows: StatementRow[];
  totals: {
    assets: number; debts: number; total: number; change: number | null; repaid: number | null;
    contribution: number | null; gain: number | null;
  };
};
