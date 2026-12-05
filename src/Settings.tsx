import { useEffect, useId, useState, type FormEvent } from 'react';
import { Check, Download, Flag, Plus, ShieldCheck, Upload } from 'lucide-react';
import { changes, csv, decrypt, encrypt, minPasswordLength, parseCsv } from './backup.ts';
import { allowsZeroGoal, euros, inputCents, milestoneSteps, parseCents, today, type Goal, type Ledger, type Preferences } from './ledger.ts';
import { hasPendingChoice, withoutAttempt, type Choices } from './choices.ts';
import { BusyButton, Dialog, errorText, useReportUnsaved } from './ui.tsx';

type GoalDraft = Omit<Goal, 'cents'> & { amount: string };

function goalDrafts(goals: Goal[]): GoalDraft[] {
  return goals.map(({ cents, ...goal }) => ({ ...goal, amount: inputCents(cents) }));
}

function sameGoals(a: GoalDraft[], b: GoalDraft[]) {
  return a.length === b.length && a.every((goal, index) => goal.id === b[index].id && goal.name === b[index].name
    && goal.amount === b[index].amount && goal.assetIds.length === b[index].assetIds.length
    && goal.assetIds.every((id, at) => id === b[index].assetIds[at]));
}

function download(contents: string, filename: string, mimeType: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function Settings({ data, save, restore, email }: {
  data: Ledger; save: (preferences: Preferences, notice: string) => Promise<void>; restore: (next: Ledger) => Promise<void>; email: string;
}) {
  const saved = data.preferences;
  // Choices the user made that are not saved yet; each one is saved right away, one save at a time.
  const [draft, setDraft] = useState<Partial<Choices>>({});
  const choices: Choices = { ...saved, ...draft };
  const [goals, setGoals] = useState<GoalDraft[]>(() => goalDrafts(saved.goals));
  const [mode, setMode] = useState<'export' | 'restore' | 'csv' | null>(null);
  const [choiceError, setChoiceError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = hasPendingChoice(saved, draft);
  // A choice that waits for an earlier save is not stored yet, so leaving the page warns about it too.
  useReportUnsaved(pending || !sameGoals(goals, goalDrafts(saved.goals)));

  useEffect(() => {
    if (busy) {
      return;
    }
    if (!pending) {
      if (Object.keys(draft).length) {
        setDraft({});
      }
      return;
    }
    setBusy(true);
    setChoiceError('');
    const attempt = draft;
    // The ledger state, and so saved, is updated before save resolves; busy only drops after that,
    // so the next run of this effect saves on top of the new revision.
    save({ ...saved, ...attempt }, 'Voorkeur opgeslagen.')
      .catch(failure => { setChoiceError(errorText(failure)); setDraft(current => withoutAttempt(current, attempt)); })
      .finally(() => setBusy(false));
  }, [busy, pending, draft, saved, save]);

  function choose(patch: Partial<Choices>) {
    setDraft(current => ({ ...current, ...patch }));
  }

  function changeGoal(id: string, patch: Partial<GoalDraft>) {
    setGoals(list => list.map(goal => goal.id === id ? { ...goal, ...patch } : goal));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) { return; }
    setError('');
    setBusy(true);
    try {
      const savedGoals = goals.map(({ id, name, amount, assetIds }) => {
        if (!name.trim() || !assetIds.length) { throw new Error('Vul voor elk spaardoel een naam in en kies minstens één post.'); }
        const cents = parseCents(amount);
        if (cents < 0) { throw new Error('Vul een streefbedrag van € 0 of hoger in.'); }
        if (cents === 0 && !allowsZeroGoal(data.assets, assetIds)) {
          throw new Error('Kies voor een streefbedrag van € 0 alleen schulden of hypotheken.');
        }
        return { id, name: name.trim(), cents, assetIds };
      });
      await save({ ...saved, goals: savedGoals }, 'Spaardoelen opgeslagen.');
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <>
    <div className="section-heading"><div><h1>Instellingen</h1><p>Pas je meetritme aan en beheer je administratie.</p></div></div>
    <div className="settings-grid">
      <div className="settings-column">
        <section className="panel settings-card form-stack" aria-labelledby="voorkeuren">
          <h2 id="voorkeuren">Voorkeuren</h2>
          <p className="field-note">Een keuze wordt direct opgeslagen.</p>
          <label className="field">Meetritme<select value={choices.rhythm} onChange={event => choose({ rhythm: event.target.value === 'week' ? 'week' : 'month' })}>
            <option value="month">Per maand</option><option value="week">Per week</option>
          </select></label>
          <label className="field">Vermogensgrafiek<select value={choices.chart} onChange={event => choose({ chart: event.target.value === 'bar' ? 'bar' : 'line' })}>
            <option value="line">Lijn</option><option value="bar">Staafjes</option>
          </select></label>
          <label className="field">Mijlpalen<select value={choices.milestoneStep} onChange={event => choose({ milestoneStep: Number(event.target.value) })}>
            {milestoneSteps.map(step => <option key={step} value={step}>{step ? 'Elke ' + euros(step).replace(',00', '') : 'Geen mijlpalen'}</option>)}
          </select></label>
          <label className="checkbox"><input type="checkbox" checked={choices.includeDebtReturn}
            onChange={event => choose({ includeDebtReturn: event.target.checked })} />Rente op schulden meetellen als verlies</label>
          <p className="field-note">Bij een schuld is de inleg je aflossing. Daalt de schuld minder dan je aflost, dan is het verschil rente.</p>
          {choiceError && <p className="error" role="alert">{choiceError}</p>}
        </section>
        <form className="panel settings-card form-stack" onSubmit={submit}>
          <div className="entry-heading"><span className="summary-icon peach"><Flag size={18} /></span><h2>Spaardoelen</h2></div>
          {goals.map(({ id, name, amount, assetIds }) => <fieldset className="goal-editor" key={id}>
            <legend>{name.trim() || 'Nieuw spaardoel'}</legend>
            <div className="form-stack">
              <label className="field">Naam van het doel<input value={name} maxLength={80}
                onChange={event => changeGoal(id, { name: event.target.value })} placeholder="Bijvoorbeeld Buffer" required /></label>
              <label className="field">Streefbedrag in euro’s<input inputMode="decimal" value={amount}
                onChange={event => changeGoal(id, { amount: event.target.value })} placeholder="0,00" required /></label>
              <fieldset><legend>Meetellende posten</legend>
                {data.assets.map(asset => <label className="checkbox" key={asset.id}>
                  <input type="checkbox" checked={assetIds.includes(asset.id)} onChange={event => changeGoal(id, {
                    assetIds: event.target.checked ? [...assetIds, asset.id] : assetIds.filter(assetId => assetId !== asset.id),
                  })} />
                  {asset.name}{asset.closedOn ? ' (gesloten)' : ''}
                </label>)}
              </fieldset>
              {allowsZeroGoal(data.assets, assetIds) && <p className="field-note">Vul € 0 in als streefbedrag om schuldenvrij te worden.</p>}
              <button type="button" className="text-button" disabled={busy}
                onClick={() => { setGoals(list => list.filter(goal => goal.id !== id)); setError(''); }}>Doel verwijderen</button>
            </div>
          </fieldset>)}
          {!data.assets.length && <p className="field-note">Voeg eerst een post toe om een spaardoel in te stellen.</p>}
          <button type="button" className="button secondary left" disabled={busy || !data.assets.length}
            onClick={() => {
              const goal = { id: crypto.randomUUID(), name: '', amount: '', assetIds: [] };
              setGoals(list => [...list, goal]);
            }}><Plus size={17} /> Spaardoel toevoegen</button>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="form-actions">
            <BusyButton className="button primary" busy={busy} busyLabel="Opslaan…"><Check size={17} /> Spaardoelen opslaan</BusyButton></div>
        </form>
      </div>
      <section className="panel settings-card form-stack">
        <div className="entry-heading"><span className="summary-icon purple"><ShieldCheck size={19} /></span><h2>Back-up en herstel</h2></div>
        <p>Je administratie staat online in je eigen account{email ? ' (' + email + ')' : ''} en is op elk apparaat te openen waar je inlogt. Een versleutelde back-up of CSV is een eigen kopie voor als je die ergens anders wilt bewaren.</p>
        <button className="button secondary left" onClick={() => setMode('export')}><Download size={18} /> Versleutelde back-up maken</button>
        <button className="button secondary left" onClick={() => setMode('restore')} disabled={busy}><Upload size={18} /> Back-up herstellen</button>
        <button className="button secondary left" onClick={() => download(csv(data), 'vermogenteller-' + today() + '.csv', 'text/csv;charset=utf-8')}><Download size={18} /> Download als CSV</button>
        <button className="button secondary left" onClick={() => setMode('csv')} disabled={busy}><Upload size={18} /> CSV importeren</button>
      </section>
    </div>
    {mode === 'export' && <ExportDialog data={data} close={() => setMode(null)} />}
    {(mode === 'restore' || mode === 'csv') && <RestoreDialog data={data} restore={restore} csvImport={mode === 'csv'} close={() => setMode(null)} />}
  </>;
}

function ExportDialog({ data, close }: { data: Ledger; close: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Dialog title="Versleutelde back-up maken" onClose={close} busy={busy}><BackupForm data={data} onDone={close} onBusy={setBusy} /></Dialog>;
}

function BackupForm({ data, onDone, onBusy }: { data: Ledger; onDone?: () => void; onBusy?: (busy: boolean) => void }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const hintId = useId();
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setDone(false);
    setBusy(true);
    try {
      if (password !== confirmation) { throw new Error('De twee wachtwoorden komen niet overeen.'); }
      const file = await encrypt(data, password);
      download(file, 'vermogenteller-backup-' + today() + '.json', 'application/json');
      setPassword('');
      setConfirmation('');
      setDone(true);
      onDone?.();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <form className="form-stack backup-form" onSubmit={submit}>
    <p>Bewaar dit wachtwoord. Je hebt het nodig om deze back-up te herstellen.</p>
    <label className="field">Back-upwachtwoord<input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required aria-describedby={hintId} /></label>
    <p className="field-note" id={hintId}>Minstens {minPasswordLength} tekens. Een zin van een paar woorden is sterk en goed te onthouden.</p>
    <label className="field">Herhaal je back-upwachtwoord<input type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    {done && <p role="status">De back-up is gedownload.</p>}
    <BusyButton className="button primary left" busy={busy} busyLabel="Versleutelen…"><Download size={17} /> Back-up downloaden</BusyButton>
  </form>;
}

function RestoreDialog({ data, restore, csvImport, close }: {
  data: Ledger; restore: (next: Ledger) => Promise<void>; csvImport: boolean; close: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const [preview, setPreview] = useState<Ledger>();
  const [backupBusy, setBackupBusy] = useState(false);
  const backupId = useId();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function check(event: FormEvent) {
    event.preventDefault();
    if (!file) { return; }
    setBusy(true);
    setError('');
    try {
      const text = await file.text();
      setPreview(csvImport ? parseCsv(text, data) : await decrypt(text, password));
      setPassword('');
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!preview) { return; }
    setBusy(true);
    setError('');
    try { await restore(preview); close(); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  const diff = preview ? changes(data, preview) : [];
  return <Dialog title={csvImport ? 'CSV importeren' : 'Back-up herstellen'} onClose={close} busy={busy || backupBusy}>
    {preview ? <div className="form-stack">
      <p>{csvImport ? 'De CSV' : 'De back-up'} bevat {preview.assets.length} posten en {preview.measurements.length} metingen. {csvImport ? 'Bevestigen vervangt al je posten, metingen en inleg.' : 'Bevestigen vervangt je hele administratie: posten, metingen, inleg, leningen, voorkeuren met spaardoelen en notities.'} Dit kun je alleen ongedaan maken met een back-up van je huidige administratie.</p>
      {diff.length ? <ul className="restore-diff">{diff.map((row, index) => <li key={index}>{row}</li>)}</ul>
        : <p>{csvImport ? 'De CSV' : 'De back-up'} bevat dezelfde gegevens als je huidige administratie.</p>}
      {csvImport && <p className="field-note">Voorkeuren, spaardoelen en notities blijven zoals ze nu zijn. Doelen met posten die niet in de CSV staan, worden ingekort of vervallen.</p>}
      <section className="restore-backup" aria-labelledby={backupId}>
        <h3 id={backupId}>Maak eerst een back-up van je huidige administratie</h3>
        <BackupForm data={data} onBusy={setBackupBusy} />
      </section>
      <div className="form-actions"><button type="button" className="button secondary" onClick={close} disabled={busy || backupBusy}>Annuleren</button>
        <BusyButton type="button" className="button danger" onClick={confirm} busy={busy} busyLabel={csvImport ? 'Importeren…' : 'Herstellen…'}
          disabled={backupBusy}>{csvImport ? 'Import bevestigen' : 'Herstel bevestigen'}</BusyButton></div>
    </div> : <form className="form-stack" onSubmit={check}>
      {csvImport ? <>
        <p className="field-note">Kies een CSV die je eerder met „Download als CSV” hebt gemaakt. Je ziet eerst wat er verandert.</p>
        <label className="field">CSV-bestand<input type="file" accept=".csv,text/csv" onChange={event => setFile(event.target.files?.[0])} required /></label>
      </> : <>
        <label className="field">Back-upbestand<input type="file" accept=".json,application/json" onChange={event => setFile(event.target.files?.[0])} required /></label>
        <label className="field">Back-upwachtwoord<input type="password" autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} required /></label>
      </>}
      <BusyButton className="button primary left" busy={busy} busyLabel="Controleren…">Bestand controleren</BusyButton>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>;
}
