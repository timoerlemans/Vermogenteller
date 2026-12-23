import { isDate, nextMeasurement } from './domain/dates.ts';
import { parseCents } from './domain/money.ts';
import { dateLabel, inputCents } from './format.ts';
import { isDebt } from './ledger/model.ts';
import { err, ok, unwrap } from './domain/result.ts';
import { addAsset, applyRound, nameError, closeAsset, contributionEntry, setNote } from './ledger/operations.ts';
import { activeOn, history, noteOn, snapshot } from './ledger/queries.ts';
import { netChange } from './ledger/returns.ts';
import type { Asset, Edit, Ledger } from './types/ledger.ts';
import { isDebitDay, loanProposal } from './loan.ts';
import { fieldText, problemText } from './messages.ts';
import type { LedgerEdit, MoneyProblem } from './types/problems.ts';
import type { Result } from './types/result.ts';
import type { ClosureDraft, ContributionDefaults, ContributionDraft, ContributionField, EntryDraft, NewAssetDraft } from './types/entryPlanning.ts';

function initialContribution(saved?: number): ContributionDraft {
  if (saved === undefined) { return { mode: 'unknown', amount: '' }; }
  if (saved === 0) { return { mode: 'zero', amount: '' }; }
  return { mode: 'amount', amount: inputCents(saved) };
}

/** The balance of an asset on exactly this date. */
function balanceOn(data: Ledger, assetId: string, date: string) {
  return history(data, assetId).find(row => row.date === date)?.cents;
}

/**
 * The contribution of the previous period, and whether it was the whole change in value. A period in which nothing
 * changed does not tell, so then the period before it decides; otherwise one quiet month would drop the choice.
 */
function lastContribution(data: Ledger, assetId: string, date: string) {
  const periods = data.contributions.filter(row => row.assetId === assetId && row.to < date)
    .sort((a, b) => a.to.localeCompare(b.to))
    .map(row => ({ cents: row.cents, change: balanceOn(data, assetId, row.to)! - balanceOn(data, assetId, row.from)! }));
  const telling = periods.findLast(row => row.cents !== 0 || row.change !== 0);
  return { cents: periods.at(-1)?.cents, difference: telling !== undefined && telling.cents === telling.change };
}

/** The contribution used while the user has not chosen one, and whether it was proposed from the previous period. */
function defaultContribution(data: Ledger, asset: Asset, date: string, unsaved: boolean, defaults: ContributionDefaults, difference?: number) {
  if (!unsaved) { return { cents: undefined, suggested: false }; }
  if (defaults.calculated !== undefined) { return { cents: defaults.calculated, suggested: false, calculated: true }; }
  const last = defaults.suggest ? lastContribution(data, asset.id, date) : undefined;
  if (last?.difference && defaults.automatic) { return { cents: difference, suggested: true, mode: 'difference' as const }; }
  if (last?.cents !== undefined) { return { cents: last.cents, suggested: true }; }
  return { cents: defaults.automatic && defaults.newBalance ? 0 : undefined, suggested: false };
}

function planContribution(data: Ledger, asset: Asset, date: string, input?: ContributionDraft, defaults: ContributionDefaults = {}): {
  field: ContributionField;
  /** The contribution to save: undefined leaves it as it is, null removes it. */
  read: () => Result<number | null | undefined, MoneyProblem>;
} {
  const entry = contributionEntry(data, asset, date);
  if (entry.kind !== 'input') { return { field: entry, read: () => ok(undefined) }; }
  // A zero contribution on a debt would count every repayment as return, so debts are never automatic.
  const automatic = defaults.automatic === true && !isDebt(asset.kind);
  const unsaved = !entry.split && entry.saved === undefined;
  // The whole change in value since the start of the contribution period, which for a split is not always the previous balance.
  const start = balanceOn(data, asset.id, entry.from);
  const difference = defaults.balance !== undefined && start !== undefined ? defaults.balance - start : undefined;
  const fallback = defaultContribution(data, asset, date, unsaved, { ...defaults, automatic }, difference);

  function read(): Result<number | null | undefined, MoneyProblem> {
    if (!input) { return ok(fallback.cents); }
    if (input.mode === 'unknown') { return ok(null); }
    // Without a balance there is no difference yet; the missing balance has an error of its own.
    if (input.mode === 'difference') { return ok(difference); }
    return input.mode === 'zero' ? ok(0) : parseCents(input.amount);
  }

  const draft: ContributionDraft = input ?? ('mode' in fallback ? { mode: 'difference', amount: '' } : initialContribution(entry.saved ?? fallback.cents));
  const labels = { ...(!input && fallback.suggested ? { suggested: true } : {}), ...(!input && 'calculated' in fallback ? { calculated: true } : {}),
    ...(automatic ? { automatic } : {}), ...(draft.mode === 'difference' && difference !== undefined ? { difference } : {}) };
  if (!entry.split) { return { field: { kind: 'input', draft, ...labels }, read }; }

  const { from, to, cents, preview } = entry.split;
  // The amount can be incomplete while typing; the split then shows no remainder.
  const entered = read();
  const remainder = entered.ok && entered.value != null ? preview(entered.value) : undefined;
  const result = remainder && (remainder.ok ? { remaining: remainder.value } : { error: problemText(remainder.error) });
  return { field: { kind: 'input', draft, ...labels, split: { from, to, cents, ...result } }, read };
}

/** The error of a contribution split that does not fit, with the field and the asset, for the summary of a form. */
function splitError(asset: Asset, field?: ContributionField) {
  const error = field?.kind === 'input' ? field.split?.error : undefined;
  return error && 'Controleer ' + contributionName(asset) + ' van ' + asset.name + '. ' + error;
}

/** The error of a typed contribution amount. */
function amountError(draft?: ContributionDraft) {
  const cents = draft?.mode === 'amount' ? parseCents(draft.amount) : undefined;
  return cents && !cents.ok ? problemText(cents.error) : undefined;
}

function contributionName(asset: Asset) {
  return isDebt(asset.kind) ? 'het betaalde bedrag' : 'de netto-inleg';
}

/** The ledger after an edit; a refused edit throws its text, as the first error of the form. */
function applied(edit: LedgerEdit): Ledger {
  if (!edit.ok) { throw new Error(problemText(edit.error)); }
  return edit.value;
}

export function planUpdate(data: Ledger, date: string, drafts: Record<string, EntryDraft>, note?: string) {
  const entries = data.assets.filter(asset => activeOn(asset, date)).map(asset => {
    const points = history(data, asset.id);
    const existing = points.find(row => row.date === date);
    const previous = points.findLast(row => row.date < date);
    const draft = Object.hasOwn(drafts, asset.id) ? drafts[asset.id] : undefined;
    const proposal = loanProposal(asset, points, date);
    const balance = draft?.balance ?? (existing ? inputCents(existing.cents) : proposal ? inputCents(proposal.cents) : '');
    const parsed = balance.trim() ? parseCents(balance) : undefined;
    const cents = parsed?.ok ? parsed.value : undefined;
    const contribution = planContribution(data, asset, date, draft?.contribution,
      { suggest: true, automatic: true, newBalance: !existing, balance: cents, ...(proposal ? { calculated: proposal.paid } : {}) });
    const field = contribution.field;
    const typed = draft?.contribution;
    // A contribution without a balance cannot be saved; the field shows this once it is left or the form is submitted.
    const balanceError = parsed ? fieldText(parsed.ok ? undefined : parsed.error)
      : typed !== undefined ? 'Vul ook het saldo in.' : undefined;
    // Only the user's own amount can be invalid; a proposed or saved contribution always parses.
    const contributionError = amountError(typed);
    const read = contribution.read();
    const flow = read.ok ? read.value : undefined;
    // A live return is only possible when the contribution period starts exactly at the previous balance.
    const gain = previous && cents !== undefined && field.kind === 'input' && !field.split && typeof flow === 'number'
      ? netChange(asset, previous.cents, cents) - flow : null;
    return {
      row: {
        asset, previous, balance, balanceError, contribution: field, contributionError, gain, flow: typeof flow === 'number' ? flow : null,
        ...(proposal ? { calculated: { debits: proposal.debits, payment: proposal.payment } } : {}),
        debitDay: isDebitDay(asset, date),
      },
      /** The edit of this asset, none when nothing is entered, or the text of the first error. */
      edit(): Result<Edit | undefined, string> {
        if (draft?.balance === undefined && draft?.contribution === undefined && !proposal) { return ok(undefined); }
        if (!balance.trim()) {
          return draft?.contribution !== undefined ? err('Vul ook het saldo in voor ' + asset.name + '.') : ok(undefined);
        }
        if (balanceError) { return err('Controleer het saldo van ' + asset.name + '. ' + balanceError); }
        if (contributionError) { return err('Controleer ' + contributionName(asset) + ' van ' + asset.name + '. ' + contributionError); }
        return ok({ assetId: asset.id, cents: cents!, contribution: unwrap(read) });
      },
    };
  });
  const latest = data.measurements.reduce((last, row) => row.date > last ? row.date : last, '');
  const rows = entries.map(entry => entry.row);
  const changedNote = note !== undefined && note.trim() !== noteOn(data, date);
  const read = entries.map(entry => entry.edit());
  const edits = read.flatMap(edit => edit.ok && edit.value ? [edit.value] : []);
  const round = read.every(edit => edit.ok) ? edits.length ? applyRound(data, date, edits) : ok(data) : undefined;
  const preview = round?.ok ? snapshot(round.value, date) : undefined;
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
      for (const [index, entry] of entries.entries()) {
        const split = splitError(entry.row.asset, entry.row.contribution);
        if (split) { throw new Error(split); }
        const edit = read[index];
        if (!edit.ok) { throw new Error(edit.error); }
      }
      if (!edits.length && !changedNote) { throw new Error('Vul minstens één nieuw of aangepast saldo in.'); }
      const next = edits.length ? applyRound(data, date, edits) : ok(data);
      return applied(next.ok && changedNote ? setNote(next.value, date, note!) : next);
    },
  };
}

/** The form to add an asset: the error of each field, and the ledger with the new asset when every field is valid. */
export function planNewAsset(data: Ledger, draft: NewAssetDraft, now: string) {
  const debt = isDebt(draft.kind);
  const balanceName = debt ? 'de openstaande schuld' : 'de beginstand';
  const parsed = parseCents(draft.balance);
  const balanceError = parsed.ok ? undefined : problemText(parsed.error);
  const cents = parsed.ok ? parsed.value : undefined;
  const errors = {
    name: fieldText(nameError(draft.name)),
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
      return applied(addAsset(data, asset, draft.date, cents!));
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
  const parsed = target ? parseCents(balance) : undefined;
  const balanceCents = parsed?.ok ? parsed.value : undefined;
  const balanceError = parsed && !parsed.ok ? problemText(parsed.error) : undefined;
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
        contribution: targetContribution && unwrap(targetContribution.read()),
      };
      return applied(closeAsset(data, assetId, date, recipient, sourceContribution && unwrap(sourceContribution.read())));
    },
  };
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
