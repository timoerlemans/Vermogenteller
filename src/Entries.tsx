import { useState, type FormEvent } from 'react'
import { ArrowRight, CalendarDays, Check, ChevronDown, Pencil, Plus } from 'lucide-react'
import { planClosure, planUpdate, type ContributionDraft, type ContributionField as ContributionFieldPlan, type EntryDraft } from './entryPlanning.ts'
import { availabilityLabels, defaultAvailability, type Availability, addAsset, changeCategory, dateLabel, euros, history, isDebt, kinds, moveMeasurement, noteOn, parseCents, signed, today, type Asset, type Kind, type Ledger, type Measurement } from './ledger.ts'
import { AssetIcon, Dialog, Empty, errorText } from './ui.tsx'

type Save = (next: Ledger, message: string) => Promise<void>

function Amount({ label, value, onChange, required = false }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean
}) {
  return <label className="field"><span>{label}</span><div className="amount-input"><span aria-hidden="true">€</span>
    <input inputMode="decimal" value={value} onChange={event => onChange(event.target.value)} placeholder="0,00" required={required} />
  </div></label>
}

function CategoryField({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  return <label className="field">Categorie<select value={kind} onChange={event => onChange(event.target.value as Kind)}>
    {Object.entries(kinds).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
  </select></label>
}

function AvailabilityField({ kind, value, onChange }: { kind: Kind; value?: Availability; onChange: (value: Availability) => void }) {
  if (isDebt(kind)) return null
  return <label className="field">Beschikbaarheid<select value={value ?? defaultAvailability(kind)} onChange={event => onChange(event.target.value as Availability)}>
    {Object.entries(availabilityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>
}

export function AddDialog({ data, onClose, save }: { data: Ledger; onClose: () => void; save: Save }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Kind>('savings')
  const [availability, setAvailability] = useState<Availability>()
  const [date, setDate] = useState(today)
  const [balance, setBalance] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await save(addAsset(data, { id: crypto.randomUUID(), name: name.trim(), kind, ...(availability ? { availability } : {}) }, date, parseCents(balance)), 'Post toegevoegd.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <Dialog title="Post toevoegen" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <label className="field">Naam<input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="Bijvoorbeeld Spaarrekening" autoFocus required /></label>
      <CategoryField kind={kind} onChange={value => { setKind(value); setAvailability(undefined) }} />
      <AvailabilityField kind={kind} value={availability} onChange={setAvailability} />
      {kind === 'mortgage' && <p className="field-note">Voeg de woningwaarde apart toe onder Vastgoed.</p>}
      <label className="field">Datum beginstand<input type="date" value={date} max={today()} onChange={event => setDate(event.target.value)} required /></label>
      <Amount label={isDebt(kind) ? 'Openstaande schuld' : 'Beginstand'} value={balance} onChange={setBalance} required />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy}><Plus size={17} /> Toevoegen</button></div>
    </form>
  </Dialog>
}

function ContributionField({ field, debt = false, onChange }: {
  field: ContributionFieldPlan; debt?: boolean; onChange: (draft: ContributionDraft) => void
}) {
  const label = debt ? 'Netto-aflossing' : 'Netto-inleg'
  if (field.kind === 'hidden') return null
  if (field.kind === 'aggregate') return <p className="field-note">Voor deze datum is alleen de totale inleg vanaf {dateLabel(field.from)} bekend. Bewerk een tussenliggende meting om de inleg te verdelen.</p>
  const { draft, split } = field
  return <div className="flow-fields">
    {split && <p className="field-note">De totale inleg van {dateLabel(split.from)} t/m {dateLabel(split.to)} is {euros(split.cents)}. Vul in welk deel vóór of op deze peildatum viel.</p>}
    <label className="field">{label}<select aria-label={label} value={draft.mode} onChange={event => onChange({ ...draft, mode: event.target.value as ContributionDraft['mode'] })}>
      <option value="unknown">Weet ik niet</option><option value="zero">€ 0</option><option value="amount">Bedrag invoeren</option>
    </select></label>
    {draft.mode === 'amount' && <Amount label={'Bedrag ' + label.toLowerCase()} value={draft.amount} onChange={amount => onChange({ ...draft, amount })} required />}
    <p className="field-note">{debt ? 'Afgelost min opnieuw geleend. Een negatief bedrag betekent dat je meer hebt geleend.'
      : 'Ingelegd min opgenomen. Een negatief bedrag betekent dat je meer hebt opgenomen.'}
      {field.suggested && ' Voorgesteld op basis van de vorige periode.'}</p>
    {split?.remaining !== undefined && <p className="field-note">Resterende inleg t/m {dateLabel(split.to)} is {euros(split.remaining)}.</p>}
    {split?.error && <p className="error" role="alert">{split.error}</p>}
    {split && draft.mode === 'unknown' && <p className="field-note">Het rendement over de oorspronkelijke periode blijft beschikbaar.</p>}
  </div>
}

export function Update({ data, date, setDate, save, add, complete }: {
  data: Ledger; date: string; setDate: (date: string) => void; save: Save; add: () => void; complete: () => void
}) {
  return <>
    <div className="section-heading"><div><h1>Bijwerken</h1><p>Leg de saldi vast van de posten die je hebt gecontroleerd.</p></div>
      {data.assets.length > 0 && <label className="date-control"><span>Peildatum</span><input type="date" value={date} max={today()}
        onChange={event => { if (event.target.value && event.target.validity.valid) setDate(event.target.value) }} /></label>}
    </div>
    {data.assets.length ? <UpdateForm key={date} data={data} date={date} save={save} complete={complete} />
      : <Empty title="Voeg eerst een post toe" action={<button className="button primary" onClick={add}><Plus size={18} /> Post toevoegen</button>}>
        Daarna kun je op elke peildatum een stand vastleggen.
      </Empty>}
  </>
}

function UpdateForm({ data, date, save, complete }: { data: Ledger; date: string; save: Save; complete: () => void }) {
  const [drafts, setDrafts] = useState<Record<string, EntryDraft>>({})
  const [note, setNote] = useState(() => noteOn(data, date))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const plan = planUpdate(data, date, drafts, note)

  function changeDraft(assetId: string, patch: EntryDraft) {
    setDrafts(old => ({ ...old, [assetId]: { ...old[assetId], ...patch } }))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await save(plan.apply(), 'Standen opgeslagen.')
      complete()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  if (!plan.rows.length) return <Empty title="Geen openstaande posten">Kies een eerdere datum om historische saldi te corrigeren.</Empty>
  return <form onSubmit={submit}>
    <div className="entry-grid">
      {plan.rows.map(({ asset, previous, balance, contribution, gain }) => (
        <article key={asset.id} className="panel entry-card">
          <div className="entry-heading"><AssetIcon kind={asset.kind} /><div><h2>{asset.name}</h2><p>{kinds[asset.kind]}</p></div></div>
          <p className="entry-last">{previous
            ? <>Vorige stand <strong>{euros(previous.cents)}</strong> op {dateLabel(previous.date)}</>
            : 'Geen eerdere stand op deze peildatum.'}</p>
          <Amount label={isDebt(asset.kind) ? 'Openstaande schuld' : 'Saldo op de peildatum'} value={balance}
            onChange={value => changeDraft(asset.id, { balance: value })} />
          <ContributionField field={contribution} debt={isDebt(asset.kind)}
            onChange={value => changeDraft(asset.id, { contribution: value })} />
          {gain !== null && <p className={'entry-gain ' + (gain < 0 ? 'negative' : 'positive')}>
            {isDebt(asset.kind) && gain <= 0 ? 'Rente ' + euros(-gain) : 'Rendement ' + signed(gain)}</p>}
        </article>
      ))}
    </div>
    <div className="panel entry-totals">
      <dl>
        <div><dt>Inleg</dt><dd>{signed(plan.totals.contribution)}</dd></div>
        <div><dt>Rendement</dt><dd>{signed(plan.totals.gain)}</dd></div>
        <div><dt>Vóór schulden</dt><dd>{plan.totals.assets === null ? '–' : euros(plan.totals.assets)}</dd></div>
        <div><dt>Na schulden</dt><dd>{plan.totals.total === null ? '–' : euros(plan.totals.total)}</dd></div>
      </dl>
      <label className="field">Notitie bij deze peildatum<textarea value={note} maxLength={1000} rows={2}
        onChange={event => setNote(event.target.value)} placeholder="Bijvoorbeeld: vakantie betaald, even minder ingelegd." /></label>
    </div>
    <div className="save-row">
      {plan.nextDate && <p>Volgende bijwerkdatum volgens je meetritme {dateLabel(plan.nextDate)}</p>}
      <button className="button primary" disabled={busy || plan.hasSplitError}><Check size={18} /> Standen opslaan</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </form>
}

export function Assets({ data, add, edit, save, preview }: {
  data: Ledger; add: () => void; edit: (date: string) => void; save: Save; preview: boolean
}) {
  const [closing, setClosing] = useState<Asset | null>(null)
  const [editingCategory, setEditingCategory] = useState<Asset | null>(null)
  const [moving, setMoving] = useState<{ asset: Asset; point: Measurement } | null>(null)
  return <>
    <div className="section-heading"><div><h1>Bezittingen</h1><p>Beheer je rekeningen, beleggingen, vastgoed, hypotheken en andere schulden.</p></div>
      {data.assets.length > 0 && !preview && <button className="button primary" onClick={add}><Plus size={18} /> Post toevoegen</button>}
    </div>
    {data.assets.length ? <div className="asset-list">{data.assets.map(asset => {
      const points = history(data, asset.id).reverse()
      return <details className="panel asset-details" key={asset.id}>
        <summary><AssetIcon kind={asset.kind} /><div><h2>{asset.name}</h2>
          <p>{kinds[asset.kind]} · {asset.closedOn ? 'Gesloten op ' : 'Bijgewerkt op '}{dateLabel(points[0].date)}</p></div>
          <strong>{euros(points[0].cents)}</strong><ChevronDown size={18} />
        </summary>
        <div className="asset-content">
          <h3>Saldoverloop</h3>
          <ul className="holdings">{points.map(point => <li key={point.date}>
            <div><b>{dateLabel(point.date)}</b>{asset.closedOn === point.date && <span>Sluitingsstand</span>}</div><strong>{euros(point.cents)}</strong>
            {asset.closedOn !== point.date && !preview && <>
              <button type="button" className="icon-button" title="Peildatum wijzigen" aria-label={'Wijzig peildatum van stand op ' + dateLabel(point.date)}
                onClick={() => setMoving({ asset, point })}><CalendarDays size={16} /></button>
              <button type="button" className="icon-button" aria-label={'Corrigeer stand van ' + dateLabel(point.date)} onClick={() => edit(point.date)}><Pencil size={16} /></button>
            </>}
          </li>)}</ul>
          {!preview && <div className="asset-actions">
            <button type="button" className="text-button" onClick={() => setEditingCategory(asset)}><Pencil size={16} /> Indeling wijzigen</button>
            {!asset.closedOn && <button type="button" className="text-button" onClick={() => setClosing(asset)}>Post sluiten <ArrowRight size={16} /></button>}
          </div>}
        </div>
      </details>
    })}</div> : <Empty title="Je hebt nog geen bezittingen of schulden"
      action={<button className="button primary" onClick={add}><Plus size={18} /> Post toevoegen</button>}>
      Begin met een rekening, belegging, woning, hypotheek of andere schuld.
    </Empty>}
    {editingCategory && <CategoryDialog asset={editingCategory} data={data} save={save} onClose={() => setEditingCategory(null)} />}
    {closing && <CloseDialog asset={closing} data={data} save={save} onClose={() => setClosing(null)} />}
    {moving && <MeasurementDateDialog {...moving} data={data} save={save} onClose={() => setMoving(null)} />}
  </>
}

function MeasurementDateDialog({ asset, point, data, save, onClose }: {
  asset: Asset; point: Measurement; data: Ledger; save: Save; onClose: () => void
}) {
  const [date, setDate] = useState(point.date)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || date === point.date) return
    setBusy(true)
    setError('')
    try {
      await save(moveMeasurement(data, asset.id, point.date, date), 'Peildatum gewijzigd.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <Dialog title="Peildatum wijzigen" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <p><strong>{asset.name}</strong> · {euros(point.cents)}</p>
      <label className="field">Nieuwe peildatum<input type="date" value={date} max={today()} autoFocus required
        onChange={event => { setDate(event.target.value); setError('') }} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy || !date || date === point.date}><Check size={17} /> Opslaan</button></div>
    </form>
  </Dialog>
}

function CategoryDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [kind, setKind] = useState(asset.kind)
  const [availability, setAvailability] = useState(asset.availability)
  const unchanged = kind === asset.kind && (availability ?? defaultAvailability(kind)) === (asset.availability ?? defaultAvailability(asset.kind))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (unchanged || busy) return
    setBusy(true)
    setError('')
    try {
      await save(changeCategory(data, asset.id, kind, availability), 'Post bijgewerkt.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <Dialog title="Indeling wijzigen" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <p><strong>{asset.name}</strong></p>
      <CategoryField kind={kind} onChange={value => { setKind(value); setAvailability(value === asset.kind ? asset.availability : undefined); setError('') }} />
      <AvailabilityField kind={kind} value={availability} onChange={setAvailability} />
      <p className="field-note">De nieuwe indeling geldt ook voor eerdere peildata.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy || unchanged}><Check size={17} /> Opslaan</button></div>
    </form>
  </Dialog>
}

function CloseDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [date, setDate] = useState(today)
  const [confirmed, setConfirmed] = useState(false)
  const [destination, setDestination] = useState('')
  const [balance, setBalance] = useState('')
  const [sourceFlow, setSourceFlow] = useState<ContributionDraft>()
  const [destinationFlow, setDestinationFlow] = useState<ContributionDraft>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const plan = planClosure(data, asset.id, date, {
    confirmed,
    contribution: sourceFlow,
    recipientId: destination,
    recipient: { balance, contribution: destinationFlow },
  })

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await save(plan.apply(), 'Post gesloten.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  const { latest, recipient } = plan
  if (!latest) return null
  return <Dialog title={asset.name + ' sluiten'} onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <p>De laatst bekende stand is <strong>{euros(latest.cents)}</strong> op {dateLabel(latest.date)}.</p>
      <label className="field">Sluitingsdatum<input type="date" value={date} min={latest.date} max={today()}
        onChange={event => { setDate(event.target.value); setDestination(''); setConfirmed(false); setSourceFlow(undefined) }} required /></label>
      <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required /> Ik bevestig een eindstand van € 0 op deze datum.</label>
      {plan.contribution && <ContributionField field={plan.contribution} debt={isDebt(asset.kind)} onChange={setSourceFlow} />}
      <label className="field">Tegenrekening<select value={destination} onChange={event => {
        setDestination(event.target.value)
        setBalance('')
        setDestinationFlow(undefined)
      }}>
        <option value="">Geen tegenrekening</option>{plan.recipients.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      {recipient && <><Amount label={'Nieuw saldo van ' + recipient.asset.name} value={balance} onChange={setBalance} required />
        <ContributionField field={recipient.contribution} debt={isDebt(recipient.asset.kind)} onChange={setDestinationFlow} /></>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy || plan.hasSplitError}>Post sluiten</button></div>
    </form>
  </Dialog>
}
