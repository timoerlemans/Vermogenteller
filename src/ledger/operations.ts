import { isDate } from '../domain/dates.ts';
import { validCents } from '../domain/money.ts';
import { dateLabel } from '../format.ts';
import { defaultAvailability, isColor, isDebt } from './model.ts';
import { activeOn, find, history, snapshot } from './queries.ts';
import { readLoan } from './validate.ts';
import type { Asset, AssetChange, Availability, BalanceCheck, BalanceEntry, Contribution, Edit, Kind, Ledger, Loan } from '../types/ledger.ts';

export function setNote(data: Ledger, date: string, text: string): Ledger {
  if (!isDate(date)) { throw new Error('Kies een geldige peildatum.'); }
  const clean = text.trim();
  if (clean.length > 1000) { throw new Error('Een notitie mag hoogstens 1000 tekens lang zijn.'); }
  const notes = data.notes.filter(row => row.date !== date);
  if (clean) { notes.push({ date, text: clean }); }
  return { ...data, notes: notes.sort((a, b) => a.date.localeCompare(b.date)) };
}

export function setLoan(data: Ledger, assetId: string, loan: Loan | undefined): Ledger {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { throw new Error('Deze post bestaat niet meer.'); }
  const updated = { ...asset };
  if (loan) {
    if (!isDebt(asset.kind)) { throw new Error('Rente en maandbedrag horen alleen bij een hypotheek of schuld.'); }
    const clean = readLoan({ ...loan, terms: [...loan.terms].sort((a, b) => a.from.localeCompare(b.from)) });
    if (!clean) { throw new Error('Controleer de rente en het maandbedrag: elke periode heeft een eigen ingangsdatum, een rente tot 30% en een maandbedrag van € 0 of meer.'); }
    updated.loan = clean;
  } else {
    delete updated.loan;
  }
  return { ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) };
}

/** The error of the name of an asset, which may not be empty or only spaces. */
export function nameError(name: string) {
  return name.trim() ? undefined : 'Geef de post een naam.';
}

/** The message of the error that run throws, or undefined when it succeeds; for checks on a single field. */
export function failure(run: () => unknown) {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : 'Ongeldige invoer.';
  }
}

export function addAsset(data: Ledger, asset: Asset, date: string, cents: number): Ledger {
  const error = nameError(asset.name);
  if (error) { throw new Error(error); }
  if (data.assets.some(row => row.id === asset.id)) { throw new Error('Deze post bestaat al.'); }
  const next = { ...data, assets: [...data.assets, asset] };
  return applyRound(next, date, [{ assetId: asset.id, cents }]);
}

export function changeCategory(data: Ledger, assetId: string, kind: Kind, availability?: Availability): Ledger {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { throw new Error('Deze post bestaat niet meer.'); }
  if (asset.kind === kind && asset.availability === availability) { return data; }
  if (isDebt(asset.kind) && !isDebt(kind) &&
      data.preferences.goals.some(goal => goal.cents === 0 && goal.assetIds.includes(assetId))) {
    throw new Error('Pas eerst het schuldenvrije spaardoel aan waarin deze post meetelt.');
  }
  if (isDebt(kind) && data.measurements.some(row => row.assetId === assetId && row.cents < 0)) {
    throw new Error('Corrigeer eerst de negatieve standen voordat je deze post als hypotheek of schuld kunt indelen.');
  }
  const updated = { ...asset, kind };
  if (availability && !isDebt(kind)) { updated.availability = availability; }
  else { delete updated.availability; }
  if (!isDebt(kind)) { delete updated.loan; }
  return { ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) };
}

export function editAsset(data: Ledger, assetId: string, { name, color }: { name: string; color?: string }): Ledger {
  const asset = find(data, assetId);
  const error = nameError(name);
  if (error) { throw new Error(error); }
  if (color !== undefined && !isColor(color)) { throw new Error('Kies een geldige kleur.'); }
  const { color: _old, ...rest } = asset;
  const updated: Asset = { ...rest, name: name.trim(), ...(color ? { color: color.toLowerCase() } : {}) };
  return { ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) };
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
export function updateAsset(data: Ledger, assetId: string, change: AssetChange): Ledger {
  const asset = find(data, assetId);
  if (assetUnchanged(asset, change)) { return data; }
  let next = editAsset(data, assetId, { name: change.name, color: change.color });
  next = changeCategory(next, assetId, change.kind, change.availability);
  if (change.loan !== undefined && isDebt(change.kind)) { next = setLoan(next, assetId, change.loan ?? undefined); }
  return next;
}

// Moves an asset past its neighbours within its own group: assets or debts.
export function moveAsset(data: Ledger, assetId: string, step: -1 | 1): Ledger {
  const asset = find(data, assetId);
  const index = data.assets.indexOf(asset);
  const group = data.assets.filter(row => isDebt(row.kind) === isDebt(asset.kind));
  const neighbour = group[group.indexOf(asset) + step];
  if (!neighbour) { return data; }
  const assets = [...data.assets];
  const other = assets.indexOf(neighbour);
  assets[index] = neighbour;
  assets[other] = asset;
  return { ...data, assets };
}

export function deleteAsset(data: Ledger, assetId: string): Ledger {
  find(data, assetId);
  const goals = data.preferences.goals
    .map(goal => ({ ...goal, assetIds: goal.assetIds.filter(id => id !== assetId) }))
    .filter(goal => goal.assetIds.length > 0);
  return {
    ...data,
    assets: data.assets.filter(row => row.id !== assetId),
    measurements: data.measurements.filter(row => row.assetId !== assetId),
    contributions: data.contributions.filter(row => row.assetId !== assetId),
    preferences: { ...data.preferences, goals },
  };
}

function contributionContext(data: Ledger, assetId: string, date: string) {
  const previous = history(data, assetId).findLast(row => row.date < date);
  const periods = data.contributions.filter(row => row.assetId === assetId);
  const covering = periods.find(row => row.from < date && row.to > date);
  const ending = previous && periods.find(row => row.from === previous.date && row.to === date);
  const aggregate = periods.find(row => row.to === date && row.from !== previous?.date);
  return { previous, ending, covering, aggregate };
}

function splitRemainder(total: number, entered: number) {
  const remaining = total - entered;
  return validCents(remaining)
    ? { remaining }
    : { error: 'De resterende inleg valt buiten het ondersteunde bereik.' };
}

export function contributionEntry(data: Ledger, asset: Asset, date: string) {
  if (!isDate(date)) { return { kind: 'hidden' } as const; }
  const { previous, ending, covering, aggregate } = contributionContext(data, asset.id, date);
  if (!previous) { return { kind: 'hidden' } as const; }
  if (aggregate) { return { kind: 'aggregate', from: aggregate.from } as const; }
  return {
    kind: 'input',
    saved: ending?.cents,
    split: covering && {
      from: covering.from,
      to: covering.to,
      cents: covering.cents,
      preview: (entered: number) => splitRemainder(covering.cents, entered),
    },
  } as const;
}

function editContribution(data: Ledger, edit: Edit, date: string): Contribution[] {
  if (edit.contribution === undefined) { return data.contributions; }
  const { previous, ending, covering, aggregate } = contributionContext(data, edit.assetId, date);
  const periods = data.contributions;
  if (aggregate) { return periods; }
  if (covering) {
    if (edit.contribution === null) { return periods; }
    const split = splitRemainder(covering.cents, edit.contribution);
    if (split.error !== undefined) { throw new Error(split.error); }
    return [
      ...periods.filter(row => row !== covering),
      { ...covering, to: date, cents: edit.contribution },
      { ...covering, from: date, cents: split.remaining },
    ];
  }
  const remaining = periods.filter(row => row !== ending);
  if (!previous || edit.contribution === null) { return remaining; }
  return [...remaining, { assetId: edit.assetId, from: previous.date, to: date, cents: edit.contribution }];
}

export function applyRound(data: Ledger, date: string, edits: Edit[]): Ledger {
  if (!isDate(date)) { throw new Error('Kies een geldige peildatum.'); }
  if (new Set(edits.map(row => row.assetId)).size !== edits.length) { throw new Error('Elke post mag één keer voorkomen.'); }
  return edits.reduce((current, edit) => {
    const asset = current.assets.find(row => row.id === edit.assetId);
    if (!asset || !activeOn(asset, date)) { throw new Error('Deze post is op de gekozen datum gesloten.'); }
    if (!validCents(edit.cents) || (isDebt(asset.kind) && edit.cents < 0)) {
      throw new Error('Vul voor een schuld het openstaande bedrag als positief getal in.');
    }
    if (edit.contribution != null && !validCents(edit.contribution)) { throw new Error('Vul een geldige netto-inleg in.'); }
    const measurements = current.measurements.filter(row => row.assetId !== edit.assetId || row.date !== date);
    return {
      ...current,
      measurements: [...measurements, { assetId: edit.assetId, date, cents: edit.cents }],
      contributions: editContribution(current, edit, date),
    };
  }, data);
}

export function closeAsset(data: Ledger, assetId: string, date: string, recipient?: Edit, contribution?: number | null): Ledger {
  const asset = data.assets.find(row => row.id === assetId);
  const points = history(data, assetId);
  if (!asset || asset.closedOn || !points.length || date < points.at(-1)!.date || recipient?.assetId === assetId) {
    throw new Error('Kies een sluitingsdatum op of na de laatste meting en een andere tegenrekening.');
  }
  if (recipient && !snapshot(data, date).rows.some(row => row.id === recipient.assetId)) {
    throw new Error('Kies een tegenrekening die op de sluitingsdatum actief is.');
  }
  const next = applyRound(data, date, [{ assetId, cents: 0, contribution }, ...(recipient ? [recipient] : [])]);
  return { ...next, assets: next.assets.map(row => row.id === assetId ? { ...row, closedOn: date } : row) };
}

export function moveMeasurement(data: Ledger, assetId: string, { from, to, now }: { from: string; to: string; now: string }): Ledger {
  if (!isDate(to) || to > now) { throw new Error('Kies een geldige peildatum tot en met vandaag.'); }
  const asset = data.assets.find(row => row.id === assetId);
  const points = history(data, assetId);
  const point = points.find(row => row.date === from);
  if (!asset || !point) { throw new Error('Deze stand bestaat niet meer.'); }
  if (asset.closedOn === from) { throw new Error('De datum van een sluitingsstand kan niet worden gewijzigd.'); }
  if (from === to) { return data; }
  if (!activeOn(asset, to)) { throw new Error('Deze post is op de gekozen datum gesloten.'); }
  if (points.some(row => row.date === to)) { throw new Error('Deze post heeft al een stand op de gekozen datum.'); }

  const contributions = data.contributions.map(row => {
    if (row.assetId !== assetId) { return row; }
    if (row.from === from) { return { ...row, from: to }; }
    if (row.to === from) { return { ...row, to }; }
    return row;
  });
  const periods = contributions.filter(row => row.assetId === assetId).sort((a, b) => a.from.localeCompare(b.from));
  if (periods.some((row, index) => row.from >= row.to || (index > 0 && periods[index - 1].to > row.from))) {
    throw new Error('De gekozen peildatum past niet bij de periodes met vastgelegde netto-inleg.');
  }
  return {
    ...data,
    measurements: data.measurements.map(row => row === point ? { ...row, date: to } : row),
    contributions,
  };
}

/**
 * Checks a series of balances for one asset and builds the resulting ledger.
 * The rows are applied in date order with the same rules as applyRound, so a balance inside a
 * contribution period splits that period like an intermediate measurement does.
 * Existing balances are skipped unless overwrite is set. The result is null if a row is invalid.
 * An overwritten balance with a contribution of null loses the contribution period that ends on its date.
 */
export function planMeasurements(data: Ledger, assetId: string, rows: readonly BalanceEntry[], overwrite = false, now: string) {
  const asset = find(data, assetId);
  const existing = new Map(history(data, assetId).map(row => [row.date, row.cents]));
  const checks: BalanceCheck[] = rows.map(row => ({ ...row, status: 'new' }));
  const invalid = (index: number, error: string) => { checks[index] = { ...rows[index], status: 'invalid', error }; };
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if (!isDate(row.date)) { return invalid(index, 'Ongeldige datum.'); }
    if (seen.has(row.date)) { return invalid(index, 'Deze datum komt vaker voor.'); }
    seen.add(row.date);
    if (row.date > now) { return invalid(index, 'Deze datum ligt in de toekomst.'); }
    if (!activeOn(asset, row.date)) { return invalid(index, 'De post is op deze datum al gesloten.'); }
    if (!validCents(row.cents)) { return invalid(index, 'Ongeldig bedrag.'); }
    if (isDebt(asset.kind) && row.cents < 0) { return invalid(index, 'Vul voor een schuld het openstaande bedrag als positief getal in.'); }
    if (row.contribution != null && !validCents(row.contribution)) { return invalid(index, 'Ongeldige netto-inleg.'); }
    const old = existing.get(row.date);
    if (old !== undefined) {
      checks[index] = overwrite ? { ...row, status: 'overwrite', existing: old } : { ...row, status: 'skip', existing: old };
    }
  });

  let result = data;
  const order = checks.map((check, index) => ({ check, index }))
    .filter(({ check }) => check.status === 'new' || check.status === 'overwrite')
    .sort((a, b) => a.check.date.localeCompare(b.check.date));
  for (const { check, index } of order) {
    const entry = contributionEntry(result, asset, check.date);
    if (check.contribution !== undefined && entry.kind === 'aggregate') {
      invalid(index, 'Voor deze datum is alleen de totale inleg vanaf ' + dateLabel(entry.from) + ' bekend.'); continue;
    }
    if (check.contribution === null) {
      if (entry.kind === 'input' && entry.saved !== undefined) { checks[index] = { ...check, removedContribution: entry.saved } as BalanceCheck; }
    } else if (check.contribution !== undefined) {
      if (entry.kind === 'hidden') { invalid(index, 'Voor de eerste stand van een post kun je geen netto-inleg vastleggen.'); continue; }
      checks[index] = { ...check, contributionFrom: entry.kind === 'input' && entry.split ? entry.split.from : history(result, assetId).findLast(row => row.date < check.date)!.date } as BalanceCheck;
    }
    try {
      result = applyRound(result, check.date, [{ assetId, cents: check.cents, ...(check.contribution !== undefined ? { contribution: check.contribution } : {}) }]);
    } catch (error) { invalid(index, error instanceof Error ? error.message : String(error)); }
  }
  const valid = checks.every(check => check.status !== 'invalid');
  return { checks, result: valid ? result : null };
}
