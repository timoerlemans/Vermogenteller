import { useId, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CalendarDays, Check, ChevronDown, ListPlus, Pencil, Plus } from 'lucide-react';
import { today } from './clock.ts';
import { planUpdate } from './entryPlanning.ts';
import { dateLabel, decimal, euros, monthYear, signed } from './format.ts';
import { kinds } from './labels.ts';
import { isDebt } from './ledger/model.ts';
import { unwrap } from './domain/result.ts';
import { moveAsset } from './ledger/operations.ts';
import { history, noteOn } from './ledger/queries.ts';
import { lifetimeReturn } from './ledger/returns.ts';
import type { Asset, Ledger, Measurement } from './types/ledger.ts';
import { loanOutlook, rateLabel } from './loan.ts';
import { AssetIcon, assetColor, BusyButton, DateControl, Empty, errorText, FormErrors, useFormErrors, useReportUnsaved } from './ui.tsx';
import type { EntryDraft } from './types/entryPlanning.ts';
import type { NoteDraft, Save } from './types/ui.ts';
import { Amount, ContributionField } from './entries/fields.tsx';
import { BalancesDialog } from './entries/BalancesDialog.tsx';
import { MeasurementDateDialog } from './entries/MeasurementDateDialog.tsx';
import { AssetDialog } from './entries/AssetDialog.tsx';
import { CloseDialog } from './entries/CloseDialog.tsx';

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
