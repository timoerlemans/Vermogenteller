import { readLoan, type Loan } from './loan.ts';

export const kinds = {
  savings: 'Spaargeld',
  investment: 'Beleggingen',
  property: 'Vastgoed',
  mortgage: 'Hypotheek',
  other: 'Overig',
  debt: 'Schuld',
} as const;

export type Kind = keyof typeof kinds;
export const availabilityLabels = {
  direct: 'Direct beschikbaar',
  convertible: 'Op korte termijn om te zetten',
  locked: 'Vastgezet',
} as const;
export type Availability = keyof typeof availabilityLabels;

/** The most bytes of JSON the server accepts for one save, the ledger id and revision included. */
export const maxSaveBytes = 1_000_000;
export function defaultAvailability(kind: Kind): Availability {
  if (kind === 'savings') { return 'direct'; }
  if (kind === 'investment') { return 'convertible'; }
  return 'locked';
}

export type Asset = { id: string; name: string; kind: Kind; availability?: Availability; closedOn?: string; color?: string; loan?: Loan };
export type Measurement = { assetId: string; date: string; cents: number };
export type Contribution = { assetId: string; from: string; to: string; cents: number };
export type Goal = { id: string; name: string; cents: number; assetIds: string[] };
type Note = { date: string; text: string };
export type Preferences = {
  rhythm: 'month' | 'week'; chart: 'line' | 'bar'; goals: Goal[]; includeDebtReturn: boolean; milestoneStep: number;
};
/** Possible milestone steps in cents; 0 turns milestones off. */
export const milestoneSteps = [0, 500_000, 1_000_000, 2_500_000] as const;
export type Ledger = {
  assets: Asset[];
  measurements: Measurement[];
  contributions: Contribution[];
  notes: Note[];
  preferences: Preferences;
};
/** A ledger with the server revision it was loaded or saved at; revision 0 means nothing is stored yet. */
export type Stored = { revision: number; data: Ledger };
export type Edit = { assetId: string; cents: number; contribution?: number | null };

export function isDebt(kind: Kind) {
  return kind === 'debt' || kind === 'mortgage';
}

/** A balance as the app shows it: a debt is stored as a positive amount and shown as a negative one. */
export function shownCents(kind: Kind, cents: number) {
  return isDebt(kind) ? -cents : cents;
}

export function allowsZeroGoal(assets: readonly Asset[], assetIds: readonly string[]) {
  return assetIds.length > 0 && assetIds.every(id => assets.some(asset => asset.id === id && isDebt(asset.kind)));
}

/** A savings goal in the settings form, with the target amount as typed text. */
export type GoalDraft = Omit<Goal, 'cents'> & { amount: string };
/** The errors of the fields of one savings goal in the settings form. */
export type GoalErrors = { name?: string; amount?: string; assetIds?: string };

const goalFields = { name: 'de naam', amount: 'het streefbedrag', assetIds: 'de meetellende posten' } as const;

/** The error of each field of a savings goal; whether a target of € 0 is allowed depends on the chosen assets. */
export function goalErrors(assets: readonly Asset[], goal: GoalDraft): GoalErrors {
  let amount: string | undefined;
  try {
    const cents = parseCents(goal.amount);
    amount = cents < 0 ? 'Vul een streefbedrag van € 0 of hoger in.'
      : cents === 0 && goal.assetIds.length && !allowsZeroGoal(assets, goal.assetIds) ? 'Een streefbedrag van € 0 kan alleen bij schulden of hypotheken.'
        : undefined;
  } catch (error) {
    amount = error instanceof Error ? error.message : 'Ongeldige invoer.';
  }
  return {
    name: goal.name.trim() ? undefined : 'Geef het spaardoel een naam.',
    amount,
    assetIds: goal.assetIds.length ? undefined : 'Kies minstens één post.',
  };
}

/** The goals from the settings form; throws the first error in screen order, naming the field and the goal. */
export function readGoals(assets: readonly Asset[], goals: readonly GoalDraft[]): Goal[] {
  goals.forEach((goal, index) => {
    const errors = goalErrors(assets, goal);
    for (const field of ['name', 'amount', 'assetIds'] as const) {
      const error = errors[field];
      if (error) {
        const name = goal.name.trim() ? 'spaardoel ' + goal.name.trim() : 'spaardoel ' + (index + 1);
        throw new Error('Controleer ' + goalFields[field] + ' van ' + name + '. ' + error);
      }
    }
  });
  return goals.map(({ id, name, amount, assetIds }) => ({ id, name: name.trim(), cents: parseCents(amount), assetIds }));
}

/**
 * A goal that cannot be saved as it is: changed both here and elsewhere since the version the form started from, or
 * counting a post that was removed elsewhere. undefined is a removed goal.
 */
export type GoalConflict = { reason: 'changed' | 'removedPost'; mine?: Goal; theirs?: Goal };

/** The id of the goal a conflict is about. */
export function conflictId({ mine, theirs }: GoalConflict) {
  return (mine ?? theirs)!.id;
}

/** Goals that cannot be merged without overwriting a change made elsewhere. */
export class GoalConflictError extends Error {
  readonly conflicts: GoalConflict[];
  constructor(conflicts: GoalConflict[]) {
    const many = conflicts.length > 1;
    super('Er is niets opgeslagen. ' + (many ? 'Deze spaardoelen botsen' : 'Dit spaardoel botst')
      + ' met een wijziging in een ander venster of op een ander apparaat.');
    this.conflicts = conflicts;
  }
}

function sameGoal(a: Goal | undefined, b: Goal | undefined) {
  if (!a || !b) {
    return a === b;
  }
  return a.name === b.name && a.cents === b.cents && a.assetIds.length === b.assetIds.length
    && a.assetIds.every(id => b.assetIds.includes(id));
}

/**
 * Merges the goals edited here (mine) and the newest saved goals (theirs), both based on the goals the form started from.
 * A goal changed on one side only takes that change; a goal changed differently on both sides, or one that would count
 * a post that no longer exists, throws a GoalConflictError. Mine keep their order; new goals from elsewhere follow.
 */
export function mergeGoals(base: readonly Goal[], mine: readonly Goal[], theirs: readonly Goal[], assets: readonly Asset[]): Goal[] {
  const byId = (goals: readonly Goal[]) => new Map(goals.map(goal => [goal.id, goal]));
  const was = byId(base);
  const own = byId(mine);
  const other = byId(theirs);
  const known = new Set(assets.map(asset => asset.id));
  const merged: Goal[] = [];
  const conflicts: GoalConflict[] = [];
  for (const id of new Set([...own.keys(), ...other.keys()])) {
    const before = was.get(id);
    const here = own.get(id);
    const there = other.get(id);
    if (sameGoal(here, before) || sameGoal(here, there)) {
      if (there) {
        merged.push(there);
      }
    } else if (!sameGoal(there, before)) {
      conflicts.push({ reason: 'changed', mine: here, theirs: there });
    } else if (here && !here.assetIds.every(assetId => known.has(assetId))) {
      conflicts.push({ reason: 'removedPost', mine: here, theirs: there });
    } else if (here) {
      merged.push(here);
    }
  }
  if (conflicts.length) {
    throw new GoalConflictError(conflicts);
  }
  return merged;
}

export function blank(): Ledger {
  return {
    assets: [], measurements: [], contributions: [], notes: [],
    preferences: { rhythm: 'month', chart: 'line', goals: [], includeDebtReturn: true, milestoneStep: 1_000_000 },
  };
}

export function noteOn(data: Ledger, date: string) {
  return data.notes.find(row => row.date === date)?.text ?? '';
}

export function setNote(data: Ledger, date: string, text: string): Ledger {
  if (!isDate(date)) { throw new Error('Kies een geldige peildatum.'); }
  const clean = text.trim();
  if (clean.length > 1000) { throw new Error('Een notitie mag hoogstens 1000 tekens lang zijn.'); }
  const notes = data.notes.filter(row => row.date !== date);
  if (clean) { notes.push({ date, text: clean }); }
  return { ...data, notes: notes.sort((a, b) => a.date.localeCompare(b.date)) };
}

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) { return false; }
  const time = new Date(value);
  return Number.isFinite(+time) && time.toISOString().slice(0, 10) === value;
}

export function previousMonth(date: string) {
  const last = new Date(date + 'T00:00:00Z');
  last.setUTCDate(0);
  return last.toISOString().slice(0, 10);
}

export function nextMeasurement(date: string, rhythm: Preferences['rhythm']) {
  const start = new Date(date + 'T00:00:00Z');
  if (rhythm === 'week') {
    start.setUTCDate(start.getUTCDate() + 7);
  } else {
    const day = start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth() + 2, 0);
    start.setUTCDate(Math.min(start.getUTCDate(), day));
  }
  return start.toISOString().slice(0, 10);
}

const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
export function euros(cents: number) { return money.format(cents / 100); }
/** A round amount without cents, such as a goal or a milestone: € 250.000; an amount with cents keeps them. */
export function wholeEuros(cents: number) { return euros(cents).replace(/,00$/, ''); }
export function signed(cents: number) { return cents > 0 ? '+' + euros(cents) : euros(cents); }
export function dateLabel(date: string) {
  return new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date));
}
export function inputCents(cents: number) { return (cents / 100).toFixed(2).replace('.', ','); }
export function parseCents(raw: string) {
  // Accept a leading euro sign and spaces as thousands separators, as pasted from a banking app.
  let value = raw.trim().replace(/^(-?)\s*€\s*/, '$1').replace(/^€\s*-/, '-');
  if (/^-?\d{1,3}([ \u00a0\u202f]\d{3})+(,\d{1,2})?$/.test(value)) { value = value.replace(/[ \u00a0\u202f]/g, ''); }
  if (/^-?(\d+|\d{1,3}(\.\d{3})+),\d{1,2}$/.test(value)) { value = value.replace(/\./g, '').replace(',', '.'); }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) { value = value.replace(/\./g, ''); }
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) { throw new Error('Vul een bedrag in, bijvoorbeeld 1.250,50.'); }
  const cents = Math.round(Number(value) * 100);
  if (!validCents(cents)) { throw new Error('Dit bedrag valt buiten het ondersteunde bereik.'); }
  return cents || 0;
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

/** The largest amount, positive or negative, that the ledger accepts: one trillion euros. */
export const maxCents = 100_000_000_000_000;
export function validCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= maxCents;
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
  const liquidRows = rows.filter(row => !isDebt(row.kind) && (row.availability ?? defaultAvailability(row.kind)) !== 'locked');
  const directRows = liquidRows.filter(row => (row.availability ?? defaultAvailability(row.kind)) === 'direct');
  return {
    rows, assets, debts, total: assets - debts, liquidRows, directRows,
    liquid: liquidRows.reduce((sum, row) => sum + row.cents, 0),
    direct: directRows.reduce((sum, row) => sum + row.cents, 0),
  };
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

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function find(data: Ledger, assetId: string) {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { throw new Error('Deze post bestaat niet meer.'); }
  return asset;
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

/** Everything the edit form can change about an asset at once. Leave loan out to keep the current one; null switches it off. */
export type AssetChange = { name: string; color?: string; kind: Kind; availability?: Availability; loan?: Loan | null };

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

export function deleteImpact(data: Ledger, assetId: string) {
  find(data, assetId);
  const goals = data.preferences.goals.filter(goal => goal.assetIds.includes(assetId));
  return {
    measurements: data.measurements.filter(row => row.assetId === assetId).length,
    contributions: data.contributions.filter(row => row.assetId === assetId).length,
    goals: goals.filter(goal => goal.assetIds.length > 1).map(goal => goal.name),
    dropped: goals.filter(goal => goal.assetIds.length === 1).map(goal => goal.name),
  };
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

/** One balance of a bulk entry; contribution is the net contribution up to this date (undefined or null: unknown). */
/** One balance of a series; a contribution of null removes the contribution period that ends on this date, undefined keeps it. */
export type BalanceEntry = { date: string; cents: number; contribution?: number | null };
export type BalanceCheck = BalanceEntry & (
  | { status: 'new' | 'overwrite'; existing?: number; contributionFrom?: string; removedContribution?: number }
  | { status: 'skip'; existing: number }
  | { status: 'invalid'; error: string }
);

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

// Investments always show their return; other assets only after their first recorded contribution.
function tracked(data: Ledger, asset: Asset) {
  return asset.kind === 'investment' || data.contributions.some(row => row.assetId === asset.id);
}

/** Change in value from the net worth perspective: a falling debt is an increase. */
export function netChange(asset: Asset, from: number, to: number) {
  return isDebt(asset.kind) ? from - to : to - from;
}

export function returns(data: Ledger, through = '9999-12-31') {
  return data.assets.filter(row => tracked(data, row)).flatMap(asset => {
    const points = history(data, asset.id);
    // Validation keeps the periods of a post apart, so one pointer over them, sorted, follows the points in date order.
    const periods = data.contributions.filter(row => row.assetId === asset.id && row.to <= through)
      .sort((a, b) => a.from.localeCompare(b.from));
    const byDate = new Map(points.map(row => [row.date, row]));
    let next = 0;
    return points.flatMap((end, index) => {
      if (!index || end.date > through) { return []; }
      while (next < periods.length && periods[next].to < end.date) { next += 1; }
      const period = periods[next];
      const known = period?.to === end.date ? period : undefined;
      if (!known && period && period.from < end.date) { return []; }
      const start = known ? byDate.get(known.from)! : points[index - 1];
      const delta = netChange(asset, start.cents, end.cents);
      return [{
        assetId: asset.id, name: asset.name, debt: isDebt(asset.kind), from: start.date, to: end.date, delta,
        contribution: known?.cents ?? null, gain: known ? delta - known.cents : null,
      }];
    });
  }).sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
}

/** Summed contributions and returns over all known periods, with the return as a percentage of the opening balance plus contributions. */
export function lifetimeReturn(data: Ledger, date: string, assetId?: string) {
  const rows = returns(data, date).filter(row => row.gain !== null &&
    (assetId ? row.assetId === assetId : data.preferences.includeDebtReturn || !row.debt));
  if (!rows.length) { return null; }
  let base = 0;
  const started = new Set<string>();
  for (const row of rows) {
    if (row.debt) { continue; }
    if (!started.has(row.assetId)) {
      started.add(row.assetId);
      base += history(data, row.assetId).find(point => point.date === row.from)!.cents;
    }
    base += row.contribution!;
  }
  const gain = rows.reduce((total, row) => total + row.gain!, 0);
  return {
    contribution: rows.reduce((total, row) => total + row.contribution!, 0),
    gain,
    pct: base > 0 ? Math.round(gain / base * 1000) / 10 : null,
  };
}

export function monthlyReturns(data: Ledger, through: string) {
  const rows = returns(data, through);
  const months = [...new Set(rows.map(row => row.to.slice(0, 7)))];
  const investments = data.assets
    .filter(asset => tracked(data, asset) && (data.preferences.includeDebtReturn || !isDebt(asset.kind)))
    .map(asset => ({
      ...asset,
      openedOn: asset.kind === 'investment' ? history(data, asset.id)[0].date
        : data.contributions.filter(row => row.assetId === asset.id).reduce((first, row) => row.from < first ? row.from : first, '9999-12-31'),
    }));
  return months.flatMap(month => {
    // A contribution on the starting reference date belongs to the previous interval.
    const boundary = previousMonth(month + '-01');
    const last = new Date(month + '-01T00:00:00Z');
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    const lastDay = last.toISOString().slice(0, 10);
    const end = lastDay < through ? lastDay : through;
    let gain = 0;
    let contribution = 0;
    let measured = false;
    for (const asset of investments) {
      let cursor = asset.openedOn > boundary ? asset.openedOn : boundary;
      const assetEnd = asset.closedOn && asset.closedOn < end ? asset.closedOn : end;
      if (cursor >= assetEnd) { continue; }
      for (const row of rows) {
        if (row.assetId !== asset.id || row.from !== cursor || row.to > assetEnd ||
            row.gain === null || row.contribution === null) { continue; }
        gain += row.gain;
        contribution += row.contribution;
        measured = true;
        cursor = row.to;
      }
      if (cursor < assetEnd) { return []; }
    }
    return measured ? [{ month, gain, contribution }] : [];
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
}

/** Where in a ledger validate found a problem: a list and the position of the row in it, counted from 0. */
export type LedgerPlace = { list: 'assets' | 'measurements' | 'contributions' | 'notes' | 'goals' | 'preferences'; index?: number };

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
    if (typeof row.kind !== 'string' || !Object.hasOwn(kinds, row.kind)) { fail(`${label} heeft een onbekende soort`, place); }
    const kind = row.kind as Kind;
    if (row.availability !== undefined && (typeof row.availability !== 'string' || !Object.hasOwn(availabilityLabels, row.availability) || isDebt(kind))) {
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
