import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Download, Flag, LogOut, Plus, ShieldCheck, Upload } from 'lucide-react';
import { BackupPasswordError, changes, csv, decrypt, encrypt, fileSizeError, minPasswordLength, readImport, parseCsv, passwordErrors } from './backup.ts';
import { today } from './clock.ts';
import { allowsZeroGoal, conflictId, euros, GoalConflictError, goalErrors, inputCents, mergeGoals, milestoneSteps, readGoals, wholeEuros, type Asset, type Goal, type GoalConflict, type GoalDraft, type Ledger, type Preferences } from './ledger.ts';
import { withoutAttempt, type Choices } from './choices.ts';
import { OutdatedError } from './ledgerSession.ts';
import { logoutUrl } from './logout.ts';
import { BusyButton, Dialog, errorText, FieldGroup, FormErrors, InputField, useFieldError, useFormErrors, useReportUnsaved } from './ui.tsx';

function goalDrafts(goals: Goal[]): GoalDraft[] {
  return goals.map(({ cents, ...goal }) => ({ ...goal, amount: inputCents(cents) }));
}

function sameGoals(a: GoalDraft[], b: GoalDraft[]) {
  return a.length === b.length && a.every((goal, index) => goal.id === b[index].id && goal.name === b[index].name
    && goal.amount === b[index].amount && goal.assetIds.length === b[index].assetIds.length
    && goal.assetIds.every((id, at) => id === b[index].assetIds[at]));
}

/** How a goal reads in a conflict: its name, amount and posts, or that it was removed. */
function describeGoal(goal: Goal | undefined, assets: readonly Asset[]) {
  if (!goal) {
    return 'verwijderd';
  }
  const posts = goal.assetIds.map(id => assets.find(asset => asset.id === id)?.name ?? 'een verwijderde post');
  return '„' + goal.name + '”, ' + euros(goal.cents) + ', met ' + posts.join(', ');
}

function download(contents: string, filename: string, mimeType: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function Settings({ data, revision, save, restore, email, showLogout }: {
  data: Ledger; revision: number; save: (change: (preferences: Preferences, newest: Ledger) => Preferences, notice: string) => Promise<void>;
  /** Replaces the ledger, unless it is no longer revision basedOn: then it rejects with an OutdatedError. */
  restore: (next: Ledger, basedOn: number, notice: string) => Promise<void>; email: string; showLogout: boolean;
}) {
  const saved = data.preferences;
  // Choices the user made whose save has not finished yet; the ledger session saves them one after another.
  const [draft, setDraft] = useState<Partial<Choices>>({});
  const choices: Choices = { ...saved, ...draft };
  const [goals, setGoals] = useState<GoalDraft[]>(() => goalDrafts(saved.goals));
  // The saved goals the form started from; a save merges the changes since then with changes made elsewhere.
  const [goalBase, setGoalBase] = useState<Goal[]>(saved.goals);
  const [conflicts, setConflicts] = useState<GoalConflict[]>([]);
  const [mode, setMode] = useState<'export' | 'restore' | 'csv' | null>(null);
  const [choiceError, setChoiceError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  // A choice that is being saved keeps saving on another page, so only the goals count as unsaved input.
  useReportUnsaved(!sameGoals(goals, goalDrafts(saved.goals)));
  // A form without changes follows goals saved elsewhere. A save in progress changes saved.goals itself and
  // resets the form when it is done, so it is left alone meanwhile.
  if (goalBase !== saved.goals && !busy && sameGoals(goals, goalDrafts(goalBase))) {
    setGoalBase(saved.goals);
    setGoals(goalDrafts(saved.goals));
  }

  function choose(patch: Partial<Choices>) {
    setDraft(current => ({ ...current, ...patch }));
    setChoiceError('');
    save(preferences => ({ ...preferences, ...patch }), 'Voorkeur opgeslagen.')
      .catch(failure => setChoiceError(errorText(failure)))
      // Saved or not, the draft no longer holds this choice; a newer choice for the same field stays.
      .finally(() => setDraft(current => withoutAttempt(current, patch)));
  }

  function changeGoal(id: string, patch: Partial<GoalDraft>) {
    setGoals(list => list.map(goal => goal.id === id ? { ...goal, ...patch } : goal));
    // The fields now show whether the change fixed them; the message of the last submit would be out of date.
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) { return; }
    setError('');
    let savedGoals: Goal[];
    try {
      savedGoals = readGoals(data.assets, goals);
    } catch (error) {
      setError(errorText(error));
      reveal();
      return;
    }
    setBusy(true);
    setConflicts([]);
    let merged = savedGoals;
    try {
      // Applied to the newest version, also once more after a conflict, so goals saved elsewhere in between stay.
      await save((preferences, newest) => {
        merged = mergeGoals(goalBase, savedGoals, preferences.goals, newest.assets);
        return { ...preferences, goals: merged };
      }, 'Spaardoelen opgeslagen.');
      setGoalBase(merged);
      setGoals(goalDrafts(merged));
    } catch (error) {
      setError(errorText(error));
      if (error instanceof GoalConflictError) {
        setConflicts(error.conflicts);
        // The user has seen the other versions now, so saving again keeps their own.
        const seen = new Set(error.conflicts.filter(conflict => conflict.reason === 'changed').map(conflictId));
        setGoalBase(base => [...base.filter(goal => !seen.has(goal.id)),
          ...error.conflicts.flatMap(conflict => conflict.theirs && seen.has(conflictId(conflict)) ? [conflict.theirs] : [])]);
      }
    } finally {
      setBusy(false);
    }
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
            {milestoneSteps.map(step => <option key={step} value={step}>{step ? 'Elke ' + wholeEuros(step) : 'Geen mijlpalen'}</option>)}
          </select></label>
          <label className="checkbox"><input type="checkbox" checked={choices.includeDebtReturn}
            onChange={event => choose({ includeDebtReturn: event.target.checked })} />Rente op schulden meetellen als verlies</label>
          <p className="field-note">Bij een schuld is de inleg je aflossing. Daalt de schuld minder dan je aflost, dan is het verschil rente.</p>
          {choiceError && <p className="error" role="alert">{choiceError}</p>}
        </section>
        <form ref={form} className="panel settings-card form-stack" onSubmit={submit} noValidate><FormErrors failedSubmits={failedSubmits}>
          <div className="entry-heading"><span className="summary-icon peach"><Flag size={18} /></span><h2>Spaardoelen</h2></div>
          {goals.map(goal => {
            const { id, name, amount, assetIds } = goal;
            const errors = goalErrors(data.assets, goal);
            return <fieldset className="goal-editor" key={id} disabled={busy}>
            <legend>{name.trim() || 'Nieuw spaardoel'}</legend>
            <div className="form-stack">
              <InputField label="Naam van het doel" value={name} maxLength={80} error={errors.name}
                onValue={value => changeGoal(id, { name: value })} placeholder="Bijvoorbeeld Buffer" />
              <InputField label="Streefbedrag in euro’s" inputMode="decimal" value={amount} error={errors.amount}
                onValue={value => changeGoal(id, { amount: value })} placeholder="0,00" autoComplete="off" />
              <FieldGroup legend="Meetellende posten" error={errors.assetIds}>
                {data.assets.map(asset => <label className="checkbox" key={asset.id}>
                  <input type="checkbox" checked={assetIds.includes(asset.id)} onChange={event => changeGoal(id, {
                    assetIds: event.target.checked ? [...assetIds, asset.id] : assetIds.filter(assetId => assetId !== asset.id),
                  })} />
                  {asset.name}{asset.closedOn ? ' (gesloten)' : ''}
                </label>)}
              </FieldGroup>
              {allowsZeroGoal(data.assets, assetIds) && <p className="field-note">Vul € 0 in als streefbedrag om schuldenvrij te worden.</p>}
              <button type="button" className="text-button" disabled={busy}
                onClick={() => { setGoals(list => list.filter(other => other.id !== id)); setError(''); }}>Doel verwijderen</button>
            </div>
          </fieldset>;
          })}
          {!data.assets.length && <p className="field-note">Voeg eerst een post toe om een spaardoel in te stellen.</p>}
          <button type="button" className="button secondary left" disabled={busy || !data.assets.length}
            onClick={() => {
              const goal = { id: crypto.randomUUID(), name: '', amount: '', assetIds: [] };
              setGoals(list => [...list, goal]);
            }}><Plus size={17} /> Spaardoel toevoegen</button>
          {error && <p className="error" role="alert">{error}</p>}
          {conflicts.length > 0 && <div className="form-stack">
            <ul className="restore-diff">{conflicts.map(conflict => <li key={conflictId(conflict)}>
              {conflict.reason === 'removedPost'
                ? <>{describeGoal(conflict.mine, data.assets)}: een van de posten is intussen verwijderd. Kies andere posten en sla opnieuw op.</>
                : <>Elders: {describeGoal(conflict.theirs, data.assets)}. Jouw versie: {describeGoal(conflict.mine, data.assets)}.</>}</li>)}</ul>
            {conflicts.some(conflict => conflict.reason === 'changed')
              && <p className="field-note">Je eigen versie staat nog in het formulier. Sla opnieuw op om die te bewaren, of pas het doel eerst aan.</p>}
          </div>}
          <div className="form-actions">
            <BusyButton className="button primary" busy={busy} busyLabel="Opslaan…"><Check size={17} /> Spaardoelen opslaan</BusyButton></div>
        </FormErrors></form>
      </div>
      <section className="panel settings-card form-stack">
        <div className="entry-heading"><span className="summary-icon purple"><ShieldCheck size={19} /></span><h2>Back-up en herstel</h2></div>
        <p>Je administratie staat online in je eigen account{email ? ' (' + email + ')' : ''} en is op elk apparaat te openen waar je inlogt. Een versleutelde back-up of CSV is een eigen kopie voor als je die ergens anders wilt bewaren.</p>
        <button className="button secondary left" onClick={() => setMode('export')}><Download size={18} /> Versleutelde back-up maken</button>
        <button className="button secondary left" onClick={() => setMode('restore')} disabled={busy}><Upload size={18} /> Back-up herstellen</button>
        <button className="button secondary left" onClick={() => download(csv(data), 'vermogenteller-' + today() + '.csv', 'text/csv;charset=utf-8')}><Download size={18} /> Download als CSV</button>
        <button className="button secondary left" onClick={() => setMode('csv')} disabled={busy}><Upload size={18} /> CSV importeren</button>
        {showLogout && <a className="button secondary left" href={logoutUrl}><LogOut size={18} aria-hidden="true" /> Uitloggen</a>}
      </section>
    </div>
    {mode === 'export' && <ExportDialog data={data} close={() => setMode(null)} />}
    {(mode === 'restore' || mode === 'csv') && <RestoreDialog data={data} revision={revision} restore={restore} csvImport={mode === 'csv'} close={() => setMode(null)} />}
  </>;
}

function ExportDialog({ data, close }: { data: Ledger; close: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Dialog title="Versleutelde back-up maken" onClose={close} busy={busy}><BackupForm data={data} onDone={close} onBusy={setBusy} /></Dialog>;
}

/**
 * The backup form. After a download it starts over with empty fields that do not show their errors yet; the
 * confirmation stays until the next attempt.
 */
function BackupForm({ data, onDone, onBusy }: { data: Ledger; onDone?: () => void; onBusy?: (busy: boolean) => void }) {
  const [round, setRound] = useState(0);
  const [done, setDone] = useState(false);
  return <>
    <BackupFields key={round} data={data} onBusy={onBusy} onStart={() => setDone(false)}
      onDone={() => { setDone(true); setRound(count => count + 1); onDone?.(); }} />
    {done && <p role="status">De back-up is gedownload.</p>}
  </>;
}

function BackupFields({ data, onStart, onDone, onBusy }: {
  data: Ledger; onStart: () => void; onDone: () => void; onBusy?: (busy: boolean) => void;
}) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hintId = useId();
  const { form, reveal, failedSubmits } = useFormErrors();
  const errors = passwordErrors(password, confirmation);
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    onStart();
    if (errors.password || errors.confirmation) {
      reveal();
      return;
    }
    setBusy(true);
    try {
      const file = await encrypt(data, password);
      download(file, 'vermogenteller-backup-' + today() + '.json', 'application/json');
      setBusy(false);
      onDone();
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  }

  return <form ref={form} className="form-stack backup-form" onSubmit={submit} noValidate><FormErrors failedSubmits={failedSubmits}>
    <p>Bewaar dit wachtwoord. Je hebt het nodig om deze back-up te herstellen.</p>
    <InputField label="Back-upwachtwoord" type="password" autoComplete="new-password" value={password} onValue={setPassword}
      error={errors.password} aria-describedby={hintId} />
    <p className="field-note" id={hintId}>Minstens {minPasswordLength} tekens. Een zin van een paar woorden is sterk en goed te onthouden.</p>
    <InputField label="Herhaal je back-upwachtwoord" type="password" autoComplete="new-password" value={confirmation} onValue={setConfirmation}
      error={errors.confirmation} />
    {error && <p className="error" role="alert">{error}</p>}
    <BusyButton className="button primary left" busy={busy} busyLabel="Versleutelen…"><Download size={17} /> Back-up downloaden</BusyButton>
  </FormErrors></form>;
}

/** What the chosen file holds: a CSV is read again on top of each newer version, a decrypted back-up stays as it is. */
type RestoreSource = { csv: string } | { backup: Ledger };

function RestoreDialog({ data, revision, restore, csvImport, close }: {
  data: Ledger; revision: number; restore: (next: Ledger, basedOn: number, notice: string) => Promise<void>; csvImport: boolean; close: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const [source, setSource] = useState<RestoreSource>();
  // The revision the comparison on screen was made with; a confirmation only replaces that revision.
  const [shown, setShown] = useState(revision);
  // The newest revision, also for a check that started on an older render.
  const latest = useRef(revision);
  latest.current = revision;
  // Whether the ledger changed after an earlier comparison was shown, so the user confirms the new one.
  const [changedMeanwhile, setChangedMeanwhile] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const backupId = useId();
  const [error, setError] = useState('');
  // Why the chosen file did not open: at the password field when the password does not fit, else at the file field.
  // It goes once another file or password is chosen.
  const [contentError, setContentError] = useState<{ field: 'file' | 'password'; text: string }>();
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  // A CSV keeps the current notes, preferences and goals, so it is read again whenever the ledger changes.
  const result = useMemo<{ preview?: Ledger; error?: string }>(() => {
    if (!source) {
      return {};
    }
    if ('backup' in source) {
      return { preview: source.backup };
    }
    try {
      return { preview: parseCsv(source.csv, data) };
    } catch (failure) {
      return { error: errorText(failure) };
    }
  }, [source, data]);
  const preview = result.preview;
  // A newer version arrived while the comparison was on screen: show the comparison with it and ask again.
  // While a confirmation runs, its own save brings a newer version too; that one closes the dialog instead.
  if (source && !busy && revision !== shown) {
    setShown(revision);
    setChangedMeanwhile(true);
  }
  // The size is known without reading the file, so a file that is too large is refused before it is read at all.
  const fileError = !file ? (csvImport ? 'Kies een CSV-bestand.' : 'Kies een back-upbestand.')
    : fileSizeError(file.size, csvImport ? 'csv' : 'backup') ?? (contentError?.field === 'file' ? contentError.text : undefined);
  const passwordError = !csvImport && !password ? 'Vul het back-upwachtwoord in.'
    : contentError?.field === 'password' ? contentError.text : undefined;

  async function check(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!file || fileError || passwordError) {
      reveal();
      return;
    }
    setBusy(true);
    try {
      const text = await readImport(file, csvImport ? 'csv' : 'backup');
      if (csvImport) {
        // Read once here, so that a file that does not fit is reported at the file field.
        parseCsv(text, data);
        setSource({ csv: text });
      } else {
        setSource({ backup: await decrypt(text, password) });
      }
      setShown(latest.current);
      setChangedMeanwhile(false);
      setPassword('');
    } catch (error) {
      setContentError({ field: error instanceof BackupPasswordError ? 'password' : 'file', text: errorText(error) });
      reveal();
    }
    finally { setBusy(false); }
  }

  function choose(next: File | undefined) {
    setFile(next);
    setContentError(undefined);
  }

  async function confirm() {
    if (!preview) { return; }
    setBusy(true);
    setError('');
    try {
      await restore(preview, shown, csvImport ? 'CSV geïmporteerd.' : 'Back-up hersteld.');
      close();
    } catch (error) {
      // Nothing was replaced; the newest version is loaded, and the comparison with it follows on the next render.
      if (error instanceof OutdatedError) {
        setChangedMeanwhile(true);
      } else {
        setError(errorText(error));
      }
    } finally {
      setBusy(false);
    }
  }

  const diff = preview ? changes(data, preview) : [];
  return <Dialog title={csvImport ? 'CSV importeren' : 'Back-up herstellen'} onClose={close} busy={busy || backupBusy}>
    {preview ? <div className="form-stack">
      {changedMeanwhile && <p className="error" role="alert">Je administratie is intussen gewijzigd, op een ander apparaat of in een ander venster. Er is niets vervangen. Hieronder zie je de vergelijking met de nieuwste versie: bevestig opnieuw als die klopt.</p>}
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
    </div> : <form ref={form} className="form-stack" onSubmit={check} noValidate><FormErrors failedSubmits={failedSubmits}>
      {csvImport ? <>
        <p className="field-note">Kies een CSV die je eerder met „Download als CSV” hebt gemaakt. Je ziet eerst wat er verandert.</p>
        <FileField label="CSV-bestand" accept=".csv,text/csv" error={fileError} onFile={choose} />
      </> : <>
        <FileField label="Back-upbestand" accept=".json,application/json" error={fileError} onFile={choose} />
        <InputField label="Back-upwachtwoord" type="password" autoComplete="off" value={password} error={passwordError}
          onValue={value => { setPassword(value); setContentError(undefined); }} />
      </>}
      <BusyButton className="button primary left" busy={busy} busyLabel="Controleren…">Bestand controleren</BusyButton>
    </FormErrors></form>}
    {result.error && <p className="error" role="alert">Je administratie is intussen gewijzigd, en deze CSV past daar niet meer bij: {result.error} Er is niets vervangen. Kies het bestand opnieuw of annuleer.</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>;
}

/** A file input with its own error, shown and announced as useFieldError describes. */
function FileField({ label, accept, error, onFile }: { label: string; accept: string; error?: string; onFile(file: File | undefined): void }) {
  const check = useFieldError(error);
  return <label className="field">{label}<input type="file" accept={accept} {...check.describe}
    onChange={event => { check.onType(); onFile(event.target.files?.[0]); }} onBlur={check.onLeave} />{check.message}</label>;
}
