import { useState, type FormEvent } from 'react'
import { Check, Download, Flag, ShieldCheck, Upload } from 'lucide-react'
import { changes, csv, decrypt, encrypt } from './backup.ts'
import { inputCents, parseCents, today, type Ledger, type Preferences } from './ledger.ts'
import { Dialog, errorText } from './ui.tsx'

function download(contents: string, filename: string, mimeType: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function Settings({ data, save, restore, offline }: {
  data: Ledger; save: (preferences: Preferences) => Promise<void>; restore: (next: Ledger) => Promise<void>; offline: boolean
}) {
  const [rhythm, setRhythm] = useState(data.preferences.rhythm)
  const [chart, setChart] = useState(data.preferences.chart)
  const [name, setName] = useState(data.preferences.goal?.name ?? '')
  const [amount, setAmount] = useState(data.preferences.goal ? inputCents(data.preferences.goal.cents) : '')
  const [selected, setSelected] = useState(data.preferences.goal?.assetIds ?? [])
  const [mode, setMode] = useState<'export' | 'restore' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const cents = amount.trim() ? parseCents(amount) : 0
      if ((name.trim() || amount.trim() || selected.length) && (!name.trim() || cents <= 0 || !selected.length)) {
        throw new Error('Vul een naam en positief streefbedrag in en kies minstens één post.')
      }
      await save({ rhythm, chart, goal: name.trim() ? { name: name.trim(), cents, assetIds: selected } : null })
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <>
    <div className="section-heading"><div><h1>Instellingen</h1><p>Pas je meetritme aan en beheer je lokale administratie.</p></div></div>
    <div className="settings-grid">
      <form className="panel settings-card form-stack" onSubmit={submit}>
        <h2>Voorkeuren</h2>
        <label className="field">Meetritme<select value={rhythm} onChange={event => setRhythm(event.target.value === 'week' ? 'week' : 'month')}>
          <option value="month">Per maand</option><option value="week">Per week</option>
        </select></label>
        <label className="field">Vermogensgrafiek<select value={chart} onChange={event => setChart(event.target.value === 'bar' ? 'bar' : 'line')}>
          <option value="line">Lijn</option><option value="bar">Staafjes</option>
        </select></label>
        <hr />
        <div className="entry-heading"><span className="summary-icon peach"><Flag size={18} /></span><h2>Vermogensdoel</h2></div>
        <label className="field">Naam van het doel<input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="Bijvoorbeeld Financiële vrijheid" /></label>
        <label className="field">Streefbedrag in euro’s<input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="0,00" /></label>
        <fieldset><legend>Meetellende posten</legend>
          {data.assets.length ? data.assets.map(asset => <label className="checkbox" key={asset.id}>
            <input type="checkbox" checked={selected.includes(asset.id)} onChange={event => setSelected(list => event.target.checked ? [...list, asset.id] : list.filter(id => id !== asset.id))} />
            {asset.name}{asset.closedOn ? ' (gesloten)' : ''}
          </label>) : <p className="field-note">Voeg eerst een bezitting toe om een doel in te stellen.</p>}
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="form-actions">{(name || amount || selected.length > 0) && <button type="button" className="button secondary"
          onClick={() => { setName(''); setAmount(''); setSelected([]) }}>Doel wissen</button>}
          <button className="button primary" disabled={busy}><Check size={17} /> Opslaan</button></div>
      </form>
      <section className="panel settings-card form-stack">
        <div className="entry-heading"><span className="summary-icon purple"><ShieldCheck size={19} /></span><h2>Back-up en herstel</h2></div>
        <p>Je administratie staat in dit browserprofiel. Met een versleutelde back-up kun je haar hier of op een ander apparaat herstellen.</p>
        <button className="button secondary left" onClick={() => setMode('export')}><Download size={18} /> Versleutelde back-up maken</button>
        <button className="button secondary left" onClick={() => setMode('restore')}><Upload size={18} /> Back-up herstellen</button>
        <button className="button secondary left" onClick={() => download(csv(data), 'vermogenteller-' + today() + '.csv', 'text/csv;charset=utf-8')}><Download size={18} /> Download als CSV</button>
        <hr />
        <h2>Offline gebruik</h2><p>{offline ? 'De app is offline beschikbaar op dit apparaat.' : 'Open de productieversie online om de app voor offline gebruik op te slaan.'}</p>
      </section>
    </div>
    {mode === 'export' && <Dialog title="Versleutelde back-up maken" onClose={() => setMode(null)}><BackupForm data={data} onDone={() => setMode(null)} /></Dialog>}
    {mode === 'restore' && <RestoreDialog data={data} restore={restore} close={() => setMode(null)} />}
  </>
}

function BackupForm({ data, onDone }: { data: Ledger; onDone?: () => void }) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setDone(false)
    setBusy(true)
    try {
      if (password !== confirmation) throw new Error('De twee wachtwoorden komen niet overeen.')
      const file = await encrypt(data, password)
      download(file, 'vermogenteller-backup-' + today() + '.json', 'application/json')
      setPassword('')
      setConfirmation('')
      setDone(true)
      onDone?.()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  return <form className="form-stack backup-form" onSubmit={submit}>
    <p>Bewaar dit wachtwoord. Je hebt het nodig om deze back-up te herstellen.</p>
    <label className="field">Back-upwachtwoord<input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
    <label className="field">Herhaal je back-upwachtwoord<input type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    {done && <p role="status">De back-up is gedownload.</p>}
    <button className="button primary left" disabled={busy}><Download size={17} /> {busy ? 'Versleutelen…' : 'Back-up downloaden'}</button>
  </form>
}

function RestoreDialog({ data, restore, close }: { data: Ledger; restore: (next: Ledger) => Promise<void>; close: () => void }) {
  const [file, setFile] = useState<File>()
  const [password, setPassword] = useState('')
  const [preview, setPreview] = useState<Ledger>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function check(event: FormEvent) {
    event.preventDefault()
    if (!file) return
    setBusy(true)
    setError('')
    try {
      setPreview(await decrypt(await file.text(), password))
      setPassword('')
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  async function confirm() {
    if (!preview) return
    setBusy(true)
    setError('')
    try { await restore(preview); close() }
    catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  const diff = preview ? changes(data, preview) : []
  return <Dialog title="Back-up herstellen" onClose={close}>
    {preview ? <div className="form-stack">
      <p>De back-up bevat {preview.assets.length} posten en {preview.measurements.length} metingen. Controleer de wijzigingen voordat je de lokale administratie vervangt.</p>
      {diff.length ? <ul className="restore-diff">{diff.map((row, index) => <li key={index}>{row}</li>)}</ul>
        : <p>De back-up bevat dezelfde gegevens als je huidige administratie.</p>}
      <details className="restore-backup"><summary>Maak eerst een back-up van de huidige administratie</summary><BackupForm data={data} /></details>
      <div className="form-actions"><button className="button secondary" onClick={close}>Annuleren</button>
        <button className="button primary" onClick={confirm} disabled={busy}>Herstel bevestigen</button></div>
    </div> : <form className="form-stack" onSubmit={check}>
      <label className="field">Back-upbestand<input type="file" accept=".json,application/json" onChange={event => setFile(event.target.files?.[0])} required /></label>
      <label className="field">Back-upwachtwoord<input type="password" autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} required /></label>
      <button className="button primary left" disabled={busy}>{busy ? 'Controleren…' : 'Bestand controleren'}</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>
}
