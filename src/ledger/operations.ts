import { isDate } from '../domain/dates.ts';
import { validCents } from '../domain/money.ts';
import { err, ok } from '../domain/result.ts';
import { defaultAvailability, isColor, isDebt } from './model.ts';
import { activeOn, find, history, snapshot } from './queries.ts';
import { readLoan } from './validate.ts';
import type { Asset, AssetChange, Availability, Contribution, Edit, Kind, Ledger, Loan } from '../types/ledger.ts';
import type { LedgerEdit, LedgerProblem } from '../types/problems.ts';
import type { Result } from '../types/result.ts';

export function setNote(data: Ledger, date: string, text: string): LedgerEdit {
  if (!isDate(date)) { return err({ code: 'invalidDate' }); }
  const clean = text.trim();
  if (clean.length > 1000) { return err({ code: 'noteTooLong' }); }
  const notes = data.notes.filter(row => row.date !== date);
  if (clean) { notes.push({ date, text: clean }); }
  return ok({ ...data, notes: notes.sort((a, b) => a.date.localeCompare(b.date)) });
}

export function setLoan(data: Ledger, assetId: string, loan: Loan | undefined): LedgerEdit {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { return err({ code: 'assetMissing' }); }
  const updated = { ...asset };
  if (loan) {
    if (!isDebt(asset.kind)) { return err({ code: 'loanNotDebt' }); }
    const clean = readLoan({ ...loan, terms: [...loan.terms].sort((a, b) => a.from.localeCompare(b.from)) });
    if (!clean) { return err({ code: 'invalidLoan' }); }
    updated.loan = clean;
  } else {
    delete updated.loan;
  }
  return ok({ ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) });
}

/** The problem of the name of an asset, which may not be empty or only spaces. */
export function nameError(name: string): LedgerProblem | undefined {
  return name.trim() ? undefined : { code: 'nameMissing' };
}

export function addAsset(data: Ledger, asset: Asset, date: string, cents: number): LedgerEdit {
  const error = nameError(asset.name);
  if (error) { return err(error); }
  if (data.assets.some(row => row.id === asset.id)) { return err({ code: 'assetExists' }); }
  const next = { ...data, assets: [...data.assets, asset] };
  return applyRound(next, date, [{ assetId: asset.id, cents }]);
}

export function changeCategory(data: Ledger, assetId: string, kind: Kind, availability?: Availability): LedgerEdit {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { return err({ code: 'assetMissing' }); }
  if (asset.kind === kind && asset.availability === availability) { return ok(data); }
  if (isDebt(asset.kind) && !isDebt(kind) &&
      data.preferences.goals.some(goal => goal.cents === 0 && goal.assetIds.includes(assetId))) {
    return err({ code: 'debtFreeGoal' });
  }
  if (isDebt(kind) && data.measurements.some(row => row.assetId === assetId && row.cents < 0)) {
    return err({ code: 'negativeBalances' });
  }
  const updated = { ...asset, kind };
  if (availability && !isDebt(kind)) { updated.availability = availability; }
  else { delete updated.availability; }
  if (!isDebt(kind)) { delete updated.loan; }
  return ok({ ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) });
}

export function editAsset(data: Ledger, assetId: string, { name, color }: { name: string; color?: string }): LedgerEdit {
  const found = find(data, assetId);
  if (!found.ok) { return found; }
  const error = nameError(name);
  if (error) { return err(error); }
  if (color !== undefined && !isColor(color)) { return err({ code: 'invalidColor' }); }
  const { color: _old, ...rest } = found.value;
  const updated: Asset = { ...rest, name: name.trim(), ...(color ? { color: color.toLowerCase() } : {}) };
  return ok({ ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) });
}

/** Whether a category and availability match the asset; an availability equal to the default of its category counts as unset. */
export function sameCategory(asset: Asset, kind: Kind, availability?: Availability) {
  return kind === asset.kind && (availability ?? defaultAvailability(kind)) === (asset.availability ?? defaultAvailability(asset.kind));
}

/** Whether a change leaves the asset as it is. Colours compare without case, and a loan only counts for a debt. */
export function assetUnchanged(asset: Asset, change: AssetChange): boolean {
  const sameLoan = change.loan === undefined || !isDebt(change.kind) ||
    (change.loan === null ? !asset.loan : JSON.stringify(change.loan) === JSON.stringify(asset.loan));
  return sameCategory(asset, change.kind, change.availability) && change.name.trim() === asset.name &&
    change.color?.toLowerCase() === asset.color?.toLowerCase() && sameLoan;
}

/**
 * Applies a whole edit of an asset and returns the same ledger when nothing changes.
 * A new category first drops a loan that no longer fits; only then is the given loan set, and only on a debt.
 */
export function updateAsset(data: Ledger, assetId: string, change: AssetChange): LedgerEdit {
  const found = find(data, assetId);
  if (!found.ok) { return found; }
  if (assetUnchanged(found.value, change)) { return ok(data); }
  const edited = editAsset(data, assetId, { name: change.name, color: change.color });
  if (!edited.ok) { return edited; }
  const moved = changeCategory(edited.value, assetId, change.kind, change.availability);
  if (!moved.ok || change.loan === undefined || !isDebt(change.kind)) { return moved; }
  return setLoan(moved.value, assetId, change.loan ?? undefined);
}

// Moves an asset past its neighbours within its own group: assets or debts.
export function moveAsset(data: Ledger, assetId: string, step: -1 | 1): LedgerEdit {
  const found = find(data, assetId);
  if (!found.ok) { return found; }
  const asset = found.value;
  const index = data.assets.indexOf(asset);
  const group = data.assets.filter(row => isDebt(row.kind) === isDebt(asset.kind));
  const neighbour = group[group.indexOf(asset) + step];
  if (!neighbour) { return ok(data); }
  const assets = [...data.assets];
  const other = assets.indexOf(neighbour);
  assets[index] = neighbour;
  assets[other] = asset;
  return ok({ ...data, assets });
}

export function deleteAsset(data: Ledger, assetId: string): LedgerEdit {
  const found = find(data, assetId);
  if (!found.ok) { return found; }
  const goals = data.preferences.goals
    .map(goal => ({ ...goal, assetIds: goal.assetIds.filter(id => id !== assetId) }))
    .filter(goal => goal.assetIds.length > 0);
  return ok({
    ...data,
    assets: data.assets.filter(row => row.id !== assetId),
    measurements: data.measurements.filter(row => row.assetId !== assetId),
    contributions: data.contributions.filter(row => row.assetId !== assetId),
    preferences: { ...data.preferences, goals },
  });
}

function contributionContext(data: Ledger, assetId: string, date: string) {
  const previous = history(data, assetId).findLast(row => row.date < date);
  const periods = data.contributions.filter(row => row.assetId === assetId);
  const covering = periods.find(row => row.from < date && row.to > date);
  const ending = previous && periods.find(row => row.from === previous.date && row.to === date);
  const aggregate = periods.find(row => row.to === date && row.from !== previous?.date);
  return { previous, ending, covering, aggregate };
}

/** What remains of a contribution period's total after the part entered up to a date inside it. */
function splitRemainder(total: number, entered: number): Result<number, LedgerProblem> {
  const remaining = total - entered;
  return validCents(remaining) ? ok(remaining) : err({ code: 'remainderRange' });
}

export function contributionEntry(data: Ledger, asset: Asset, date: string) {
  if (!isDate(date)) { return { kind: 'hidden' } as const; }
  const { previous, ending, covering, aggregate } = contributionContext(data, asset.id, date);
  if (!previous) { return { kind: 'hidden' } as const; }
  if (aggregate) { return { kind: 'aggregate', from: aggregate.from } as const; }
  return {
    kind: 'input',
    /** The start of the period the contribution counts for. */
    from: covering?.from ?? previous.date,
    saved: ending?.cents,
    split: covering && {
      from: covering.from,
      to: covering.to,
      cents: covering.cents,
      preview: (entered: number) => splitRemainder(covering.cents, entered),
    },
  } as const;
}

function editContribution(data: Ledger, edit: Edit, date: string): Result<Contribution[], LedgerProblem> {
  if (edit.contribution === undefined) { return ok(data.contributions); }
  const { previous, ending, covering, aggregate } = contributionContext(data, edit.assetId, date);
  const periods = data.contributions;
  if (aggregate) { return ok(periods); }
  if (covering) {
    if (edit.contribution === null) { return ok(periods); }
    const split = splitRemainder(covering.cents, edit.contribution);
    if (!split.ok) { return split; }
    return ok([
      ...periods.filter(row => row !== covering),
      { ...covering, to: date, cents: edit.contribution },
      { ...covering, from: date, cents: split.value },
    ]);
  }
  const remaining = periods.filter(row => row !== ending);
  if (!previous || edit.contribution === null) { return ok(remaining); }
  return ok([...remaining, { assetId: edit.assetId, from: previous.date, to: date, cents: edit.contribution }]);
}

export function applyRound(data: Ledger, date: string, edits: Edit[]): LedgerEdit {
  if (!isDate(date)) { return err({ code: 'invalidDate' }); }
  if (new Set(edits.map(row => row.assetId)).size !== edits.length) { return err({ code: 'duplicateAsset' }); }
  let current = data;
  for (const edit of edits) {
    const asset = current.assets.find(row => row.id === edit.assetId);
    if (!asset || !activeOn(asset, date)) { return err({ code: 'assetClosed' }); }
    if (!validCents(edit.cents) || (isDebt(asset.kind) && edit.cents < 0)) { return err({ code: 'negativeDebt' }); }
    if (edit.contribution != null && !validCents(edit.contribution)) { return err({ code: 'invalidContribution' }); }
    const contributions = editContribution(current, edit, date);
    if (!contributions.ok) { return contributions; }
    const measurements = current.measurements.filter(row => row.assetId !== edit.assetId || row.date !== date);
    current = {
      ...current,
      measurements: [...measurements, { assetId: edit.assetId, date, cents: edit.cents }],
      contributions: contributions.value,
    };
  }
  return ok(current);
}

export function closeAsset(data: Ledger, assetId: string, date: string, recipient?: Edit, contribution?: number | null): LedgerEdit {
  const asset = data.assets.find(row => row.id === assetId);
  const points = history(data, assetId);
  if (!asset || asset.closedOn || !points.length || date < points.at(-1)!.date || recipient?.assetId === assetId) {
    return err({ code: 'invalidClosure' });
  }
  if (recipient && !snapshot(data, date).rows.some(row => row.id === recipient.assetId)) {
    return err({ code: 'recipientInactive' });
  }
  const next = applyRound(data, date, [{ assetId, cents: 0, contribution }, ...(recipient ? [recipient] : [])]);
  if (!next.ok) { return next; }
  return ok({ ...next.value, assets: next.value.assets.map(row => row.id === assetId ? { ...row, closedOn: date } : row) });
}

export function moveMeasurement(data: Ledger, assetId: string, { from, to, now }: { from: string; to: string; now: string }): LedgerEdit {
  if (!isDate(to) || to > now) { return err({ code: 'dateAfterToday' }); }
  const asset = data.assets.find(row => row.id === assetId);
  const points = history(data, assetId);
  const point = points.find(row => row.date === from);
  if (!asset || !point) { return err({ code: 'measurementMissing' }); }
  if (asset.closedOn === from) { return err({ code: 'closingDateFixed' }); }
  if (from === to) { return ok(data); }
  if (!activeOn(asset, to)) { return err({ code: 'assetClosed' }); }
  if (points.some(row => row.date === to)) { return err({ code: 'dateTaken' }); }

  const contributions = data.contributions.map(row => {
    if (row.assetId !== assetId) { return row; }
    if (row.from === from) { return { ...row, from: to }; }
    if (row.to === from) { return { ...row, to }; }
    return row;
  });
  const periods = contributions.filter(row => row.assetId === assetId).sort((a, b) => a.from.localeCompare(b.from));
  if (periods.some((row, index) => row.from >= row.to || (index > 0 && periods[index - 1].to > row.from))) {
    return err({ code: 'contributionPeriods' });
  }
  return ok({
    ...data,
    measurements: data.measurements.map(row => row === point ? { ...row, date: to } : row),
    contributions,
  });
}
