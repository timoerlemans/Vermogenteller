import { useId, useState, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import { proposeBalanceText, saveBalances } from '../balances.ts';
import { today } from '../clock.ts';
import { yearEndLines, yearRangeErrors } from '../entryPlanning.ts';
import { dateLabel, euros, signed } from '../format.ts';
import { isDebt } from '../ledger/model.ts';
import type { Asset, Ledger } from '../types/ledger.ts';
import { BusyButton, Dialog, errorText, InputField, TableScroll, useReportUnsaved } from '../ui.tsx';
import type { Save } from '../types/ui.ts';

const statusLabels = { new: 'Nieuw', overwrite: 'Overschrijven', skip: 'Overslaan', invalid: 'Ongeldig' } as const;

export function BalancesDialog({ asset, data, save, onClose }: { asset: Asset; data: Ledger; save: Save; onClose: () => void }) {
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
