import { useState } from 'react';
import { changes } from './backup.ts';
import { blank, type Ledger } from './ledger.ts';
import { BusyButton, Dialog, errorText } from './ui.tsx';

export function MigrationDialog({ local, migrate, skip, close }: {
  local: Ledger; migrate: () => Promise<void>; skip: () => void; close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    setBusy(true);
    setError('');
    try { await migrate(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  return <Dialog title="Lokale administratie overzetten" onClose={close} busy={busy}>
    <div className="form-stack">
      <p>In deze browser staat nog een administratie met {local.assets.length} posten en {local.measurements.length} metingen. Je online administratie is nog leeg. Zet de lokale gegevens over om ze op elk apparaat te kunnen gebruiken.</p>
      <ul className="restore-diff">{changes(blank(), local).map((row, index) => <li key={index}>{row}</li>)}</ul>
      <p className="field-note">De gegevens blijven ook in deze browser staan.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><button className="button secondary" onClick={skip} disabled={busy}>Niet overzetten</button>
        <BusyButton className="button primary" onClick={confirm} busy={busy} busyLabel="Overzetten…">Overzetten</BusyButton></div>
    </div>
  </Dialog>;
}
