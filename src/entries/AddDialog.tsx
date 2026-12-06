import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { today } from '../clock.ts';
import { planNewAsset } from '../entryPlanning.ts';
import { isDebt } from '../ledger/model.ts';
import { newId } from '../browser.ts';
import type { Availability, Kind, Ledger } from '../types/ledger.ts';
import { BusyButton, Dialog, errorText, FormErrors, InputField, useFormErrors, useReportUnsaved } from '../ui.tsx';
import type { Save } from '../types/ui.ts';
import { Amount, CategoryField, AvailabilityField } from './fields.tsx';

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
