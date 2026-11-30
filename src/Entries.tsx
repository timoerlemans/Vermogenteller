import { useState, type FormEvent } from 'react'
import { ArrowRight, Check, ChevronDown, Pencil, Plus } from 'lucide-react'
import { addAsset, applyRound, changeCategory, closeAsset, contributionContext, dateLabel, euros, history, inputCents, isDate, isDebt, kinds, nextMeasurement, parseCents, snapshot, today, type Asset, type Edit, type Kind, type Ledger } from './ledger.ts'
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

export function AddDialog({ data, onClose, save }: { data: Ledger; onClose: () => void; save: Save }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Kind>('savings')
  const [date, setDate] = useState(today)
  const [balance, setBalance] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await save(addAsset(data, { id: crypto.randomUUID(), name: name.trim(), kind }, date, parseCents(balance)), 'Post toegevoegd.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <Dialog title="Post toevoegen" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <label className="field">Naam<input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="Bijvoorbeeld Spaarrekening" autoFocus required /></label>
      <CategoryField kind={kind} onChange={setKind} />
      {kind === 'mortgage' && <p className="field-note">Voeg de woningwaarde apart toe onder Vastgoed.</p>}
      <label className="field">Datum beginstand<input type="date" value={date} max={today()} onChange={event => setDate(event.target.value)} required /></label>
      <Amount label={isDebt(kind) ? 'Openstaande schuld' : 'Beginstand'} value={balance} onChange={setBalance} required />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy}><Plus size={17} /> Toevoegen</button></div>
    </form>
  </Dialog>
}

type Flow = { mode: 'unknown' | 'zero' | 'amount'; amount: string }
const unknown: Flow = { mode: 'unknown', amount: '' }
function flowValue(flow: Flow) {
  if (flow.mode === 'unknown') return null
  return flow.mode === 'zero' ? 0 : parseCents(flow.amount)
}
function initialFlow(cents: number | undefined): Flow {
  return cents === undefined ? unknown : cents === 0 ? { mode: 'zero', amount: '' } : { mode: 'amount', amount: inputCents(cents) }
}

function ContributionField({ data, asset, date, flow, setFlow }: {
  data: Ledger; asset: Asset; date: string; flow: Flow; setFlow: (flow: Flow) => void
}) {
  if (asset.kind !== 'investment' || !isDate(date)) return null
  const { previous, covering, aggregate } = contributionContext(data, asset.id, date)
  if (!previous) return null
  if (aggregate) return <p className="field-note">Voor deze datum is alleen de totale inleg vanaf {dateLabel(aggregate.from)} bekend. Bewerk een tussenliggende meting om de inleg te verdelen.</p>
  let remainder: string | null = null
  if (covering && flow.mode !== 'unknown') {
    try { remainder = euros(covering.cents - flowValue(flow)!) } catch { /* Wait for a valid amount. */ }
  }
  return <div className="flow-fields">
    {covering && <p className="field-note">De totale inleg van {dateLabel(covering.from)} t/m {dateLabel(covering.to)} is {euros(covering.cents)}. Vul in welk deel vóór of op deze peildatum viel.</p>}
    <label className="field">Netto-inleg<select aria-label="Netto-inleg" value={flow.mode} onChange={event => setFlow({ ...flow, mode: event.target.value as Flow['mode'] })}>
      <option value="unknown">Weet ik niet</option><option value="zero">€ 0</option><option value="amount">Bedrag invoeren</option>
    </select></label>
    {flow.mode === 'amount' && <Amount label="Bedrag netto-inleg" value={flow.amount} onChange={amount => setFlow({ ...flow, amount })} required />}
    {remainder !== null && <p className="field-note">Resterende inleg t/m {dateLabel(covering!.to)} is {remainder}.</p>}
    {covering && flow.mode === 'unknown' && <p className="field-note">Het rendement over de oorspronkelijke periode blijft beschikbaar.</p>}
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
  const [balances, setBalances] = useState<Record<string, string>>({})
  const [flows, setFlows] = useState<Record<string, Flow>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const eligible = data.assets.filter(asset => !asset.closedOn || asset.closedOn > date)
  const latest = data.measurements.reduce((last, row) => row.date > last ? row.date : last, '')

  function existing(asset: Asset) {
    return history(data, asset.id).find(row => row.date === date)
  }
  function balance(asset: Asset) {
    const point = existing(asset)
    return balances[asset.id] ?? (point ? inputCents(point.cents) : '')
  }
  function flow(asset: Asset) {
    return flows[asset.id] ?? initialFlow(contributionContext(data, asset.id, date).ending?.cents)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const edits: Edit[] = eligible.flatMap(asset => {
        if (balances[asset.id] === undefined && flows[asset.id] === undefined) return []
        if (!balance(asset).trim()) {
          if (flows[asset.id] !== undefined) throw new Error('Vul ook het saldo in voor ' + asset.name + '.')
          return []
        }
        const contribution = asset.kind === 'investment' && (!existing(asset) || flows[asset.id] !== undefined)
          ? flowValue(flow(asset)) : undefined
        return [{ assetId: asset.id, cents: parseCents(balance(asset)), contribution }]
      })
      if (!edits.length) throw new Error('Vul minstens één nieuw of aangepast saldo in.')
      await save(applyRound(data, date, edits), 'Standen opgeslagen.')
      complete()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  if (!eligible.length) return <Empty title="Geen openstaande posten">Kies een eerdere datum om historische saldi te corrigeren.</Empty>
  return <form onSubmit={submit}>
    <div className="entry-grid">
      {eligible.map(asset => {
        const previous = history(data, asset.id).findLast(row => row.date < date)
        return <article key={asset.id} className="panel entry-card">
          <div className="entry-heading"><AssetIcon kind={asset.kind} /><div><h2>{asset.name}</h2><p>{kinds[asset.kind]}</p></div></div>
          <p className="entry-last">{previous
            ? <>Vorige stand <strong>{euros(previous.cents)}</strong> op {dateLabel(previous.date)}</>
            : 'Geen eerdere stand op deze peildatum.'}</p>
          <Amount label={isDebt(asset.kind) ? 'Openstaande schuld' : 'Saldo op de peildatum'} value={balance(asset)}
            onChange={value => setBalances(old => ({ ...old, [asset.id]: value }))} />
          <ContributionField data={data} asset={asset} date={date} flow={flow(asset)}
            setFlow={value => setFlows(old => ({ ...old, [asset.id]: value }))} />
        </article>
      })}
    </div>
    <div className="save-row">
      <p>Volgende bijwerkdatum volgens je meetritme {dateLabel(nextMeasurement(latest, data.preferences.rhythm))}</p>
      <button className="button primary" disabled={busy}><Check size={18} /> Standen opslaan</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </form>
}

export function Assets({ data, add, edit, save, preview }: {
  data: Ledger; add: () => void; edit: (date: string) => void; save: Save; preview: boolean
}) {
  const [closing, setClosing] = useState<Asset | null>(null)
  const [editingCategory, setEditingCategory] = useState<Asset | null>(null)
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
            {asset.closedOn !== point.date && !preview && <button className="icon-button" aria-label={'Corrigeer stand van ' + dateLabel(point.date)} onClick={() => edit(point.date)}><Pencil size={16} /></button>}
          </li>)}</ul>
          {!preview && <div className="asset-actions">
            <button type="button" className="text-button" onClick={() => setEditingCategory(asset)}><Pencil size={16} /> Categorie wijzigen</button>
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
  </>
}

function CategoryDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [kind, setKind] = useState(asset.kind)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (kind === asset.kind || busy) return
    setBusy(true)
    setError('')
    try {
      await save(changeCategory(data, asset.id, kind), 'Categorie gewijzigd.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <Dialog title="Categorie wijzigen" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <p><strong>{asset.name}</strong></p>
      <CategoryField kind={kind} onChange={value => { setKind(value); setError('') }} />
      <p className="field-note">De nieuwe categorie geldt ook voor eerdere peildata.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy || kind === asset.kind}><Check size={17} /> Opslaan</button></div>
    </form>
  </Dialog>
}

function CloseDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [date, setDate] = useState(today)
  const [confirmed, setConfirmed] = useState(false)
  const [destination, setDestination] = useState('')
  const [balance, setBalance] = useState('')
  const [sourceFlow, setSourceFlow] = useState<Flow>()
  const [destinationFlow, setDestinationFlow] = useState<Flow>(unknown)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const latest = history(data, asset.id).at(-1)!
  const candidates = isDate(date) ? snapshot(data, date).rows.filter(row => row.id !== asset.id) : []
  const target = candidates.find(row => row.id === destination)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (!confirmed) throw new Error('Bevestig de nulstand op de sluitingsdatum.')
      if (destination && !target) throw new Error('Kies een actieve tegenrekening.')
      const recipient = target ? {
        assetId: target.id, cents: parseCents(balance),
        contribution: target.kind === 'investment' ? flowValue(destinationFlow) : undefined,
      } : undefined
      await save(closeAsset(data, asset.id, date, recipient, asset.kind === 'investment' && sourceFlow ? flowValue(sourceFlow) : undefined), 'Post gesloten.')
      onClose()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <Dialog title={asset.name + ' sluiten'} onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <p>De laatst bekende stand is <strong>{euros(latest.cents)}</strong> op {dateLabel(latest.date)}.</p>
      <label className="field">Sluitingsdatum<input type="date" value={date} min={latest.date} max={today()}
        onChange={event => { setDate(event.target.value); setDestination(''); setConfirmed(false); setSourceFlow(undefined) }} required /></label>
      <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required /> Ik bevestig een eindstand van € 0 op deze datum.</label>
      <ContributionField data={data} asset={asset} date={date}
        flow={sourceFlow ?? initialFlow(contributionContext(data, asset.id, date).ending?.cents)} setFlow={setSourceFlow} />
      <label className="field">Tegenrekening<select value={destination} onChange={event => {
        const id = event.target.value
        setDestination(id)
        setBalance('')
        setDestinationFlow(initialFlow(contributionContext(data, id, date).ending?.cents))
      }}>
        <option value="">Geen tegenrekening</option>{candidates.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      {target && <><Amount label={'Nieuw saldo van ' + target.name} value={balance} onChange={setBalance} required />
        <ContributionField data={data} asset={target} date={date} flow={destinationFlow} setFlow={setDestinationFlow} /></>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Annuleren</button>
        <button className="button primary" disabled={busy}>Post sluiten</button></div>
    </form>
  </Dialog>
}
