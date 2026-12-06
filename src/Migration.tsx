import { useEffect, useRef, useState } from 'react';
import { changes } from './backup/diff.ts';
import { blank } from './ledger/model.ts';
import type { Ledger } from './types/ledger.ts';
import { BusyButton, Dialog, errorText, ScrollList } from './ui.tsx';

/**
 * Offers to move the ledger that this browser holds from before the online storage, in three steps: the account it
 * would go to, before any financial detail, since a shared browser profile can hold someone else's ledger; then what
 * it contains; and once it is saved, whether to remove the local copy.
 */
export function MigrationDialog({ local, email: loggedIn, migrate, skip, close, deleteLocal }: {
  local: Ledger; email: string; migrate: () => Promise<void>; skip: () => void; close: () => void; deleteLocal: () => Promise<void>;
}) {
  // The account the user agreed to; a session that ends after an account switch clears the e-mail address.
  const [email] = useState(loggedIn);
  const [step, setStep] = useState<'choose' | 'review' | 'saved'>('choose');
  // A new step replaces the button that had the focus, so the focus moves to the text that opens the step.
  const intro = useRef<HTMLParagraphElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    intro.current?.focus();
  }, [step]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(work: () => Promise<void>, then?: () => void) {
    setBusy(true);
    setError('');
    try {
      await work();
      then?.();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  const failure = error && <p className="error" role="alert">{error}</p>;
  return <Dialog title="Oude administratie in deze browser" onClose={close} busy={busy}>
    <div className="form-stack">
      {step === 'choose' && <>
        <p ref={intro} tabIndex={-1}>In deze browser staat nog een administratie van vóór de online opslag. Je kunt haar overzetten naar het account
          waarmee je nu bent ingelogd: <b>{email}</b>.</p>
        <p className="field-note">Deel je deze browser met iemand anders? Controleer dan eerst of deze administratie van jou is.
          Zet haar alleen over als ze bij dit account hoort.</p>
        <div className="form-actions"><button className="button secondary" onClick={skip}>Niet overzetten</button>
          <button className="button primary" onClick={() => setStep('review')}>Gegevens bekijken</button></div>
      </>}
      {step === 'review' && <>
        <p ref={intro} tabIndex={-1}>De lokale administratie heeft {local.assets.length} posten en {local.measurements.length} metingen. Je online
          administratie is nog leeg.</p>
        <ScrollList label="Inhoud van de lokale administratie">{changes(blank(), local).map((row, index) => <li key={index}>{row}</li>)}</ScrollList>
        <p className="field-note">De gegevens blijven in deze browser staan. Na het overzetten kun je de lokale kopie verwijderen.</p>
        {failure}
        <div className="form-actions"><button className="button secondary" onClick={skip} disabled={busy}>Niet overzetten</button>
          <BusyButton className="button primary" onClick={() => run(migrate, () => setStep('saved'))} busy={busy}
            busyLabel="Overzetten…">Overzetten naar {email}</BusyButton></div>
      </>}
      {step === 'saved' && <>
        <p ref={intro} tabIndex={-1}>De administratie staat nu online bij <b>{email}</b>. In deze browser staat nog een lokale kopie.</p>
        <p className="field-note">Verwijder de lokale kopie als anderen deze browser ook gebruiken. Dit kun je niet ongedaan maken.
          De online administratie blijft bestaan.</p>
        {failure}
        <div className="form-actions"><button className="button secondary" onClick={close} disabled={busy}>Lokale kopie bewaren</button>
          <BusyButton className="button danger" onClick={() => run(deleteLocal)} busy={busy}
            busyLabel="Verwijderen…">Lokale kopie verwijderen</BusyButton></div>
      </>}
    </div>
  </Dialog>;
}
