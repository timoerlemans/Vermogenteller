import { activeOn, applyRound, type BalanceEntry, closeAsset, contributionEntry, history, inputCents, isDate, isDebt, netChange, nextMeasurement, noteOn, parseCents, setNote, snapshot, type Asset, type Edit, type Ledger } from './ledger.ts';

export type ContributionDraft = { mode: 'unknown' | 'zero' | 'amount'; amount: string };
export type EntryDraft = { balance?: string; contribution?: ContributionDraft };
type ClosureDraft = { confirmed: boolean; contribution?: ContributionDraft; recipientId?: string; recipient?: EntryDraft };

export type ContributionField = { kind: 'hidden' } | { kind: 'aggregate'; from: string } | {
  kind: 'input';
  draft: ContributionDraft;
  suggested?: boolean;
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

function planContribution(data: Ledger, asset: Asset, date: string, input?: ContributionDraft, suggest = false, automatic = false): {
  field: ContributionField;
  read: () => number | null | undefined;
} {
  const entry = contributionEntry(data, asset, date);
  if (entry.kind !== 'input') { return { field: entry, read: () => undefined }; }
  // Without a stored contribution we suggest the amount of the previous period, like a fixed monthly contribution.
  const open = !entry.split && entry.saved === undefined;
  const suggestion = suggest && open ? lastContribution(data, asset.id, date) : undefined;
  // Otherwise a new balance counts the whole change as return, unless the user picks 'Weet ik niet'.
  const fallback = suggestion ?? (automatic && open ? 0 : undefined);

  function read() {
    if (!input) { return fallback; }
    if (input.mode === 'unknown') { return null; }
    return input.mode === 'zero' ? 0 : parseCents(input.amount);
  }

  const draft = input ?? initialContribution(entry.saved ?? fallback);
  if (!entry.split) { return { field: { kind: 'input', draft, ...(!input && suggestion !== undefined ? { suggested: true } : {}) }, read }; }

  const { from, to, cents, preview } = entry.split;
  let result: ReturnType<typeof preview> | undefined;
  try {
    const entered = read();
    if (entered != null) { result = preview(entered); }
  } catch { /* The amount can be incomplete while typing. */ }

  return { field: { kind: 'input', draft, split: { from, to, cents, ...result } }, read };
}

function splitError(field?: ContributionField) {
  return field?.kind === 'input' ? field.split?.error : undefined;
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
    const balance = draft?.balance ?? (existing ? inputCents(existing.cents) : '');
    const contribution = planContribution(data, asset, date, draft?.contribution, true, !existing);
    const field = contribution.field;
    const cents = balance.trim() ? attempt(() => parseCents(balance)) : undefined;
    const flow = attempt(contribution.read);
    // A live return is only possible when the contribution period starts exactly at the previous balance.
    const gain = previous && cents !== undefined && field.kind === 'input' && !field.split && typeof flow === 'number'
      ? netChange(asset, previous.cents, cents) - flow : null;
    return {
      row: { asset, previous, balance, contribution: field, gain, flow: typeof flow === 'number' ? flow : null },
      edit(): Edit | undefined {
        if (draft?.balance === undefined && draft?.contribution === undefined) { return; }
        if (!balance.trim()) {
          if (draft?.contribution !== undefined) { throw new Error('Vul ook het saldo in voor ' + asset.name + '.'); }
          return;
        }
        return { assetId: asset.id, cents: parseCents(balance), contribution: contribution.read() };
      },
    };
  });
  const latest = data.measurements.reduce((last, row) => row.date > last ? row.date : last, '');
  const error = entries.map(entry => splitError(entry.row.contribution)).find(message => message !== undefined);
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
    hasSplitError: error !== undefined,
    totals: {
      contribution: counted.reduce((sum, row) => sum + (row.flow ?? 0), 0),
      gain: counted.reduce((sum, row) => sum + (row.gain ?? 0), 0),
      assets: preview?.assets ?? null,
      total: preview?.total ?? null,
    },
    apply() {
      if (error !== undefined) { throw new Error(error); }
      const edits = entries.map(entry => entry.edit()).filter(edit => edit !== undefined);
      if (!edits.length && !changedNote) { throw new Error('Vul minstens één nieuw of aangepast saldo in.'); }
      const next = edits.length ? applyRound(data, date, edits) : data;
      return changedNote ? setNote(next, date, note!) : next;
    },
  };
}

export function planClosure(data: Ledger, assetId: string, date: string, draft: ClosureDraft) {
  const asset = data.assets.find(row => row.id === assetId);
  const latest = history(data, assetId).at(-1);
  const recipients = isDate(date) ? snapshot(data, date).rows.filter(row => row.id !== assetId) : [];
  const target = recipients.find(row => row.id === draft.recipientId);
  const sourceContribution = asset && planContribution(data, asset, date, draft.contribution);
  const targetContribution = target && planContribution(data, target, date, draft.recipient?.contribution);
  const error = splitError(sourceContribution?.field) ?? splitError(targetContribution?.field);
  return {
    latest,
    recipients,
    contribution: sourceContribution?.field,
    recipient: target && targetContribution && { asset: target, contribution: targetContribution.field },
    hasSplitError: error !== undefined,
    apply() {
      if (error !== undefined) { throw new Error(error); }
      if (!draft.confirmed) { throw new Error('Bevestig de nulstand op de sluitingsdatum.'); }
      if (draft.recipientId && !target) { throw new Error('Kies een actieve tegenrekening.'); }
      const recipient = target && {
        assetId: target.id,
        cents: parseCents(draft.recipient?.balance ?? ''),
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

/** Lines with 31-12 of every year from first to last, ready to be completed with a balance. */
export function yearEndLines(first: number, last: number) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1000 || last > 9999 || first > last || last - first > 200) {
    throw new Error('Kies een geldig beginjaar en eindjaar.');
  }
  return Array.from({ length: last - first + 1 }, (_, index) => '31-12-' + (first + index) + '\t').join('\n');
}
