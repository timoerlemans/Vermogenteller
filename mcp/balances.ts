// The writing tool standen_toevoegen: previews a series of balances for one asset and saves them on request.
import { formatBalanceError, proposeBalances, saveBalances } from '../src/balances.ts';
import { history } from '../src/ledger/queries.ts';
import type { Asset, BalanceCheck, BalanceEntry, Ledger, Stored } from '../src/types/ledger.ts';
import { ConflictError, InvalidLedgerError, loadLedger, saveLedger } from '../worker/repository.ts';
import type { Account, BalanceRequest } from './types/tools.ts';

/** Finds an asset by id or by its exact name, ignoring case. */
export function findAsset(data: Ledger, key: string): Asset {
  const byId = data.assets.find(asset => asset.id === key);
  if (byId) { return byId; }
  const name = key.trim().toLowerCase();
  const matches = data.assets.filter(asset => asset.name.trim().toLowerCase() === name);
  if (matches.length === 1) { return matches[0]; }
  const available = data.assets.map(asset => `${asset.name} (${asset.id})`).join(', ') || 'geen';
  throw new Error((matches.length ? `Er zijn meerdere posten met de naam ${key}; gebruik de id.` : `Er is geen post ${key}.`)
    + ' Beschikbare posten: ' + available + '.');
}

/** One row of the preview: the balance, its status and, where relevant, the existing amount, the contribution period, the removed contribution or the error. */
function previewRow(check: BalanceCheck) {
  return {
    date: check.date, cents: check.cents, contribution: check.contribution ?? null, status: check.status,
    ...(check.status === 'invalid' ? { error: check.error } : {}),
    ...(check.status !== 'invalid' && check.existing !== undefined ? { existing: check.existing } : {}),
    ...((check.status === 'new' || check.status === 'overwrite') && check.contributionFrom ? { contributionFrom: check.contributionFrom } : {}),
    ...((check.status === 'new' || check.status === 'overwrite') && check.removedContribution !== undefined ? { removedContribution: check.removedContribution } : {}),
  };
}

/** Checks the balances against the stored ledger, the same way the bulk entry dialog in the app does. */
function previewBalances(stored: Stored, request: BalanceRequest, now: string) {
  const asset = findAsset(stored.data, request.post);
  const overwrite = request.overschrijven ?? false;
  const entries: BalanceEntry[] = request.standen.map(row => ({ date: row.datum, cents: row.centen, contribution: row.inleg }));
  const proposal = proposeBalances(stored.data, asset.id, entries, overwrite, now);
  return {
    asset, proposal,
    summary: { id: asset.id, name: asset.name, kind: asset.kind },
    counts: { ...proposal.counts },
    rows: proposal.rows.map(({ check }) => previewRow(check)),
  };
}

/** The newest balance of an asset, or null if it has none. */
function latestBalance(data: Ledger, assetId: string) {
  const point = history(data, assetId).at(-1);
  return point ? { date: point.date, cents: point.cents } : null;
}

/** The error for a ledger that changed since the preview; the caller throws it. */
function conflictError() {
  return new Error(new ConflictError().message + ' Vraag een nieuwe voorvertoning op.');
}

/**
 * Previews a series of balances for one asset, or saves them when opslaan is set.
 * Saving needs the revision of the preview, so nothing is written if the ledger changed in the meantime.
 */
export async function addBalances({ db, userId }: Account, request: BalanceRequest, now: string) {
  const stored = await loadLedger(db, userId);
  const preview = previewBalances(stored, request, now);
  const { asset, counts, proposal, summary } = preview;
  if (!request.opslaan) {
    return { saved: false, post: summary, revisie: stored.revision, counts, rows: preview.rows };
  }

  if (request.revisie === undefined) { throw new Error('Geef bij opslaan de revisie uit de voorvertoning mee.'); }
  if (counts.invalid) {
    const errors = proposal.errors.map(error => formatBalanceError(error, 'iso'));
    throw new Error(`Er is niets opgeslagen, want ${counts.invalid === 1 ? 'één regel is' : counts.invalid + ' regels zijn'} ongeldig:\n` + errors.join('\n'));
  }
  if (request.revisie !== stored.revision) { throw conflictError(); }
  const outcome = { post: summary, added: counts.new, overwritten: counts.overwrite, skipped: counts.skip };
  if (!proposal.applied) {
    return { saved: false, revisie: stored.revision, ...outcome, latest: latestBalance(stored.data, asset.id) };
  }

  const data = saveBalances(proposal);
  let saved;
  try { saved = await saveLedger(db, userId, request.revisie, data); }
  catch (error) {
    if (error instanceof ConflictError) { throw conflictError(); }
    // The proposal is valid by construction, so this only happens after a bug; it names what was refused.
    if (error instanceof InvalidLedgerError) { throw new Error('De nieuwe standen maken de administratie ongeldig; er is niets opgeslagen. ' + error.message, { cause: error }); }
    throw error;
  }
  return { saved: true, revisie: saved.revision, ...outcome, latest: latestBalance(saved.data, asset.id) };
}
