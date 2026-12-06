import { useState, type FormEvent } from 'react';
import { today } from '../clock.ts';
import { planClosure } from '../entryPlanning.ts';
import { dateLabel, euros } from '../format.ts';
import { isDebt } from '../ledger/model.ts';
import type { Asset, Ledger } from '../types/ledger.ts';
import { BusyButton, CheckboxField, Dialog, errorText, FormErrors, InputField, useFormErrors } from '../ui.tsx';
import type { ContributionDraft } from '../types/entryPlanning.ts';
import type { Save } from '../types/ui.ts';
import { Amount, ContributionField } from './fields.tsx';

export function CloseDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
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
