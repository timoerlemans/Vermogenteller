import { activeOn, applyRound, closeAsset, contributionEntry, history, inputCents, isDate, nextMeasurement, parseCents, snapshot, type Asset, type Edit, type Ledger } from './ledger.ts'

export type ContributionDraft = { mode: 'unknown' | 'zero' | 'amount'; amount: string }
export type EntryDraft = { balance?: string; contribution?: ContributionDraft }
type ClosureDraft = { confirmed: boolean; contribution?: ContributionDraft; recipientId?: string; recipient?: EntryDraft }

export type ContributionField = { kind: 'hidden' } | { kind: 'aggregate'; from: string } | {
  kind: 'input'
  draft: ContributionDraft
  split?: { from: string; to: string; cents: number; remaining?: number; error?: string }
}

function initialContribution(saved?: number): ContributionDraft {
  if (saved === undefined) return { mode: 'unknown', amount: '' }
  if (saved === 0) return { mode: 'zero', amount: '' }
  return { mode: 'amount', amount: inputCents(saved) }
}

function planContribution(data: Ledger, asset: Asset, date: string, input?: ContributionDraft): {
  field: ContributionField
  read: () => number | null | undefined
} {
  const entry = contributionEntry(data, asset, date)
  if (entry.kind !== 'input') return { field: entry, read: () => undefined }

  function read() {
    if (!input) return undefined
    if (input.mode === 'unknown') return null
    return input.mode === 'zero' ? 0 : parseCents(input.amount)
  }

  const draft = input ?? initialContribution(entry.saved)
  if (!entry.split) return { field: { kind: 'input', draft }, read }

  const { from, to, cents, preview } = entry.split
  let result: ReturnType<typeof preview> | undefined
  try {
    const entered = read()
    if (entered != null) result = preview(entered)
  } catch { /* The amount can be incomplete while typing. */ }

  return { field: { kind: 'input', draft, split: { from, to, cents, ...result } }, read }
}

function splitError(field?: ContributionField) {
  return field?.kind === 'input' ? field.split?.error : undefined
}

export function planUpdate(data: Ledger, date: string, drafts: Record<string, EntryDraft>) {
  const entries = data.assets.filter(asset => activeOn(asset, date)).map(asset => {
    const points = history(data, asset.id)
    const existing = points.find(row => row.date === date)
    const previous = points.findLast(row => row.date < date)
    const draft = Object.hasOwn(drafts, asset.id) ? drafts[asset.id] : undefined
    const balance = draft?.balance ?? (existing ? inputCents(existing.cents) : '')
    const contribution = planContribution(data, asset, date, draft?.contribution)
    return {
      row: { asset, previous, balance, contribution: contribution.field },
      edit(): Edit | undefined {
        if (draft?.balance === undefined && draft?.contribution === undefined) return
        if (!balance.trim()) {
          if (draft?.contribution !== undefined) throw new Error('Vul ook het saldo in voor ' + asset.name + '.')
          return
        }
        return { assetId: asset.id, cents: parseCents(balance), contribution: contribution.read() }
      },
    }
  })
  const latest = data.measurements.reduce((last, row) => row.date > last ? row.date : last, '')
  const error = entries.map(entry => splitError(entry.row.contribution)).find(message => message !== undefined)
  return {
    rows: entries.map(entry => entry.row),
    nextDate: latest ? nextMeasurement(latest, data.preferences.rhythm) : undefined,
    hasSplitError: error !== undefined,
    apply() {
      if (error !== undefined) throw new Error(error)
      const edits = entries.map(entry => entry.edit()).filter(edit => edit !== undefined)
      if (!edits.length) throw new Error('Vul minstens één nieuw of aangepast saldo in.')
      return applyRound(data, date, edits)
    },
  }
}

export function planClosure(data: Ledger, assetId: string, date: string, draft: ClosureDraft) {
  const asset = data.assets.find(row => row.id === assetId)
  const latest = history(data, assetId).at(-1)
  const recipients = isDate(date) ? snapshot(data, date).rows.filter(row => row.id !== assetId) : []
  const target = recipients.find(row => row.id === draft.recipientId)
  const sourceContribution = asset && planContribution(data, asset, date, draft.contribution)
  const targetContribution = target && planContribution(data, target, date, draft.recipient?.contribution)
  const error = splitError(sourceContribution?.field) ?? splitError(targetContribution?.field)
  return {
    latest,
    recipients,
    contribution: sourceContribution?.field,
    recipient: target && targetContribution && { asset: target, contribution: targetContribution.field },
    hasSplitError: error !== undefined,
    apply() {
      if (error !== undefined) throw new Error(error)
      if (!draft.confirmed) throw new Error('Bevestig de nulstand op de sluitingsdatum.')
      if (draft.recipientId && !target) throw new Error('Kies een actieve tegenrekening.')
      const recipient = target && {
        assetId: target.id,
        cents: parseCents(draft.recipient?.balance ?? ''),
        contribution: targetContribution?.read(),
      }
      return closeAsset(data, assetId, date, recipient, sourceContribution?.read())
    },
  }
}
