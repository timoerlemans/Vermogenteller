import { isDate } from '../domain/dates.ts';
import { validCents } from '../domain/money.ts';
import { availabilityKeys, isColor, isDebt, kindKeys, maxRate, milestoneSteps } from './model.ts';
import type { Asset, Availability, Contribution, Goal, Kind, Ledger, LedgerPlace, Loan, LoanTerm, Measurement, Note, Preferences } from '../types/ledger.ts';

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

/** A ledger that validate refuses, with the reason in Dutch and the place of the row that breaks a rule. */
export class LedgerError extends Error {
  readonly reason: string;
  readonly place?: LedgerPlace;
  constructor(reason: string, place?: LedgerPlace) {
    super('De administratie in dit bestand is ongeldig: ' + reason + '.');
    this.reason = reason;
    this.place = place;
  }
}

export function validate(value: unknown): Ledger {
  const fail = (reason: string, place?: LedgerPlace): never => { throw new LedgerError(reason, place); };
  if (!record(value) || !Array.isArray(value.assets) || !Array.isArray(value.measurements) ||
      !Array.isArray(value.contributions) || !record(value.preferences)) { fail('de lijsten met posten, standen, inleg of de voorkeuren ontbreken'); }
  const data = value as Record<string, unknown> & { assets: unknown[]; measurements: unknown[]; contributions: unknown[]; preferences: Record<string, unknown> };
  const assets = new Map<string, Asset>();
  const indexOf = new Map<string, number>();
  data.assets.forEach((row, index) => {
    const place = { list: 'assets', index } as const;
    if (!record(row)) { return fail(`post ${index + 1} is geen post`, place); }
    const label = nonempty(row.name) ? `„${row.name}”` : `post ${index + 1}`;
    if (!nonempty(row.id)) { fail(`${label} heeft geen geldige sleutel`, place); }
    if (assets.has(row.id as string)) { fail(`${label} heeft dezelfde sleutel als een eerdere post`, place); }
    if (!nonempty(row.name)) { fail(`post ${index + 1} heeft geen naam, of een naam van meer dan 200 tekens`, place); }
    if (typeof row.kind !== 'string' || !kindKeys.includes(row.kind as Kind)) { fail(`${label} heeft een onbekende soort`, place); }
    const kind = row.kind as Kind;
    if (row.availability !== undefined && (typeof row.availability !== 'string' || !availabilityKeys.includes(row.availability as Availability) || isDebt(kind))) {
      fail(`${label} heeft een ongeldige beschikbaarheid`, place);
    }
    if (row.closedOn !== undefined && !isDate(row.closedOn)) { fail(`${label} heeft een ongeldige sluitdatum`, place); }
    if (row.color !== undefined && !isColor(row.color)) { fail(`${label} heeft een ongeldige kleur`, place); }
    if (row.loan !== undefined && (!isDebt(kind) || !readLoan(row.loan))) { fail(`${label} heeft ongeldige rente of een ongeldig maandbedrag`, place); }
    const id = row.id as string;
    assets.set(id, { id, name: row.name as string, kind, ...(row.availability ? { availability: row.availability as Availability } : {}),
      ...(row.closedOn ? { closedOn: row.closedOn as string } : {}), ...(row.color ? { color: row.color as string } : {}),
      ...(row.loan ? { loan: readLoan(row.loan)! } : {}) });
    indexOf.set(id, index);
  });
  const named = (id: string) => `„${assets.get(id)!.name}”`;
  const measurements: Measurement[] = [];
  const dates = new Map<string, Map<string, number>>();
  data.measurements.forEach((row, index) => {
    const place = { list: 'measurements', index } as const;
    if (!record(row) || typeof row.assetId !== 'string' || !isDate(row.date) || !validCents(row.cents)) {
      return fail(`stand ${index + 1} heeft geen geldige post, datum of bedrag`, place);
    }
    const asset = assets.get(row.assetId) ?? fail(`stand ${index + 1} hoort bij een onbekende post`, place);
    const points = dates.get(row.assetId) ?? new Map<string, number>();
    if (points.has(row.date)) { fail(`${named(asset.id)} heeft twee standen op ${row.date}`, place); }
    if (isDebt(asset.kind) && row.cents < 0) { fail(`${named(asset.id)} heeft een negatieve schuld op ${row.date}`, place); }
    if (asset.closedOn && row.date > asset.closedOn) { fail(`${named(asset.id)} heeft een stand op ${row.date}, na de sluitdatum ${asset.closedOn}`, place); }
    points.set(row.date, row.cents);
    dates.set(row.assetId, points);
    measurements.push({ assetId: row.assetId, date: row.date, cents: row.cents });
  });
  for (const asset of assets.values()) {
    const points = dates.get(asset.id);
    const place = { list: 'assets', index: indexOf.get(asset.id) } as const;
    if (!points?.size) { fail(`${named(asset.id)} heeft geen enkele stand`, place); }
    if (asset.closedOn && points!.get(asset.closedOn) !== 0) {
      // Points at the balance on the closing date when there is one, since that is the row to fix.
      const closing = measurements.findIndex(row => row.assetId === asset.id && row.date === asset.closedOn);
      fail(`${named(asset.id)} is gesloten op ${asset.closedOn}, maar heeft daar geen stand van € 0`,
        closing < 0 ? place : { list: 'measurements', index: closing });
    }
  }
  const contributions: Contribution[] = [];
  const endByAsset = new Map<string, { to: string; index: number }>();
  const intervals: { row: Contribution; index: number }[] = [];
  data.contributions.forEach((row, index) => {
    const place = { list: 'contributions', index } as const;
    // Recorded contributions can outlive the investment category.
    if (!record(row) || typeof row.assetId !== 'string' ||
        !isDate(row.from) || !isDate(row.to) || row.from >= row.to || !validCents(row.cents)) {
      return fail(`inlegperiode ${index + 1} heeft geen geldige post, datums of bedrag`, place);
    }
    if (!assets.has(row.assetId)) { fail(`inlegperiode ${index + 1} hoort bij een onbekende post`, place); }
    const points = dates.get(row.assetId);
    if (!points?.has(row.from) || !points.has(row.to)) {
      fail(`de inleg van ${named(row.assetId)} van ${row.from} tot ${row.to} begint of eindigt niet op een stand`, place);
    }
    const interval = { assetId: row.assetId, from: row.from, to: row.to, cents: row.cents };
    contributions.push(interval);
    intervals.push({ row: interval, index });
  });
  for (const { row, index } of intervals.sort((a, b) => a.row.from.localeCompare(b.row.from))) {
    const previous = endByAsset.get(row.assetId);
    if (previous && previous.to > row.from) {
      fail(`de inlegperiodes van ${named(row.assetId)} overlappen: één loopt tot ${previous.to}, een andere begint op ${row.from}`, { list: 'contributions', index });
    }
    endByAsset.set(row.assetId, { to: row.to, index });
  }
  const notes: Note[] = [];
  const noteDates = new Set<string>();
  const storedNotes = data.notes ?? [];
  if (!Array.isArray(storedNotes)) { fail('de notities zijn geen lijst', { list: 'notes' }); }
  (storedNotes as unknown[]).forEach((row, index) => {
    const place = { list: 'notes', index } as const;
    if (!record(row) || !isDate(row.date)) { return fail(`notitie ${index + 1} heeft geen geldige datum`, place); }
    if (typeof row.text !== 'string' || !row.text.trim() || row.text.length > 1000) {
      fail(`de notitie bij ${row.date} is leeg of langer dan 1000 tekens`, place);
    }
    if (noteDates.has(row.date)) { fail(`er zijn twee notities bij ${row.date}`, place); }
    noteDates.add(row.date);
    notes.push({ date: row.date, text: row.text as string });
  });
  const { rhythm, chart, goal } = data.preferences;
  const includeDebtReturn = data.preferences.includeDebtReturn ?? true;
  const milestoneStep = data.preferences.milestoneStep ?? 1_000_000;
  if ((rhythm !== 'week' && rhythm !== 'month') || (chart !== 'line' && chart !== 'bar') ||
      typeof includeDebtReturn !== 'boolean' || !milestoneSteps.some(step => step === milestoneStep)) {
    fail('het ritme, de grafieksoort, het rendement op schulden of de mijlpaalstap in de voorkeuren is ongeldig', { list: 'preferences' });
  }
  const storedGoals = Object.hasOwn(data.preferences, 'goals') ? data.preferences.goals
    : goal === null ? [] : record(goal) ? [{ ...goal, id: 'legacy-goal' }] : undefined;
  if (!Array.isArray(storedGoals)) { fail('de spaardoelen zijn geen lijst', { list: 'goals' }); }
  const cleanAssets = [...assets.values()];
  const goalIds = new Set<string>();
  const goals = (storedGoals as unknown[]).map((row, index): Goal => {
    const place = { list: 'goals', index } as const;
    if (!record(row)) { return fail(`spaardoel ${index + 1} is geen spaardoel`, place); }
    const label = nonempty(row.name) ? `spaardoel „${row.name}”` : `spaardoel ${index + 1}`;
    if (!nonempty(row.id) || goalIds.has(row.id)) { fail(`${label} heeft geen sleutel, of dezelfde als een eerder doel`, place); }
    if (!nonempty(row.name)) { fail(`${label} heeft geen naam, of een naam van meer dan 200 tekens`, place); }
    if (!validCents(row.cents) || row.cents < 0) { fail(`${label} heeft een ongeldig doelbedrag`, place); }
    if (!Array.isArray(row.assetIds) || !row.assetIds.length || new Set(row.assetIds).size !== row.assetIds.length ||
        !row.assetIds.every(id => typeof id === 'string' && assets.has(id))) {
      fail(`${label} telt geen posten, dezelfde post twee keer of een onbekende post`, place);
    }
    const assetIds = row.assetIds as string[];
    // Same rule as allowsZeroGoal, but with the map instead of a search through the asset list.
    if (row.cents === 0 && !assetIds.every(id => isDebt(assets.get(id)!.kind))) { fail(`${label} heeft doelbedrag € 0 maar telt ook bezittingen`, place); }
    goalIds.add(row.id as string);
    return { id: row.id as string, name: row.name as string, cents: row.cents as number, assetIds };
  });
  return { assets: cleanAssets, measurements, contributions, notes, preferences: { rhythm: rhythm as Preferences['rhythm'], chart: chart as Preferences['chart'], goals, includeDebtReturn: includeDebtReturn as boolean, milestoneStep: milestoneStep as number } };
}
