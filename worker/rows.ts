import { validate, type Ledger } from '../src/ledger.ts';

export type LedgerRow = { revision: number; rhythm: string; chart: string; include_debt_return: number; milestone_step: number };
export type AssetRow = { id: string; position: number; name: string; kind: string; availability: string | null; closed_on: string | null; color: string | null;
  interest_method: string | null; debit_day: number | null; };
export type MeasurementRow = { asset_id: string; date: string; cents: number };
export type ContributionRow = { asset_id: string; from_date: string; to_date: string; cents: number };
export type LoanTermRow = { asset_id: string; from_date: string; rate: number; payment_cents: number };
export type NoteRow = { date: string; text: string };
export type GoalRow = { id: string; position: number; name: string; cents: number };
export type GoalAssetRow = { goal_id: string; asset_id: string; position: number };

export type Rows = {
  ledger: Omit<LedgerRow, 'revision'>;
  assets: AssetRow[];
  measurements: MeasurementRow[];
  contributions: ContributionRow[];
  loanTerms: LoanTermRow[];
  notes: NoteRow[];
  goals: GoalRow[];
  goalAssets: GoalAssetRow[];
};

/** Converts a ledger into rows per table; the order of assets and goals goes into position. */
export function toRows(data: Ledger): Rows {
  const { rhythm, chart, includeDebtReturn, milestoneStep, goals } = data.preferences;
  return {
    ledger: { rhythm, chart, include_debt_return: includeDebtReturn ? 1 : 0, milestone_step: milestoneStep },
    assets: data.assets.map((asset, position) => ({
      id: asset.id, position, name: asset.name, kind: asset.kind,
      availability: asset.availability ?? null, closed_on: asset.closedOn ?? null, color: asset.color ?? null,
      interest_method: asset.loan?.method ?? null, debit_day: asset.loan?.debitDay ?? null,
    })),
    measurements: data.measurements.map(row => ({ asset_id: row.assetId, date: row.date, cents: row.cents })),
    contributions: data.contributions.map(row => ({ asset_id: row.assetId, from_date: row.from, to_date: row.to, cents: row.cents })),
    loanTerms: data.assets.flatMap(asset => (asset.loan?.terms ?? [])
      .map(term => ({ asset_id: asset.id, from_date: term.from, rate: term.rate, payment_cents: term.payment }))),
    notes: data.notes.map(({ date, text }) => ({ date, text })),
    goals: goals.map((goal, position) => ({ id: goal.id, position, name: goal.name, cents: goal.cents })),
    goalAssets: goals.flatMap(goal => goal.assetIds.map((assetId, position) => ({ goal_id: goal.id, asset_id: assetId, position }))),
  };
}

/** Rebuilds the ledger from the rows and validates it with the same rules as the app. */
export function fromRows(rows: Rows): Ledger {
  const byPosition = <T extends { position: number }>(list: T[]) => [...list].sort((a, b) => a.position - b.position);
  const assetsByGoal = new Map<string, GoalAssetRow[]>();
  for (const row of rows.goalAssets) {
    const list = assetsByGoal.get(row.goal_id);
    if (list) { list.push(row); } else { assetsByGoal.set(row.goal_id, [row]); }
  }
  const termsByAsset = new Map<string, LoanTermRow[]>();
  for (const row of rows.loanTerms) {
    const list = termsByAsset.get(row.asset_id);
    if (list) { list.push(row); } else { termsByAsset.set(row.asset_id, [row]); }
  }
  return validate({
    assets: byPosition(rows.assets).map(row => ({
      id: row.id, name: row.name, kind: row.kind,
      ...(row.availability ? { availability: row.availability } : {}),
      ...(row.closed_on ? { closedOn: row.closed_on } : {}),
      ...(row.color ? { color: row.color } : {}),
      ...(row.interest_method !== null ? { loan: {
        method: row.interest_method, debitDay: row.debit_day,
        terms: [...termsByAsset.get(row.id) ?? []].sort((a, b) => a.from_date.localeCompare(b.from_date))
          .map(term => ({ from: term.from_date, rate: term.rate, payment: term.payment_cents })),
      } } : {}),
    })),
    measurements: rows.measurements.map(row => ({ assetId: row.asset_id, date: row.date, cents: row.cents })),
    contributions: rows.contributions.map(row => ({ assetId: row.asset_id, from: row.from_date, to: row.to_date, cents: row.cents })),
    notes: rows.notes.map(({ date, text }) => ({ date, text })),
    preferences: {
      rhythm: rows.ledger.rhythm, chart: rows.ledger.chart,
      includeDebtReturn: rows.ledger.include_debt_return === 1, milestoneStep: rows.ledger.milestone_step,
      goals: byPosition(rows.goals).map(goal => ({
        id: goal.id, name: goal.name, cents: goal.cents,
        assetIds: byPosition(assetsByGoal.get(goal.id) ?? []).map(row => row.asset_id),
      })),
    },
  });
}
