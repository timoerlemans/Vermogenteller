import { isDate } from '../domain/dates.ts';
import { validCents } from '../domain/money.ts';
import { availabilityKeys, isColor, isDebt, kindKeys, maxRate, milestoneSteps } from './model.ts';
import { err, ok, ProblemError } from '../domain/result.ts';
import type { Asset, Availability, Contribution, Goal, Kind, Ledger, Loan, LoanTerm, Measurement, Note } from '../types/ledger.ts';
import type { LedgerViolation, RowLabel } from '../types/problems.ts';
import type { Result } from '../types/result.ts';

/** A clean copy of a stored loan, or null when it is invalid. Terms must be in ascending order. */
export function readLoan(value: unknown): Loan | null {
  if (typeof value !== 'object' || value === null) { return null; }
  const loan = value as Record<string, unknown>;
  if ((loan.method !== 'nominal' && loan.method !== 'effective') || !Number.isInteger(loan.debitDay) ||
      (loan.debitDay as number) < 0 || (loan.debitDay as number) > 31 || !Array.isArray(loan.terms) || !loan.terms.length) { return null; }
  const terms: LoanTerm[] = [];
  for (const term of loan.terms as unknown[]) {
    if (typeof term !== 'object' || term === null) { return null; }
    const { from, rate, payment } = term as Record<string, unknown>;
    if (!isDate(from) || from <= (terms.at(-1)?.from ?? '') || !Number.isInteger(rate) || (rate as number) < 0 || (rate as number) > maxRate ||
        !validCents(payment) || payment < 0) { return null; }
    terms.push({ from, rate: rate as number, payment });
  }
  return { method: loan.method, debitDay: loan.debitDay as number, terms };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
}

/** The name of a row, or its position from 1 when it has no usable name. */
function labelOf(row: Record<string, unknown>, index: number): RowLabel {
  return nonempty(row.name) ? { name: row.name } : { number: index + 1 };
}

/** Checks a stored or imported ledger and returns a clean copy, or the first rule it breaks and the row that breaks it. */
export function check(value: unknown): Result<Ledger, LedgerViolation> {
  if (!record(value) || !Array.isArray(value.assets) || !Array.isArray(value.measurements) ||
      !Array.isArray(value.contributions) || !record(value.preferences)) { return err({ rule: 'lists' }); }
  const data = value as Record<string, unknown> & { assets: unknown[]; measurements: unknown[]; contributions: unknown[]; preferences: Record<string, unknown> };
  const assets = new Map<string, Asset>();
  const indexOf = new Map<string, number>();
  for (const [index, row] of data.assets.entries()) {
    const place = { list: 'assets', index } as const;
    if (!record(row)) { return err({ rule: 'assetRecord', number: index + 1, place }); }
    const asset = labelOf(row, index);
    if (!nonempty(row.id)) { return err({ rule: 'assetId', asset, place }); }
    if (assets.has(row.id)) { return err({ rule: 'assetDuplicateId', asset, place }); }
    if (!nonempty(row.name)) { return err({ rule: 'assetName', number: index + 1, place }); }
    if (typeof row.kind !== 'string' || !kindKeys.includes(row.kind as Kind)) { return err({ rule: 'assetKind', asset, place }); }
    const kind = row.kind as Kind;
    if (row.availability !== undefined && (typeof row.availability !== 'string' || !availabilityKeys.includes(row.availability as Availability) || isDebt(kind))) {
      return err({ rule: 'assetAvailability', asset, place });
    }
    if (row.closedOn !== undefined && !isDate(row.closedOn)) { return err({ rule: 'assetClosedOn', asset, place }); }
    if (row.color !== undefined && !isColor(row.color)) { return err({ rule: 'assetColor', asset, place }); }
    const loan = row.loan === undefined ? undefined : readLoan(row.loan);
    if (loan === null || (loan && !isDebt(kind))) { return err({ rule: 'assetLoan', asset, place }); }
    const id = row.id;
    assets.set(id, { id, name: row.name, kind, ...(row.availability ? { availability: row.availability as Availability } : {}),
      ...(row.closedOn ? { closedOn: row.closedOn as string } : {}), ...(row.color ? { color: row.color as string } : {}),
      ...(loan ? { loan } : {}) });
    indexOf.set(id, index);
  }
  const nameOf = (id: string) => assets.get(id)!.name;
  const measurements: Measurement[] = [];
  const dates = new Map<string, Map<string, number>>();
  for (const [index, row] of data.measurements.entries()) {
    const place = { list: 'measurements', index } as const;
    if (!record(row) || typeof row.assetId !== 'string' || !isDate(row.date) || !validCents(row.cents)) {
      return err({ rule: 'measurementInvalid', number: index + 1, place });
    }
    const asset = assets.get(row.assetId);
    if (!asset) { return err({ rule: 'measurementAsset', number: index + 1, place }); }
    const points = dates.get(row.assetId) ?? new Map<string, number>();
    if (points.has(row.date)) { return err({ rule: 'measurementDuplicate', asset: asset.name, date: row.date, place }); }
    if (isDebt(asset.kind) && row.cents < 0) { return err({ rule: 'measurementNegativeDebt', asset: asset.name, date: row.date, place }); }
    if (asset.closedOn && row.date > asset.closedOn) {
      return err({ rule: 'measurementAfterClose', asset: asset.name, date: row.date, closedOn: asset.closedOn, place });
    }
    points.set(row.date, row.cents);
    dates.set(row.assetId, points);
    measurements.push({ assetId: row.assetId, date: row.date, cents: row.cents });
  }
  for (const asset of assets.values()) {
    const points = dates.get(asset.id);
    const place = { list: 'assets', index: indexOf.get(asset.id) } as const;
    if (!points?.size) { return err({ rule: 'assetNoMeasurement', asset: asset.name, place }); }
    if (asset.closedOn && points.get(asset.closedOn) !== 0) {
      // Points at the balance on the closing date when there is one, since that is the row to fix.
      const closing = measurements.findIndex(row => row.assetId === asset.id && row.date === asset.closedOn);
      return err({ rule: 'closedWithoutZero', asset: asset.name, closedOn: asset.closedOn,
        place: closing < 0 ? place : { list: 'measurements', index: closing } });
    }
  }
  const contributions: Contribution[] = [];
  const endByAsset = new Map<string, string>();
  const intervals: { row: Contribution; index: number }[] = [];
  for (const [index, row] of data.contributions.entries()) {
    const place = { list: 'contributions', index } as const;
    // Recorded contributions can outlive the investment category.
    if (!record(row) || typeof row.assetId !== 'string' ||
        !isDate(row.from) || !isDate(row.to) || row.from >= row.to || !validCents(row.cents)) {
      return err({ rule: 'contributionInvalid', number: index + 1, place });
    }
    if (!assets.has(row.assetId)) { return err({ rule: 'contributionAsset', number: index + 1, place }); }
    const points = dates.get(row.assetId);
    if (!points?.has(row.from) || !points.has(row.to)) {
      return err({ rule: 'contributionOffMeasurement', asset: nameOf(row.assetId), from: row.from, to: row.to, place });
    }
    const interval = { assetId: row.assetId, from: row.from, to: row.to, cents: row.cents };
    contributions.push(interval);
    intervals.push({ row: interval, index });
  }
  for (const { row, index } of intervals.sort((a, b) => a.row.from.localeCompare(b.row.from))) {
    const previous = endByAsset.get(row.assetId);
    if (previous && previous > row.from) {
      return err({ rule: 'contributionOverlap', asset: nameOf(row.assetId), earlierTo: previous, laterFrom: row.from, place: { list: 'contributions', index } });
    }
    endByAsset.set(row.assetId, row.to);
  }
  const notes: Note[] = [];
  const noteDates = new Set<string>();
  const storedNotes = data.notes ?? [];
  if (!Array.isArray(storedNotes)) { return err({ rule: 'notesList', place: { list: 'notes' } }); }
  for (const [index, row] of (storedNotes as unknown[]).entries()) {
    const place = { list: 'notes', index } as const;
    if (!record(row) || !isDate(row.date)) { return err({ rule: 'noteDate', number: index + 1, place }); }
    if (typeof row.text !== 'string' || !row.text.trim() || row.text.length > 1000) { return err({ rule: 'noteText', date: row.date, place }); }
    if (noteDates.has(row.date)) { return err({ rule: 'noteDuplicate', date: row.date, place }); }
    noteDates.add(row.date);
    notes.push({ date: row.date, text: row.text });
  }
  const { rhythm, chart, goal } = data.preferences;
  const includeDebtReturn = data.preferences.includeDebtReturn ?? true;
  const milestoneStep = data.preferences.milestoneStep ?? 1_000_000;
  if ((rhythm !== 'week' && rhythm !== 'month') || (chart !== 'line' && chart !== 'bar') ||
      typeof includeDebtReturn !== 'boolean' || !milestoneSteps.some(step => step === milestoneStep)) {
    return err({ rule: 'preferences', place: { list: 'preferences' } });
  }
  const storedGoals = Object.hasOwn(data.preferences, 'goals') ? data.preferences.goals
    : goal === null ? [] : record(goal) ? [{ ...goal, id: 'legacy-goal' }] : undefined;
  if (!Array.isArray(storedGoals)) { return err({ rule: 'goalsList', place: { list: 'goals' } }); }
  const goalIds = new Set<string>();
  const goals: Goal[] = [];
  for (const [index, row] of (storedGoals as unknown[]).entries()) {
    const place = { list: 'goals', index } as const;
    if (!record(row)) { return err({ rule: 'goalRecord', number: index + 1, place }); }
    const goal = labelOf(row, index);
    if (!nonempty(row.id) || goalIds.has(row.id)) { return err({ rule: 'goalId', goal, place }); }
    if (!nonempty(row.name)) { return err({ rule: 'goalName', number: index + 1, place }); }
    if (!validCents(row.cents) || row.cents < 0) { return err({ rule: 'goalAmount', goal, place }); }
    if (!Array.isArray(row.assetIds) || !row.assetIds.length || new Set(row.assetIds).size !== row.assetIds.length ||
        !row.assetIds.every(id => typeof id === 'string' && assets.has(id))) {
      return err({ rule: 'goalAssets', goal, place });
    }
    const assetIds = row.assetIds as string[];
    // Same rule as allowsZeroGoal, but with the map instead of a search through the asset list.
    if (row.cents === 0 && !assetIds.every(id => isDebt(assets.get(id)!.kind))) { return err({ rule: 'goalZeroAssets', goal, place }); }
    goalIds.add(row.id);
    goals.push({ id: row.id, name: row.name, cents: row.cents, assetIds });
  }
  return ok({ assets: [...assets.values()], measurements, contributions, notes, preferences: { rhythm, chart, goals, includeDebtReturn, milestoneStep: milestoneStep as number } });
}

/** Like check, for a ledger the caller cannot go on without; a broken rule throws a ProblemError with code invalidLedger. */
export function validate(value: unknown): Ledger {
  const result = check(value);
  if (!result.ok) { throw new ProblemError({ code: 'invalidLedger', violation: result.error }); }
  return result.value;
}
