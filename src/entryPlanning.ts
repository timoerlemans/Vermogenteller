import { isDate, nextMeasurement } from './domain/dates.ts';
import { parseCents } from './domain/money.ts';
import { dateLabel, inputCents } from './format.ts';
import { isDebt } from './ledger/model.ts';
import { addAsset, applyRound, failure, nameError, closeAsset, contributionEntry, setNote } from './ledger/operations.ts';
import { activeOn, history, noteOn, snapshot } from './ledger/queries.ts';
import { netChange } from './ledger/returns.ts';
import type { Availability, Kind, BalanceEntry, Asset, Edit, Ledger } from './types/ledger.ts';
import { isDebitDay, loanProposal } from './loan.ts';

/** 'zero' means no net contribution, so the whole change in value counts as return. */
export type ContributionDraft = { mode: 'unknown' | 'zero' | 'amount'; amount: string };
export type EntryDraft = { balance?: string; contribution?: ContributionDraft };
type ClosureDraft = { confirmed: boolean; contribution?: ContributionDraft; recipientId?: string; recipient?: EntryDraft };

export type ContributionField = { kind: 'hidden' } | { kind: 'aggregate'; from: string } | {
  kind: 'input';
  draft: ContributionDraft;
  suggested?: boolean;
  /** Proposed from the monthly payment of a loan. */
  calculated?: boolean;
  /** The 'zero' choice is offered as calculating the return automatically. */
  automatic?: boolean;
  split?: { from: string; to: string; cents: number; remaining?: number; error?: string };
};

function initialContribution(saved?: number): ContributionDraft {
  if (saved === undefined) { return { mode: 'unknown', amount: '' }; }
  if (saved === 0) { return { mode: 'zero', amount: '' }; }
  return { mode: 'amount', amount: inputCents(saved) };
}

function lastContribution(data: Ledger, assetId: string, date: string) {
  return data.contributions.filter(row => row.assetId === assetId && row.to < date)
    .sort((a, b) => a.to.localeCompare(b.to)).at(-1)?.cents;
}

type ContributionDefaults = {
  /** Proposes the contribution of the previous period, like a fixed monthly contribution. */
  suggest?: boolean;
  /** Offers 'zero' as an automatic return and, for a new balance, picks it by default. */
  automatic?: boolean;
  newBalance?: boolean;
  /** The amount paid on a loan since the previous balance, which goes before the previous period's contribution. */
  calculated?: number;
};

/** The contribution used while the user has not chosen one, and whether it was proposed from the previous period. */
function defaultContribution(data: Ledger, asset: Asset, date: string, unsaved: boolean, defaults: ContributionDefaults) {
  if (!unsaved) { return { cents: undefined, suggested: false }; }
  if (defaults.calculated !== undefined) { return { cents: defaults.calculated, suggested: false, calculated: true }; }
  const suggestion = defaults.suggest ? lastContribution(data, asset.id, date) : undefined;
  if (suggestion !== undefined) { return { cents: suggestion, suggested: true }; }
  return { cents: defaults.automatic && defaults.newBalance ? 0 : undefined, suggested: false };
}

function planContribution(data: Ledger, asset: Asset, date: string, input?: ContributionDraft, defaults: ContributionDefaults = {}): {
  field: ContributionField;
  read: () => number | null | undefined;
} {
  const entry = contributionEntry(data, asset, date);
  if (entry.kind !== 'input') { return { field: entry, read: () => undefined }; }
  // A zero contribution on a debt would count every repayment as return, so debts are never automatic.
  const automatic = defaults.automatic === true && !isDebt(asset.kind);
  const unsaved = !entry.split && entry.saved === undefined;
  const fallback = defaultContribution(data, asset, date, unsaved, { ...defaults, automatic });

  function read() {
    if (!input) { return fallback.cents; }
    if (input.mode === 'unknown') { return null; }
    return input.mode === 'zero' ? 0 : parseCents(input.amount);
  }

  const draft = input ?? initialContribution(entry.saved ?? fallback.cents);
  const labels = { ...(!input && fallback.suggested ? { suggested: true } : {}), ...(!input && 'calculated' in fallback ? { calculated: true } : {}),
    ...(automatic ? { automatic } : {}) };
  if (!entry.split) { return { field: { kind: 'input', draft, ...labels }, read }; }

  const { from, to, cents, preview } = entry.split;
  let result: ReturnType<typeof preview> | undefined;
  try {
    const entered = read();
    if (entered != null) { result = preview(entered); }
  } catch { /* The amount can be incomplete while typing. */ }

  return { field: { kind: 'input', draft, ...labels, split: { from, to, cents, ...result } }, read };
}

/** The error of a contribution split that does not fit, with the field and the asset, for the summary of a form. */
function splitError(asset: Asset, field?: ContributionField) {
  const error = field?.kind === 'input' ? field.split?.error : undefined;
  return error && 'Controleer ' + contributionName(asset) + ' van ' + asset.name + '. ' + error;
}

/** The error of a typed contribution amount. */
function amountError(draft?: ContributionDraft) {
  return draft?.mode === 'amount' ? failure(() => parseCents(draft.amount)) : undefined;
}

function contributionName(asset: Asset) {
  return isDebt(asset.kind) ? 'het betaalde bedrag' : 'de netto-inleg';
}

function attempt<T>(run: () => T) {
  try { return run(); } catch { return undefined; }
}

export function planUpdate(data: Ledger, date: string, drafts: Record<string, EntryDraft>, note?: string) {
  const entries = data.assets.filter(asset => activeOn(asset, date)).map(asset => {
    const points = history(data, asset.id);
    const existing = points.find(row => row.date === date);
    const previous = points.findLast(row => row.date < date);
    const draft = Object.hasOwn(drafts, asset.id) ? drafts[asset.id] : undefined;
    const proposal = loanProposal(asset, points, date);
    const balance = draft?.balance ?? (existing ? inputCents(existing.cents) : proposal ? inputCents(proposal.cents) : '');
    const contribution = planContribution(data, asset, date, draft?.contribution,
      { suggest: true, automatic: true, newBalance: !existing, ...(proposal ? { calculated: proposal.paid } : {}) });
    const field = contribution.field;
    const cents = balance.trim() ? attempt(() => parseCents(balance)) : undefined;
    const typed = draft?.contribution;
    // A contribution without a balance cannot be saved; the field shows this once it is left or the form is submitted.
    const balanceError = balance.trim() ? cents === undefined ? failure(() => parseCents(balance)) : undefined
      : typed !== undefined ? 'Vul ook het saldo in.' : undefined;
    // Only the user's own amount can be invalid; a proposed or saved contribution always parses.
    const contributionError = amountError(typed);
    const flow = attempt(contribution.read);
    // A live return is only possible when the contribution period starts exactly at the previous balance.
    const gain = previous && cents !== undefined && field.kind === 'input' && !field.split && typeof flow === 'number'
      ? netChange(asset, previous.cents, cents) - flow : null;
    return {
      row: {
        asset, previous, balance, balanceError, contribution: field, contributionError, gain, flow: typeof flow === 'number' ? flow : null,
        ...(proposal ? { calculated: { debits: proposal.debits, payment: proposal.payment } } : {}),
        debitDay: isDebitDay(asset, date),
      },
      edit(): Edit | undefined {
        if (draft?.balance === undefined && draft?.contribution === undefined && !proposal) { return; }
        if (!balance.trim()) {
          if (draft?.contribution !== undefined) { throw new Error('Vul ook het saldo in voor ' + asset.name + '.'); }
          return;
        }
        if (balanceError) { throw new Error('Controleer het saldo van ' + asset.name + '. ' + balanceError); }
        if (contributionError) { throw new Error('Controleer ' + contributionName(asset) + ' van ' + asset.name + '. ' + contributionError); }
        return { assetId: asset.id, cents: parseCents(balance), contribution: contribution.read() };
      },
    };
  });
  const latest = data.measurements.reduce((last, row) => row.date > last ? row.date : last, '');
  const rows = entries.map(entry => entry.row);
  const changedNote = note !== undefined && note.trim() !== noteOn(data, date);
  const preview = attempt(() => {
    const edits = entries.map(entry => entry.edit()).filter(edit => edit !== undefined);
    return snapshot(edits.length ? applyRound(data, date, edits) : data, date);
  });
  const counted = rows.filter(row => data.preferences.includeDebtReturn || !isDebt(row.asset.kind));
  return {
    rows,
    nextDate: latest ? nextMeasurement(latest, data.preferences.rhythm) : undefined,
    hasSplitError: rows.some(row => splitError(row.asset, row.contribution) !== undefined),
    totals: {
      contribution: counted.reduce((sum, row) => sum + (row.flow ?? 0), 0),
      gain: counted.reduce((sum, row) => sum + (row.gain ?? 0), 0),
      assets: preview?.assets ?? null,
      total: preview?.total ?? null,
    },
    apply() {
      // Per asset in screen order, so the summary names the same asset as the first field that shows an error.
      const edits = entries.map(entry => {
        const split = splitError(entry.row.asset, entry.row.contribution);
        if (split) { throw new Error(split); }
        return entry.edit();
      }).filter(edit => edit !== undefined);
      if (!edits.length && !changedNote) { throw new Error('Vul minstens één nieuw of aangepast saldo in.'); }
      const next = edits.length ? applyRound(data, date, edits) : data;
      return changedNote ? setNote(next, date, note!) : next;
    },
  };
}

export type NewAssetDraft = { name: string; kind: Kind; availability?: Availability; date: string; balance: string };

/** The form to add an asset: the error of each field, and the ledger with the new asset when every field is valid. */
export function planNewAsset(data: Ledger, draft: NewAssetDraft, now: string) {
  const debt = isDebt(draft.kind);
  const balanceName = debt ? 'de openstaande schuld' : 'de beginstand';
  const balanceError = failure(() => parseCents(draft.balance));
  const cents = balanceError === undefined ? parseCents(draft.balance) : undefined;
  const errors = {
    name: nameError(draft.name),
    date: !isDate(draft.date) ? 'Kies de datum van de beginstand.'
      : draft.date > now ? 'Kies voor de beginstand een datum tot en met vandaag.' : undefined,
    balance: balanceError ?? (debt && cents !== undefined && cents < 0 ? 'Vul de openstaande schuld in als positief bedrag.' : undefined),
  };
  return {
    errors,
    /** Throws the first error in screen order, naming the field; id is the id of the new asset. */
    apply(id: string) {
      if (errors.name) { throw new Error(errors.name); }
      if (errors.date) { throw new Error(errors.date); }
      if (errors.balance) { throw new Error('Controleer ' + balanceName + '. ' + errors.balance); }
      const asset = { id, name: draft.name.trim(), kind: draft.kind, ...(draft.availability ? { availability: draft.availability } : {}) };
      return addAsset(data, asset, draft.date, cents!);
    },
  };
}

export function planClosure(data: Ledger, assetId: string, date: string, draft: ClosureDraft, now: string) {
  const asset = data.assets.find(row => row.id === assetId);
  const latest = history(data, assetId).at(-1);
  const recipients = isDate(date) ? snapshot(data, date).rows.filter(row => row.id !== assetId) : [];
  const target = recipients.find(row => row.id === draft.recipientId);
  const sourceContribution = asset && planContribution(data, asset, date, draft.contribution);
  const targetContribution = target && planContribution(data, target, date, draft.recipient?.contribution);
  const balance = draft.recipient?.balance ?? '';
  const balanceCents = target ? attempt(() => parseCents(balance)) : undefined;
  const balanceError = target && balanceCents === undefined ? failure(() => parseCents(balance)) : undefined;
  const errors = {
    date: !isDate(date) ? 'Kies de sluitingsdatum.'
      : latest && date < latest.date ? 'Kies een sluitingsdatum op of na de laatste stand van ' + dateLabel(latest.date) + '.'
        : date > now ? 'Kies een sluitingsdatum tot en met vandaag.' : undefined,
    confirmed: draft.confirmed ? undefined : 'Bevestig de eindstand van € 0.',
    contribution: amountError(draft.contribution),
    balance: balanceError ?? (target && isDebt(target.kind) && balanceCents! < 0 ? 'Vul de openstaande schuld in als positief bedrag.' : undefined),
    recipientContribution: target ? amountError(draft.recipient?.contribution) : undefined,
  };
  const sourceSplit = asset && splitError(asset, sourceContribution?.field);
  const targetSplit = target && splitError(target, targetContribution?.field);
  return {
    latest,
    recipients,
    errors,
    contribution: sourceContribution?.field,
    recipient: target && targetContribution && { asset: target, contribution: targetContribution.field },
    hasSplitError: sourceSplit !== undefined || targetSplit !== undefined,
    /** Throws the first error in screen order, naming the field and, where it matters, the asset. */
    apply() {
      if (errors.date) { throw new Error(errors.date); }
      if (errors.confirmed) { throw new Error(errors.confirmed); }
      if (asset && errors.contribution) { throw new Error('Controleer ' + contributionName(asset) + ' van ' + asset.name + '. ' + errors.contribution); }
      if (sourceSplit) { throw new Error(sourceSplit); }
      if (draft.recipientId && !target) { throw new Error('Kies een actieve tegenrekening.'); }
      if (target && errors.balance) { throw new Error('Controleer het nieuwe saldo van ' + target.name + '. ' + errors.balance); }
      if (target && errors.recipientContribution) {
        throw new Error('Controleer ' + contributionName(target) + ' van ' + target.name + '. ' + errors.recipientContribution);
      }
      if (targetSplit) { throw new Error(targetSplit); }
      const recipient = target && {
        assetId: target.id,
        cents: balanceCents!,
        contribution: targetContribution?.read(),
      };
      return closeAsset(data, assetId, date, recipient, sourceContribution?.read());
    },
  };
}

export type ParsedLine = { line: number; text: string } & ({ entry: BalanceEntry } | { error: string });

/** Reads a date as YYYY-MM-DD or as D-M-YYYY (also with / or . as separator). */
export function parseDate(raw: string) {
  const value = raw.trim();
  if (isDate(value)) { return value; }
  const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if (!match) { return null; }
  const date = [match[3], match[2].padStart(2, '0'), match[1].padStart(2, '0')].join('-');
  return isDate(date) ? date : null;
}

function parseAmount(raw: string) {
  return parseCents(raw.replace(/€/g, '').replace(/\s/g, ''));
}

/**
 * Parses balances pasted from a spreadsheet: one line per reference date with the date, the balance and
 * optionally the net contribution, separated by a tab or a semicolon. A header line at the top is skipped.
 */
export function parseBalanceLines(text: string): ParsedLine[] {
  const parsed: ParsedLine[] = [];
  let first = true;
  text.split(/\r?\n/).forEach((text, index) => {
    if (!text.trim()) { return; }
    const [date, balance, contribution, ...rest] = text.split(/\t|;/).map(part => part.trim());
    const line = index + 1;
    const header = first && !/\d/.test(date);
    first = false;
    if (header) { return; }
    const fail = (error: string) => { parsed.push({ line, text, error }); };
    const day = parseDate(date);
    if (!day) { return fail('Vul een datum in, bijvoorbeeld 31-12-2024.'); }
    if (!balance) { return fail('Vul een saldo in.'); }
    if (rest.some(Boolean)) { return fail('Gebruik hoogstens drie kolommen: datum, saldo en netto-inleg.'); }
    try {
      const entry: BalanceEntry = { date: day, cents: parseAmount(balance) };
      if (contribution) { entry.contribution = parseAmount(contribution); }
      parsed.push({ line, text, entry });
    } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
  });
  return parsed;
}

const firstYear = 1000;
const lastYear = 9999;
const maxYearSpan = 200;

/** The errors of the fields of a range of years, typed as text, by the same rules as yearEndLines. */
export function yearRangeErrors(first: string, last: string) {
  const year = (raw: string) => /^\d{4}$/.test(raw.trim()) ? Number(raw) : undefined;
  const yearError = (value: number | undefined, example: string) => value === undefined ? 'Vul een jaartal in, bijvoorbeeld ' + example + '.'
    : value < firstYear ? 'Vul een jaartal vanaf ' + firstYear + ' in.' : undefined;
  const from = year(first), to = year(last);
  const bothValid = from !== undefined && to !== undefined && from >= firstYear && to >= firstYear;
  return {
    first: yearError(from, '2015'),
    last: yearError(to, '2024')
      ?? (bothValid && to < from ? 'Kies een eindjaar op of na het beginjaar.'
        : bothValid && to - from > maxYearSpan ? 'Kies hoogstens ' + maxYearSpan + ' jaar.' : undefined),
  };
}

/** Lines with 31-12 of every year from first to last, ready to be completed with a balance. */
export function yearEndLines(first: number, last: number) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < firstYear || last > lastYear || first > last || last - first > maxYearSpan) {
    throw new Error('Kies een geldig beginjaar en eindjaar.');
  }
  return Array.from({ length: last - first + 1 }, (_, index) => '31-12-' + (first + index) + '\t').join('\n');
}
