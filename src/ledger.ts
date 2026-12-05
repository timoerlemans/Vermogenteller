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
export function defaultAvailability(kind: Kind): Availability {
  if (kind === 'savings') { return 'direct'; }
  if (kind === 'investment') { return 'convertible'; }
  return 'locked';
}

export type InterestMethod = 'nominal' | 'effective';
/** One period of a loan: from this date on, the annual rate in thousandths of a percent and the monthly payment in cents. */
export type LoanTerm = { from: string; rate: number; payment: number };
/** debitDay 0 means the last working day (Monday to Friday) of the month; 1 to 31 is a fixed day, capped at the month's end. */
export type Loan = { method: InterestMethod; debitDay: number; terms: LoanTerm[] };
export const maxRate = 30_000;
export type Asset = { id: string; name: string; kind: Kind; availability?: Availability; closedOn?: string; color?: string; loan?: Loan };
export type Measurement = { assetId: string; date: string; cents: number };
export type Contribution = { assetId: string; from: string; to: string; cents: number };
export type Goal = { id: string; name: string; cents: number; assetIds: string[] };
export type Note = { date: string; text: string };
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

export function allowsZeroGoal(assets: readonly Asset[], assetIds: readonly string[]) {
  return assetIds.length > 0 && assetIds.every(id => assets.some(asset => asset.id === id && isDebt(asset.kind)));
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

export function today(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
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

export const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
export function euros(cents: number) { return money.format(cents / 100); }
export function signed(cents: number) { return cents > 0 ? '+' + euros(cents) : euros(cents); }
export function dateLabel(date: string) {
  return new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date));
}
export function inputCents(cents: number) { return (cents / 100).toFixed(2).replace('.', ','); }
export function parseCents(raw: string) {
  let value = raw.trim();
  if (/^-?(\d+|\d{1,3}(\.\d{3})+),\d{1,2}$/.test(value)) { value = value.replace(/\./g, '').replace(',', '.'); }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) { value = value.replace(/\./g, ''); }
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) { throw new Error('Vul een bedrag in, bijvoorbeeld 1.250,50.'); }
  const cents = Math.round(Number(value) * 100);
  if (!validCents(cents)) { throw new Error('Dit bedrag valt buiten het ondersteunde bereik.'); }
  return cents || 0;
}

const rateError = 'Vul de rente in als percentage met hoogstens drie decimalen, bijvoorbeeld 3,875.';

/** Reads a percentage such as 3,875 or 3.875 into thousandths of a percent, without floating point rounding. */
export function parseRate(raw: string) {
  const match = /^(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(raw.trim());
  if (!match) { throw new Error(rateError); }
  const rate = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  if (rate > maxRate) { throw new Error(rateError); }
  return rate;
}

export function rateLabel(rate: number) {
  const whole = Math.floor(rate / 1000);
  const fraction = String(rate % 1000).padStart(3, '0').replace(/0+$/, '');
  return whole + (fraction ? ',' + fraction : '') + '%';
}

function validLoan(value: unknown): value is Loan {
  if (!record(value) || (value.method !== 'nominal' && value.method !== 'effective') ||
      !Number.isInteger(value.debitDay) || (value.debitDay as number) < 0 || (value.debitDay as number) > 31 ||
      !Array.isArray(value.terms) || !value.terms.length) { return false; }
  let previous = '';
  for (const term of value.terms) {
    if (!record(term) || !isDate(term.from) || term.from <= previous ||
        !Number.isInteger(term.rate) || (term.rate as number) < 0 || (term.rate as number) > maxRate ||
        !validCents(term.payment) || term.payment < 0) { return false; }
    previous = term.from;
  }
  return true;
}

function cleanLoan(loan: Loan): Loan {
  return { method: loan.method, debitDay: loan.debitDay, terms: loan.terms.map(term => ({ from: term.from, rate: term.rate, payment: term.payment })) };
}

export function setLoan(data: Ledger, assetId: string, loan: Loan | undefined): Ledger {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { throw new Error('Deze post bestaat niet meer.'); }
  const updated = { ...asset };
  if (loan) {
    if (!isDebt(asset.kind)) { throw new Error('Rente en maandbedrag horen alleen bij een hypotheek of schuld.'); }
    const sorted = { ...loan, terms: [...loan.terms].sort((a, b) => a.from.localeCompare(b.from)) };
    if (!validLoan(sorted)) { throw new Error('Controleer de rente en het maandbedrag: elke periode heeft een eigen ingangsdatum, een rente tot 30% en een maandbedrag van € 0 of meer.'); }
    updated.loan = cleanLoan(sorted);
  } else {
    delete updated.loan;
  }
  return { ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) };
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function debitIn(loan: Loan, year: number, month: number) {
  let day = Math.min(loan.debitDay || 31, daysInMonth(year, month));
  if (loan.debitDay === 0) {
    while ([0, 6].includes(new Date(Date.UTC(year, month - 1, day)).getUTCDay())) { day--; }
  }
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

/** The debit dates d with after < d <= through, in ascending order. */
export function debitDates(loan: Loan, after: string, through: string) {
  const dates: string[] = [];
  let year = Number(after.slice(0, 4));
  let month = Number(after.slice(5, 7));
  while (true) {
    const date = debitIn(loan, year, month);
    if (date > through) { return dates; }
    if (date > after) { dates.push(date); }
    month++;
    if (month > 12) { month = 1; year++; }
  }
}

function monthlyRate(loan: Loan, rate: number) {
  const annual = rate / 100_000;
  return loan.method === 'nominal' ? annual / 12 : (1 + annual) ** (1 / 12) - 1;
}

export type Amortization = { cents: number; paid: number; debits: number; paidOffOn?: string; complete: boolean };

/** Applies every debit after start through the given date: a whole month of interest, then the monthly payment. */
export function amortize(loan: Loan, start: { date: string; cents: number }, through: string): Amortization {
  let cents = start.cents;
  let paid = 0;
  let debits = 0;
  for (const date of debitDates(loan, start.date, through)) {
    const term = loan.terms.findLast(row => row.from <= date);
    if (!term) { return { cents, paid, debits, complete: false }; }
    const interest = Math.round(cents * monthlyRate(loan, term.rate));
    debits++;
    if (term.payment >= cents + interest) {
      return { cents: 0, paid: paid + cents + interest, debits, paidOffOn: date, complete: true };
    }
    cents += interest - term.payment;
    paid += term.payment;
  }
  return { cents, paid, debits, complete: true };
}

export type LoanProjection = { at: { years: 1 | 5 | 10; cents: number }[]; paidOffOn?: string };
export const projectionYears = 50;

function addYears(date: string, years: number) {
  const year = Number(date.slice(0, 4)) + years;
  const month = Number(date.slice(5, 7));
  const day = Math.min(Number(date.slice(8, 10)), daysInMonth(year, month));
  return year + date.slice(4, 8) + String(day).padStart(2, '0');
}

/** The expected balance 1, 5 and 10 years after the start, continuing the last term, and the payoff date within 50 years. */
export function projectLoan(loan: Loan, start: { date: string; cents: number }): LoanProjection | null {
  const first = debitDates(loan, start.date, addYears(start.date, 1))[0];
  if (start.cents === 0 || !first || !loan.terms.some(row => row.from <= first)) { return null; }
  const at = ([1, 5, 10] as const).map(years => ({ years, cents: amortize(loan, start, addYears(start.date, years)).cents }));
  const paidOffOn = amortize(loan, start, addYears(start.date, projectionYears)).paidOffOn;
  return { at, ...(paidOffOn ? { paidOffOn } : {}) };
}

function validCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= 100_000_000_000_000;
}

export function history(data: Ledger, assetId: string) {
  return data.measurements.filter(row => row.assetId === assetId).sort((a, b) => a.date.localeCompare(b.date));
}

export function activeOn(asset: Asset, date: string) {
  return !asset.closedOn || asset.closedOn > date;
}

export function snapshot(data: Ledger, date: string, selected?: string[]) {
  const rows = data.assets.flatMap(asset => {
    if (!activeOn(asset, date) || (selected && !selected.includes(asset.id))) { return []; }
    const point = history(data, asset.id).findLast(row => row.date <= date);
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

export function addAsset(data: Ledger, asset: Asset, date: string, cents: number): Ledger {
  if (!asset.name.trim() || data.assets.some(row => row.id === asset.id)) { throw new Error('Geef de post een naam.'); }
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

export function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function find(data: Ledger, assetId: string) {
  const asset = data.assets.find(row => row.id === assetId);
  if (!asset) { throw new Error('Deze post bestaat niet meer.'); }
  return asset;
}

export function editAsset(data: Ledger, assetId: string, { name, color }: { name: string; color?: string }): Ledger {
  const asset = find(data, assetId);
  if (!name.trim()) { throw new Error('Geef de post een naam.'); }
  if (color !== undefined && !isColor(color)) { throw new Error('Kies een geldige kleur.'); }
  const { color: _old, ...rest } = asset;
  const updated: Asset = { ...rest, name: name.trim(), ...(color ? { color: color.toLowerCase() } : {}) };
  return { ...data, assets: data.assets.map(row => row.id === assetId ? updated : row) };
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

export function moveMeasurement(data: Ledger, assetId: string, from: string, to: string): Ledger {
  if (!isDate(to) || to > today()) { throw new Error('Kies een geldige peildatum tot en met vandaag.'); }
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
export function planMeasurements(data: Ledger, assetId: string, rows: readonly BalanceEntry[], overwrite = false, now = today()) {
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
  return { checks, result: valid ? result : null, count: order.length };
}

/** Adds a series of balances for one asset; see planMeasurements. Throws on the first invalid row. */
export function addMeasurements(data: Ledger, assetId: string, rows: readonly BalanceEntry[], overwrite = false, now = today()): Ledger {
  const plan = planMeasurements(data, assetId, rows, overwrite, now);
  const failed = plan.checks.find(check => check.status === 'invalid');
  if (failed) { throw new Error(dateLabelSafe(failed.date) + ': ' + failed.error); }
  return plan.result!;
}

function dateLabelSafe(date: string) {
  return isDate(date) ? dateLabel(date) : date;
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
    const periods = data.contributions.filter(row => row.assetId === asset.id && row.to <= through);
    return points.flatMap((end, index) => {
      if (!index || end.date > through) { return []; }
      const previous = points[index - 1];
      const known = periods.find(row => row.to === end.date);
      if (!known && periods.some(row => row.from < end.date && end.date < row.to)) { return []; }
      const start = known ? points.find(row => row.date === known.from)! : previous;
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

export function validate(value: unknown): Ledger {
  const error = new Error('De administratie in dit bestand is ongeldig.');
  if (!record(value) || !Array.isArray(value.assets) || !Array.isArray(value.measurements) ||
      !Array.isArray(value.contributions) || !record(value.preferences)) { throw error; }
  const assets = new Map<string, Asset>();
  for (const row of value.assets) {
    if (!record(row) || !nonempty(row.id) || assets.has(row.id) || !nonempty(row.name) ||
        typeof row.kind !== 'string' || !Object.hasOwn(kinds, row.kind) ||
        (row.availability !== undefined && (typeof row.availability !== 'string' || !Object.hasOwn(availabilityLabels, row.availability) || isDebt(row.kind as Kind))) ||
        (row.closedOn !== undefined && !isDate(row.closedOn)) || (row.color !== undefined && !isColor(row.color)) ||
        (row.loan !== undefined && (!isDebt(row.kind as Kind) || !validLoan(row.loan)))) { throw error; }
    assets.set(row.id, { id: row.id, name: row.name, kind: row.kind as Kind, ...(row.availability ? { availability: row.availability as Availability } : {}),
      ...(row.closedOn ? { closedOn: row.closedOn } : {}), ...(row.color ? { color: row.color } : {}),
      ...(row.loan ? { loan: cleanLoan(row.loan as Loan) } : {}) });
  }
  const measurements: Measurement[] = [];
  const dates = new Map<string, Map<string, number>>();
  for (const row of value.measurements) {
    if (!record(row) || typeof row.assetId !== 'string' || !isDate(row.date) || !validCents(row.cents)) { throw error; }
    const asset = assets.get(row.assetId);
    const points = dates.get(row.assetId) ?? new Map<string, number>();
    if (!asset || points.has(row.date) || (isDebt(asset.kind) && row.cents < 0) ||
        (asset.closedOn && row.date > asset.closedOn)) { throw error; }
    points.set(row.date, row.cents);
    dates.set(row.assetId, points);
    measurements.push({ assetId: row.assetId, date: row.date, cents: row.cents });
  }
  for (const asset of assets.values()) {
    const points = dates.get(asset.id);
    if (!points?.size || (asset.closedOn && points.get(asset.closedOn) !== 0)) { throw error; }
  }
  const contributions: Contribution[] = [];
  const endByAsset = new Map<string, string>();
  const intervals: Contribution[] = [];
  for (const row of value.contributions) {
    // Recorded contributions can outlive the investment category.
    if (!record(row) || typeof row.assetId !== 'string' ||
        !isDate(row.from) || !isDate(row.to) || row.from >= row.to || !validCents(row.cents)) { throw error; }
    const points = dates.get(row.assetId);
    if (!points?.has(row.from) || !points.has(row.to)) { throw error; }
    const interval = { assetId: row.assetId, from: row.from, to: row.to, cents: row.cents };
    contributions.push(interval);
    intervals.push(interval);
  }
  for (const row of intervals.sort((a, b) => a.from.localeCompare(b.from))) {
    const previous = endByAsset.get(row.assetId);
    if (previous && previous > row.from) { throw error; }
    endByAsset.set(row.assetId, row.to);
  }
  const notes: Note[] = [];
  const noteDates = new Set<string>();
  const storedNotes = value.notes ?? [];
  if (!Array.isArray(storedNotes)) { throw error; }
  for (const row of storedNotes) {
    if (!record(row) || !isDate(row.date) || typeof row.text !== 'string' || !row.text.trim() ||
        row.text.length > 1000 || noteDates.has(row.date)) { throw error; }
    noteDates.add(row.date);
    notes.push({ date: row.date, text: row.text });
  }
  const { rhythm, chart, goal } = value.preferences;
  const includeDebtReturn = value.preferences.includeDebtReturn ?? true;
  const milestoneStep = value.preferences.milestoneStep ?? 1_000_000;
  if ((rhythm !== 'week' && rhythm !== 'month') || (chart !== 'line' && chart !== 'bar') ||
      typeof includeDebtReturn !== 'boolean' || !milestoneSteps.some(step => step === milestoneStep)) { throw error; }
  const storedGoals = Object.hasOwn(value.preferences, 'goals') ? value.preferences.goals
    : goal === null ? [] : record(goal) ? [{ ...goal, id: 'legacy-goal' }] : undefined;
  if (!Array.isArray(storedGoals)) { throw error; }
  const cleanAssets = [...assets.values()];
  const goalIds = new Set<string>();
  const goals = storedGoals.map((row): Goal => {
    if (!record(row) || !nonempty(row.id) || goalIds.has(row.id) ||
        !nonempty(row.name) || !validCents(row.cents) || row.cents < 0 ||
        !Array.isArray(row.assetIds) || !row.assetIds.length || new Set(row.assetIds).size !== row.assetIds.length ||
        !row.assetIds.every(id => typeof id === 'string' && assets.has(id)) ||
        // Same rule as allowsZeroGoal, but with the map instead of a search through the asset list.
        (row.cents === 0 && !row.assetIds.every(id => isDebt(assets.get(id)!.kind)))) { throw error; }
    goalIds.add(row.id);
    return { id: row.id, name: row.name, cents: row.cents, assetIds: row.assetIds };
  });
  return { assets: cleanAssets, measurements, contributions, notes, preferences: { rhythm, chart, goals, includeDebtReturn, milestoneStep: milestoneStep as number } };
}
