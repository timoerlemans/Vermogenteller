import { useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { today } from '../clock.ts';
import { dateLabel } from '../format.ts';
import { isDebt } from '../ledger/model.ts';
import { unwrap } from '../domain/result.ts';
import { assetUnchanged, sameCategory, deleteAsset, nameError, updateAsset } from '../ledger/operations.ts';
import { fieldText, problemText } from '../messages.ts';
import { deleteImpact, history } from '../ledger/queries.ts';
import type { Asset, Ledger } from '../types/ledger.ts';
import { draftErrors, loanDraft, readDraft } from '../loan.ts';
import type { InterestMethod } from '../types/ledger.ts';
import { BusyButton, colors, Dialog, errorText, FormErrors, InputField, useFormErrors } from '../ui.tsx';
import type { LoanDraft } from '../types/loan.ts';
import type { Save } from '../types/ui.ts';
import { Amount, CategoryField, AvailabilityField } from './fields.tsx';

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

export function AssetDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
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
