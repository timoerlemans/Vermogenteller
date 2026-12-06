import { useId, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CalendarDays, Check, ChevronDown, ListPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { proposeBalanceText, saveBalances } from './balances.ts';
import { today } from './clock.ts';
import { planClosure, planNewAsset, planUpdate, yearEndLines, yearRangeErrors } from './entryPlanning.ts';
import { dateLabel, decimal, euros, monthYear, signed } from './format.ts';
import { availabilityLabels, kinds } from './labels.ts';
import { defaultAvailability, isDebt } from './ledger/model.ts';
import { newId } from './browser.ts';
import { unwrap } from './domain/result.ts';
import { assetUnchanged, sameCategory, deleteAsset, moveAsset, moveMeasurement, nameError, updateAsset } from './ledger/operations.ts';
import { fieldText, problemText } from './messages.ts';
import { deleteImpact, history, noteOn } from './ledger/queries.ts';
import { lifetimeReturn } from './ledger/returns.ts';
import type { Availability, Asset, Kind, Ledger, Measurement } from './types/ledger.ts';
import { draftErrors, loanDraft, loanOutlook, rateLabel, readDraft } from './loan.ts';
import type { InterestMethod } from './types/ledger.ts';
import { AssetIcon, assetColor, BusyButton, CheckboxField, colors, DateControl, Dialog, Empty, errorText, FormErrors, InputField, TableScroll, useFieldError, useFormErrors, useReportUnsaved } from './ui.tsx';
import type { LoanDraft } from './types/loan.ts';
import type { ContributionDraft, ContributionField as ContributionFieldPlan, EntryDraft } from './types/entryPlanning.ts';
import type { NoteDraft, Save } from './types/ui.ts';

/** An amount in euros with its own error; the euro sign makes it differ from InputField. */
function Amount({ label, value, onChange, required = false, calculated = false, error }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; calculated?: boolean; error?: string;
}) {
  const check = useFieldError(error);
  return <label className="field"><span>{label}</span><div className={'amount-input' + (calculated ? ' calculated' : '') + (check.shown ? ' invalid' : '')}><span aria-hidden="true">€</span>
    <input inputMode="decimal" value={value} onChange={event => { check.onType(); onChange(event.target.value); }}
      onBlur={check.onLeave} placeholder="0,00" required={required} autoComplete="off" {...check.describe} />
  </div>{check.message}</label>;
}

function CategoryField({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  return <label className="field">Categorie<select value={kind} onChange={event => onChange(event.target.value as Kind)}>
    {Object.entries(kinds).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
  </select></label>;
}

function AvailabilityField({ kind, value, onChange }: { kind: Kind; value?: Availability; onChange: (value: Availability) => void }) {
  if (isDebt(kind)) { return null; }
  return <label className="field">Beschikbaarheid<select value={value ?? defaultAvailability(kind)} onChange={event => onChange(event.target.value as Availability)}>
    {Object.entries(availabilityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>;
}

export function AddDialog({ data, onClose, save }: { data: Ledger; onClose: () => void; save: Save }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('savings');
  const [availability, setAvailability] = useState<Availability>();
  const [date, setDate] = useState(today);
  const [balance, setBalance] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  const now = today();
  const plan = planNewAsset(data, { name, kind, availability, date, balance }, now);
  useReportUnsaved(name.trim() !== '' || balance.trim() !== '');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    let next;
    try {
      next = plan.apply(newId());
    } catch (error) {
      setError(errorText(error));
      reveal();
      return;
    }
    setBusy(true);
    try {
      await save(next, 'Post toegevoegd.');
      onClose();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <Dialog title="Post toevoegen" onClose={onClose} busy={busy}>
    <form ref={form} className="form-stack" onSubmit={submit} noValidate><FormErrors failedSubmits={failedSubmits}>
      <InputField label="Naam" value={name} onValue={setName} error={plan.errors.name} maxLength={80} placeholder="Bijvoorbeeld Spaarrekening" autoFocus required />
      <CategoryField kind={kind} onChange={value => { setKind(value); setAvailability(undefined); }} />
      <AvailabilityField kind={kind} value={availability} onChange={setAvailability} />
      {kind === 'mortgage' && <p className="field-note">Voeg de woningwaarde apart toe onder Vastgoed.</p>}
      <InputField label="Datum beginstand" type="date" value={date} max={now} onValue={setDate} error={plan.errors.date} required />
      <Amount label={isDebt(kind) ? 'Openstaande schuld' : 'Beginstand'} value={balance} onChange={setBalance} error={plan.errors.balance} required />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Annuleren</button>
        <BusyButton className="button primary" busy={busy} busyLabel="Toevoegen…"><Plus size={17} /> Toevoegen</BusyButton></div>
    </FormErrors></form>
  </Dialog>;
}

function ContributionField({ field, error, debt = false, onChange }: {
  field: ContributionFieldPlan; error?: string; debt?: boolean; onChange: (draft: ContributionDraft) => void;
}) {
  const label = debt ? 'Betaald (aflossing + rente)' : 'Netto-inleg';
  const split = field.kind === 'input' ? field.split : undefined;
  const typed = field.kind === 'input' && field.draft.mode === 'amount';
  // A split that does not fit is shown at the amount, or at the choice when the user picked no amount.
  // The choice is a select, which counts as left as soon as it changes.
  const choice = useFieldError(typed ? undefined : split?.error);
  if (field.kind === 'hidden') { return null; }
  if (field.kind === 'aggregate') { return <p className="field-note">Voor deze datum is alleen de totale inleg vanaf {dateLabel(field.from)} bekend. Bewerk een tussenliggende meting om de inleg te verdelen.</p>; }
  const { draft } = field;
  return <div className="flow-fields">
    {split && <p className="field-note">De totale inleg van {dateLabel(split.from)} t/m {dateLabel(split.to)} is {euros(split.cents)}. Vul in welk deel vóór of op deze peildatum viel.</p>}
    <label className="field">{label}<select aria-label={label} value={draft.mode} {...choice.describe}
      onChange={event => { choice.onLeave(); onChange({ ...draft, mode: event.target.value as ContributionDraft['mode'] }); }}>
      <option value="unknown">Weet ik niet</option><option value="zero">{field.automatic ? 'Bereken rendement automatisch' : '€ 0'}</option><option value="amount">Bedrag invoeren</option>
    </select>{choice.message}</label>
    {typed && <Amount label={'Bedrag ' + label.toLowerCase()} value={draft.amount} onChange={amount => onChange({ ...draft, amount })} required
      calculated={field.calculated} error={error ?? split?.error} />}
    <p className="field-note">{debt ? 'Wat je in deze periode hebt betaald. Daalt de schuld minder, dan is het verschil rente.'
      : 'Ingelegd min opgenomen. Een negatief bedrag betekent dat je meer hebt opgenomen.'}
      {field.suggested && ' Voorgesteld op basis van de vorige periode.'}
      {field.calculated && ' Berekend uit het maandbedrag.'}</p>
    {split?.remaining !== undefined && <p className="field-note">Resterende inleg t/m {dateLabel(split.to)} is {euros(split.remaining)}.</p>}
    {split && draft.mode === 'unknown' && <p className="field-note">Het rendement over de oorspronkelijke periode blijft beschikbaar.</p>}
  </div>;
}

export function Update({ data, date, setDate, save, add, complete }: {
  data: Ledger; date: string; setDate: (date: string) => void; save: Save; add: () => void; complete: () => void;
}) {
  // Kept here so that typed balances survive a change of the measurement date.
  const [drafts, setDrafts] = useState<Record<string, EntryDraft>>({});
  // Typed notes per measurement date, so that changing the date and coming back shows them again.
  const [notes, setNotes] = useState<Record<string, NoteDraft>>({});
  // Read when a save completes, which can be after renders that the save callback itself did not see.
  const latestNotes = useRef(notes);
  latestNotes.current = notes;
  const markNotesSaved = useReportUnsaved(Object.values(notes).some(noteChanged));

  /**
   * After a save of savedOn with the note text saved: drops its draft, unless the user typed on during the save, and
   * with no other changed note left, leaving the page asks nothing.
   */
  function noteSaved(savedOn: string, text: string) {
    const rest = Object.fromEntries(Object.entries(latestNotes.current).filter(([day]) => day !== savedOn));
    const typed = latestNotes.current[savedOn]?.text;
    if (typed !== undefined && typed !== text) {
      rest[savedOn] = { start: text.trim(), text: typed };
    }
    if (!Object.values(rest).some(noteChanged)) {
      markNotesSaved();
    }
    setNotes(rest);
  }

  return <>
    <div className="section-heading"><div><h1>Bijwerken</h1><p>Leg de saldi vast van de posten die je hebt gecontroleerd.</p></div>
      {data.assets.length > 0 && <DateControl ariaLabel="Peildatum bijwerken" value={date} max={today()} onChange={setDate} />}
    </div>
    {data.assets.length ? <UpdateForm key={date} data={data} date={date} drafts={drafts} setDrafts={setDrafts}
      note={notes[date]} setNote={text => setNotes(old => ({ ...old, [date]: { start: old[date]?.start ?? noteOn(data, date), text } }))}
      save={save} complete={savedNote => {
        // Every typed balance went into this save; a user who stays after the warning starts afresh.
        setDrafts({});
        noteSaved(date, savedNote);
        complete();
      }} />
      : <Empty title="Voeg eerst een post toe" action={<button className="button primary" onClick={add}><Plus size={18} /> Post toevoegen</button>}>
        Daarna kun je op elke peildatum een stand vastleggen.
      </Empty>}
  </>;
}

const noteChanged = (draft: NoteDraft) => draft.text.trim() !== draft.start;

function UpdateForm({ data, date, drafts, setDrafts, note: draftNote, setNote, save, complete }: {
  data: Ledger; date: string; save: Save; complete: (savedNote: string) => void;
  drafts: Record<string, EntryDraft>; setDrafts: Dispatch<SetStateAction<Record<string, EntryDraft>>>;
  note: NoteDraft | undefined; setNote: (text: string) => void;
}) {
  const note = draftNote?.text ?? noteOn(data, date);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  const plan = planUpdate(data, date, drafts, note);
  // The notes report their own changes in Update, since a note typed on another date also counts.
  const markSaved = useReportUnsaved(Object.keys(drafts).length > 0);

  function changeDraft(assetId: string, patch: EntryDraft) {
    setDrafts(old => ({ ...old, [assetId]: { ...old[assetId], ...patch } }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    let next;
    try {
      next = plan.apply();
    } catch (error) {
      setError(errorText(error));
      reveal();
      return;
    }
    setBusy(true);
    try {
      await save(next, 'Standen opgeslagen.');
      markSaved();
      complete(note);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  if (!plan.rows.length) { return <Empty title="Geen openstaande posten">Kies een eerdere datum om historische saldi te corrigeren.</Empty>; }
  return <form ref={form} onSubmit={submit} noValidate><FormErrors failedSubmits={failedSubmits}>
    <div className="entry-grid">
      {plan.rows.map(({ asset, previous, balance, balanceError, contribution, contributionError, gain, calculated, debitDay }) => (
        <article key={asset.id} className="panel entry-card">
          <div className="entry-heading"><AssetIcon kind={asset.kind} /><div><h2>{asset.name}</h2><p>{kinds[asset.kind]}</p></div></div>
          <p className="entry-last">{previous
            ? <>Vorige stand <strong>{euros(previous.cents)}</strong> op {dateLabel(previous.date)}</>
            : 'Geen eerdere stand op deze peildatum.'}</p>
          <Amount label={isDebt(asset.kind) ? 'Openstaande schuld' : 'Saldo op de peildatum'} value={balance}
            calculated={!!calculated && drafts[asset.id]?.balance === undefined}
            error={balanceError}
            onChange={value => changeDraft(asset.id, { balance: value })} />
          {calculated && drafts[asset.id]?.balance === undefined && <p className="field-note">{'Berekend: ' + calculated.debits +
            (calculated.debits === 1 ? ' afschrijving' : ' afschrijvingen') + ' van ' + euros(calculated.payment) + ' sinds de vorige stand.'}</p>}
          {debitDay && <p className="field-note">Op deze dag wordt het maandbedrag afgeschreven. Vul de stand ná de afschrijving in.</p>}
          <ContributionField field={contribution} error={contributionError} debt={isDebt(asset.kind)}
            onChange={value => changeDraft(asset.id, { contribution: value })} />
          {gain !== null && <p className={'entry-gain ' + (gain < 0 ? 'negative' : 'positive')}>
            {isDebt(asset.kind) && gain <= 0 ? 'Rente ' + euros(Math.abs(gain)) : 'Rendement ' + signed(gain)}</p>}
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
      <BusyButton className="button primary" busy={busy} busyLabel="Opslaan…"><Check size={18} /> Standen opslaan</BusyButton>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </FormErrors></form>;
}

export function Assets({ data, add, edit, save, preview }: {
  data: Ledger; add: () => void; edit: (date: string) => void; save: Save; preview: boolean;
}) {
  const [closing, setClosing] = useState<Asset | null>(null);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [error, setError] = useState('');
  // Which assets show their details; a heading with a disclosure button instead of a summary keeps the heading a heading.
  const [expanded, setExpanded] = useState<string[]>([]);
  const idPrefix = useId();
  function toggle(id: string) {
    setExpanded(current => current.includes(id) ? current.filter(other => other !== id) : [...current, id]);
  }
  async function move(asset: Asset, step: -1 | 1) {
    setError('');
    try { await save(unwrap(moveAsset(data, asset.id, step)), 'Volgorde aangepast.'); }
    catch (error) { setError(errorText(error)); }
  }
  const [moving, setMoving] = useState<{ asset: Asset; point: Measurement } | null>(null);
  const [bulk, setBulk] = useState<Asset | null>(null);
  return <>
    <div className="section-heading"><div><h1>Bezittingen</h1><p>Beheer je rekeningen, beleggingen, vastgoed, hypotheken en andere schulden.</p></div>
      {data.assets.length > 0 && !preview && <button className="button primary" onClick={add}><Plus size={18} /> Post toevoegen</button>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {data.assets.length ? <div className="asset-list">{data.assets.map(asset => {
      const points = history(data, asset.id).toReversed();
      const group = data.assets.filter(row => isDebt(row.kind) === isDebt(asset.kind));
      const position = group.indexOf(asset);
      const lifetime = lifetimeReturn(data, points[0].date, asset.id);
      const projection = loanOutlook(asset, history(data, asset.id));
      const open = expanded.includes(asset.id);
      const contentId = idPrefix + asset.id;
      // The facts next to the button, read out as its description.
      const factsId = contentId + '-facts', returnId = contentId + '-return', amountId = contentId + '-amount';
      return <section className={'panel asset-details' + (open ? ' open' : '')} key={asset.id}>
        <div className="asset-summary"><AssetIcon kind={asset.kind} /><div><h2><button type="button" className="asset-toggle"
          aria-expanded={open} aria-controls={contentId}
          aria-describedby={[factsId, lifetime ? returnId : '', amountId].filter(Boolean).join(' ')} onClick={() => toggle(asset.id)}>
          <i className="asset-swatch" style={{ background: assetColor(asset) }} aria-hidden="true" />{asset.name}</button></h2>
          <p id={factsId}>{kinds[asset.kind]} · {asset.closedOn ? 'Gesloten op ' : 'Bijgewerkt op '}{dateLabel(points[0].date)}</p>
          {lifetime && <p className="asset-return" id={returnId}>{isDebt(asset.kind)
            ? <>Betaald {euros(lifetime.contribution)} · {lifetime.gain <= 0 ? 'Rente ' + euros(Math.abs(lifetime.gain)) : 'Rendement ' + signed(lifetime.gain)}</>
            : <>Ingelegd {signed(lifetime.contribution)} · Rendement <span className={lifetime.gain < 0 ? 'negative' : 'positive'}>{signed(lifetime.gain)}
              {lifetime.pct !== null && ' (' + decimal(lifetime.pct) + '%)'}</span></>}</p>}</div>
          <strong id={amountId}>{euros(points[0].cents)}</strong><ChevronDown size={18} aria-hidden="true" />
        </div>
        <div className="asset-content" id={contentId} hidden={!open}>
          {projection && <><h3>Verwacht vanaf {dateLabel(projection.from)}</h3>
            <ul className="holdings">{projection.at.map(row => <li key={row.years}><div><b>over {row.years} jaar</b></div><strong>{euros(row.cents)}</strong></li>)}</ul>
            <p className="field-note projection-note">{projection.paidOffOn ? 'afgelost in ' + monthYear(projection.paidOffOn) + ' (als rente en maandbedrag gelijk blijven)'
              : 'niet binnen ' + projection.horizonYears + ' jaar afgelost'}{' · rente ' + rateLabel(projection.rate)}</p></>}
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
            <button type="button" className="text-button" onClick={() => setEditing(asset)}><Pencil size={16} /> Bewerken</button>
            <button type="button" className="text-button" onClick={() => setBulk(asset)}><ListPlus size={16} /> Standen invoeren</button>
            {/* One unit, so the pair stays together when the row wraps. */}
            <span className="move-buttons">
              <button type="button" className="icon-button" aria-label={asset.name + ' omhoog'} disabled={position === 0}
                onClick={() => move(asset, -1)}><ArrowUp size={16} /></button>
              <button type="button" className="icon-button" aria-label={asset.name + ' omlaag'} disabled={position === group.length - 1}
                onClick={() => move(asset, 1)}><ArrowDown size={16} /></button>
            </span>
            {!asset.closedOn && <button type="button" className="text-button" onClick={() => setClosing(asset)}>Post sluiten <ArrowRight size={16} /></button>}
          </div>}
        </div>
      </section>;
    })}</div> : <Empty title="Je hebt nog geen bezittingen of schulden"
      action={<button className="button primary" onClick={add}><Plus size={18} /> Post toevoegen</button>}>
      Begin met een rekening, belegging, woning, hypotheek of andere schuld.
    </Empty>}
    {editing && <AssetDialog asset={editing} data={data} save={save} onClose={() => setEditing(null)} />}
    {closing && <CloseDialog asset={closing} data={data} save={save} onClose={() => setClosing(null)} />}
    {moving && <MeasurementDateDialog {...moving} data={data} save={save} onClose={() => setMoving(null)} />}
    {bulk && <BalancesDialog asset={bulk} data={data} save={save} onClose={() => setBulk(null)} />}
  </>;
}

const statusLabels = { new: 'Nieuw', overwrite: 'Overschrijven', skip: 'Overslaan', invalid: 'Ongeldig' } as const;

function BalancesDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [text, setText] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [firstYear, setFirstYear] = useState('');
  const [lastYear, setLastYear] = useState(() => String(new Date().getFullYear() - 1));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const proposal = proposeBalanceText(data, asset.id, text, overwrite, today());
  const problems = proposal.counts.invalid;
  const skipped = proposal.counts.skip;
  const count = proposal.applied;
  const debt = isDebt(asset.kind);
  const yearErrors = yearRangeErrors(firstYear, lastYear);
  const problemsId = useId();
  useReportUnsaved(text.trim() !== '');

  function addYears() {
    setError('');
    if (yearErrors.first || yearErrors.last) { return; }
    try {
      const added = yearEndLines(Number(firstYear), Number(lastYear));
      setText(old => old.trim() ? old.replace(/\s+$/, '') + '\n' + added : added);
    } catch (error) { setError(errorText(error)); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || problems || !count) { return; }
    setBusy(true);
    setError('');
    try {
      await save(saveBalances(proposal), count === 1 ? '1 stand opgeslagen.' : count + ' standen opgeslagen.');
      onClose();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <Dialog title={'Standen invoeren voor ' + asset.name} onClose={onClose} wide busy={busy}>
    <form className="form-stack" onSubmit={submit}>
      <label className="field">Standen<textarea value={text} rows={7} autoFocus spellCheck={false}
        aria-invalid={problems > 0 || undefined} aria-describedby={problems > 0 ? problemsId : undefined}
        onChange={event => { setText(event.target.value); setError(''); }}
        placeholder={'31-12-2022\t12.500,00\n31-12-2023\t14.250,00\t1.200,00'} /></label>
      <p className="field-note">Eén regel per peildatum: datum, {debt ? 'openstaande schuld' : 'saldo'} en optioneel de {debt ? 'netto-aflossing' : 'netto-inleg'} sinds de vorige stand,
        gescheiden door een tab of puntkomma. Je kunt kolommen uit een spreadsheet plakken.</p>
      <div className="year-fill">
        <InputField label="Elk jaar per 31-12 van" inputMode="numeric" autoComplete="off" value={firstYear} placeholder="2015"
          error={firstYear ? yearErrors.first : undefined} onValue={setFirstYear} />
        <InputField label="tot en met" inputMode="numeric" autoComplete="off" value={lastYear}
          error={lastYear ? yearErrors.last : undefined} onValue={setLastYear} />
        <button type="button" className="button secondary" onClick={addYears}
          disabled={!firstYear || !lastYear || !!yearErrors.first || !!yearErrors.last}>Datums toevoegen</button>
      </div>
      <label className="checkbox"><input type="checkbox" checked={overwrite} onChange={event => setOverwrite(event.target.checked)} /> Bestaande standen overschrijven</label>
      {proposal.rows.length > 0 && <TableScroll label="Voorvertoning van de standen"><table className="statement balance-preview">
        <thead><tr><th scope="col">Peildatum</th><th scope="col">{debt ? 'Schuld' : 'Saldo'}</th><th scope="col">{debt ? 'Aflossing' : 'Inleg'}</th><th scope="col">Status</th></tr></thead>
        <tbody>{proposal.rows.map(row => {
          if ('error' in row) {
            return <tr key={row.line} className="invalid"><th scope="row">Regel {row.line}</th><td colSpan={2}>{row.text}</td><td>{row.error}</td></tr>;
          }
          const check = row.check;
          return <tr key={row.line} className={check.status}>
            <th scope="row">{dateLabel(check.date)}</th><td>{euros(check.cents)}</td>
            <td>{check.contribution != null ? signed(check.contribution) : '–'}</td>
            <td>{statusLabels[check.status]}
              {check.status === 'invalid' && <small> · {check.error}</small>}
              {(check.status === 'skip' || check.status === 'overwrite') && <small> · nu {euros(check.existing!)}</small>}
              {check.status !== 'invalid' && check.status !== 'skip' && check.contributionFrom && <small> · inleg vanaf {dateLabel(check.contributionFrom)}</small>}</td>
          </tr>;
        })}</tbody>
      </table></TableScroll>}
      {problems > 0 && <p className="error" id={problemsId} role="alert">{problems === 1 ? '1 regel is' : problems + ' regels zijn'} ongeldig. Pas ze aan voordat je opslaat.</p>}
      {skipped > 0 && <p className="field-note">{skipped === 1 ? '1 datum heeft' : skipped + ' datums hebben'} al een stand en {skipped === 1 ? 'wordt' : 'worden'} overgeslagen.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Annuleren</button>
        <BusyButton className="button primary" busy={busy} busyLabel="Opslaan…" disabled={problems > 0 || !count}><Check size={17} />
          {count ? (count === 1 ? '1 stand opslaan' : count + ' standen opslaan') : 'Opslaan'}</BusyButton></div>
    </form>
  </Dialog>;
}

function MeasurementDateDialog({ asset, point, data, save, onClose }: {
  asset: Asset; point: Measurement; data: Ledger; save: Save; onClose: () => void;
}) {
  const [date, setDate] = useState(point.date);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  const now = today();
  // An unchanged date is not an error: saving is then simply off, also for the closing balance that cannot move.
  const moved = date && date !== point.date ? moveMeasurement(data, asset.id, { from: point.date, to: date, now }) : undefined;
  const dateError = date === point.date ? undefined : !date ? 'Kies de nieuwe peildatum.'
    : fieldText(moved && !moved.ok ? moved.error : undefined);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || date === point.date) { return; }
    if (dateError) {
      reveal();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await save(unwrap(moveMeasurement(data, asset.id, { from: point.date, to: date, now: today() })), 'Peildatum gewijzigd.');
      onClose();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <Dialog title="Peildatum wijzigen" onClose={onClose} busy={busy}>
    <form ref={form} className="form-stack" onSubmit={submit} noValidate><FormErrors failedSubmits={failedSubmits}>
      <p><strong>{asset.name}</strong> · {euros(point.cents)}</p>
      <InputField label="Nieuwe peildatum" type="date" value={date} max={now} autoFocus error={dateError}
        onValue={value => { setDate(value); setError(''); }} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Annuleren</button>
        <BusyButton className="button primary" busy={busy} busyLabel="Opslaan…" disabled={date === point.date}><Check size={17} /> Opslaan</BusyButton></div>
    </FormErrors></form>
  </Dialog>;
}

function LoanFields({ value, onChange }: { value: LoanDraft; onChange: (value: LoanDraft) => void }) {
  const terms = value.terms;
  const setTerm = (index: number, change: Partial<LoanDraft['terms'][number]>) =>
    onChange({ ...value, terms: terms.map((term, position) => position === index ? { ...term, ...change } : term) });
  const errors = draftErrors(value);
  return <fieldset className="loan-fields">
    <label className="checkbox"><input type="checkbox" checked={value.enabled} onChange={event => onChange({ ...value, enabled: event.target.checked })} /> Rente en maandbedrag bijhouden</label>
    {value.enabled && <>
      <label className="field">Rentemethode<select value={value.method} onChange={event => onChange({ ...value, method: event.target.value as InterestMethod })}>
        <option value="nominal">Jaarrente / 12 (hypotheek, de meeste leningen)</option>
        <option value="effective">Per maand samengesteld (DUO)</option>
      </select></label>
      <label className="field">Afschrijfdag<select value={value.debitDay} onChange={event => onChange({ ...value, debitDay: Number(event.target.value) })}>
        <option value={0}>Laatste werkdag</option>
        {Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
      </select></label>
      {terms.map((term, index) => <div className="loan-term" key={index}>
        <InputField label="Vanaf" type="date" value={term.from} required error={errors[index].from} onValue={from => setTerm(index, { from })} />
        <InputField label="Rente (%)" inputMode="decimal" value={term.rate} placeholder="0,000" required autoComplete="off"
          error={errors[index].rate} onValue={rate => setTerm(index, { rate })} />
        <Amount label="Maandbedrag" value={term.payment} onChange={payment => setTerm(index, { payment })} error={errors[index].payment} required />
        <button type="button" className="icon-button" aria-label={'Verwijder periode vanaf ' + (term.from ? dateLabel(term.from) : 'onbekende datum')}
          disabled={terms.length === 1} onClick={() => onChange({ ...value, terms: terms.filter((_, position) => position !== index) })}><Trash2 size={16} /></button>
      </div>)}
      <button type="button" className="text-button" onClick={() => onChange({ ...value, terms: [...terms, { from: today(), rate: terms.at(-1)!.rate, payment: terms.at(-1)!.payment }] })}>
        <Plus size={16} /> Periode toevoegen</button>
    </>}
  </fieldset>;
}

function AssetDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [name, setName] = useState(asset.name);
  const [color, setColor] = useState(asset.color);
  const [kind, setKind] = useState(asset.kind);
  const [availability, setAvailability] = useState(asset.availability);
  const [initialLoan] = useState(() => loanDraft(asset, history(data, asset.id), today()));
  const [loan, setLoanDraft] = useState(initialLoan);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  const categoryKept = sameCategory(asset, kind, availability);
  // The draft is compared as typed, so an unfinished loan still enables saving and then shows its error.
  const loanEdited = isDebt(kind) && JSON.stringify(loan) !== JSON.stringify(initialLoan) && (loan.enabled || !!asset.loan);
  const unchanged = !loanEdited && assetUnchanged(asset, { name, color, kind, availability });

  async function run(next: () => Ledger, message: string) {
    if (busy) { return; }
    setBusy(true);
    setError('');
    try {
      await save(next(), message);
      onClose();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (unchanged) { return; }
    let edited;
    // readDraft throws the text of an invalid loan draft.
    try { edited = loanEdited ? readDraft(loan) ?? null : undefined; }
    catch (error) { setError(errorText(error)); reveal(); return; }
    const edit = updateAsset(data, asset.id, { name, color, kind, availability, loan: edited });
    if (!edit.ok) { setError(problemText(edit.error)); reveal(); return; }
    run(() => edit.value, 'Post bijgewerkt.');
  }

  if (deleting) {
    const impact = deleteImpact(data, asset.id);
    return <Dialog title={asset.name + ' verwijderen'} onClose={onClose} busy={busy}>
      <div className="form-stack">
        <p>Je verwijdert <strong>{asset.name}</strong> met {impact.measurements === 1 ? '1 stand' : impact.measurements + ' standen'}
          {impact.contributions > 0 && <> en {impact.contributions === 1 ? '1 inlegperiode' : impact.contributions + ' inlegperiodes'}</>}.
          Dit kun je niet ongedaan maken, behalve met een back-up.</p>
        {impact.goals.length > 0 && <p>De post verdwijnt uit {impact.goals.length === 1 ? 'het spaardoel' : 'de spaardoelen'} {impact.goals.join(', ')}.</p>}
        {impact.dropped.length > 0 && <p>{impact.dropped.length === 1 ? 'Het spaardoel' : 'De spaardoelen'} {impact.dropped.join(', ')} {impact.dropped.length === 1 ? 'vervalt' : 'vervallen'}, omdat er geen posten meer in zitten.</p>}
        <p className="field-note">Wil je de historie bewaren? Sluit de post dan in plaats van hem te verwijderen.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="form-actions"><button type="button" className="button secondary" onClick={() => setDeleting(false)} disabled={busy}>Terug</button>
          <BusyButton type="button" className="button danger" busy={busy} busyLabel="Verwijderen…" onClick={() => run(() => unwrap(deleteAsset(data, asset.id)), 'Post verwijderd.')}>
            <Trash2 size={17} /> Definitief verwijderen</BusyButton></div>
      </div>
    </Dialog>;
  }

  return <Dialog title="Post bewerken" onClose={onClose} busy={busy}>
    <form ref={form} className="form-stack" onSubmit={submit} noValidate><FormErrors failedSubmits={failedSubmits}>
      <InputField label="Naam" value={name} maxLength={80} required error={fieldText(nameError(name))} onValue={value => { setName(value); setError(''); }} />
      <div className="color-field"><label className="field">Kleur<input type="color" value={color ?? colors[kind]}
        onChange={event => setColor(event.target.value)} /></label>
        {color && <button type="button" className="text-button" onClick={() => setColor(undefined)}>Standaardkleur</button>}</div>
      <CategoryField kind={kind} onChange={value => { setKind(value); setAvailability(value === asset.kind ? asset.availability : undefined); setError(''); }} />
      <AvailabilityField kind={kind} value={availability} onChange={setAvailability} />
      {isDebt(kind) && <LoanFields value={loan} onChange={value => { setLoanDraft(value); setError(''); }} />}
      {!isDebt(kind) && asset.loan && <p className="field-note">De rente en het maandbedrag vervallen als je deze post geen schuld meer laat zijn.</p>}
      {!categoryKept && <p className="field-note">De nieuwe indeling geldt ook voor eerdere peildata.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions dialog-split">
        <button type="button" className="text-button danger-text" onClick={() => { setDeleting(true); setError(''); }}><Trash2 size={16} /> Verwijderen</button>
        <span><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Annuleren</button>
          <BusyButton className="button primary" busy={busy} busyLabel="Opslaan…" disabled={unchanged}><Check size={17} /> Opslaan</BusyButton></span></div>
    </FormErrors></form>
  </Dialog>;
}

function CloseDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
  const [date, setDate] = useState(today);
  const [confirmed, setConfirmed] = useState(false);
  const [destination, setDestination] = useState('');
  const [balance, setBalance] = useState('');
  const [sourceFlow, setSourceFlow] = useState<ContributionDraft>();
  const [destinationFlow, setDestinationFlow] = useState<ContributionDraft>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, reveal, failedSubmits } = useFormErrors();
  const now = today();
  const plan = planClosure(data, asset.id, date, {
    confirmed,
    contribution: sourceFlow,
    recipientId: destination,
    recipient: { balance, contribution: destinationFlow },
  }, now);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    let next;
    try {
      next = plan.apply();
    } catch (error) {
      setError(errorText(error));
      reveal();
      return;
    }
    setBusy(true);
    try {
      await save(next, 'Post gesloten.');
      onClose();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  const { latest, recipient } = plan;
  if (!latest) { return null; }
  return <Dialog title={asset.name + ' sluiten'} onClose={onClose} busy={busy}>
    <form ref={form} className="form-stack" onSubmit={submit}><FormErrors failedSubmits={failedSubmits}>
      <p>De laatst bekende stand is <strong>{euros(latest.cents)}</strong> op {dateLabel(latest.date)}.</p>
      <InputField label="Sluitingsdatum" type="date" value={date} min={latest.date} max={now} error={plan.errors.date}
        onValue={value => { setDate(value); setDestination(''); setConfirmed(false); setSourceFlow(undefined); }} />
      <CheckboxField label="Ik bevestig een eindstand van € 0 op deze datum." checked={confirmed} error={plan.errors.confirmed} onValue={setConfirmed} />
      {plan.contribution && <ContributionField field={plan.contribution} error={plan.errors.contribution} debt={isDebt(asset.kind)} onChange={setSourceFlow} />}
      <label className="field">Tegenrekening<select value={destination} onChange={event => {
        setDestination(event.target.value);
        setBalance('');
        setDestinationFlow(undefined);
      }}>
        <option value="">Geen tegenrekening</option>{plan.recipients.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      {recipient && <><Amount label={'Nieuw saldo van ' + recipient.asset.name} value={balance} onChange={setBalance} error={plan.errors.balance} />
        <ContributionField field={recipient.contribution} error={plan.errors.recipientContribution} debt={isDebt(recipient.asset.kind)} onChange={setDestinationFlow} /></>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Annuleren</button>
        <BusyButton className="button primary" busy={busy} busyLabel="Sluiten…">Post sluiten</BusyButton></div>
    </FormErrors></form>
  </Dialog>;
}
