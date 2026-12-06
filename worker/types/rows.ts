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
