import { useState, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import { today } from '../clock.ts';
import { euros } from '../format.ts';
import { unwrap } from '../domain/result.ts';
import { moveMeasurement } from '../ledger/operations.ts';
import { fieldText } from '../messages.ts';
import type { Asset, Ledger, Measurement } from '../types/ledger.ts';
import { BusyButton, Dialog, errorText, FormErrors, InputField, useFormErrors } from '../ui.tsx';
import type { Save } from '../types/ui.ts';

export function MeasurementDateDialog({ asset, point, data, save, onClose }: {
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
