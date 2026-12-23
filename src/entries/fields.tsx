import { dateLabel, euros } from '../format.ts';
import { availabilityLabels, kinds } from '../labels.ts';
import { defaultAvailability, isDebt } from '../ledger/model.ts';
import type { Availability, Kind } from '../types/ledger.ts';
import { useFieldError } from '../ui.tsx';
import type { ContributionDraft, ContributionField as ContributionFieldPlan } from '../types/entryPlanning.ts';

/** An amount in euros with its own error; the euro sign makes it differ from InputField. */
export function Amount({ label, value, onChange, required = false, calculated = false, error }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; calculated?: boolean; error?: string;
}) {
  const check = useFieldError(error);
  return <label className="field"><span>{label}</span><div className={'amount-input' + (calculated ? ' calculated' : '') + (check.shown ? ' invalid' : '')}><span aria-hidden="true">€</span>
    <input inputMode="decimal" value={value} onChange={event => { check.onType(); onChange(event.target.value); }}
      onBlur={check.onLeave} placeholder="0,00" required={required} autoComplete="off" {...check.describe} />
  </div>{check.message}</label>;
}

export function CategoryField({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  return <label className="field">Categorie<select value={kind} onChange={event => onChange(event.target.value as Kind)}>
    {Object.entries(kinds).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
  </select></label>;
}

export function AvailabilityField({ kind, value, onChange }: { kind: Kind; value?: Availability; onChange: (value: Availability) => void }) {
  if (isDebt(kind)) { return null; }
  return <label className="field">Beschikbaarheid<select value={value ?? defaultAvailability(kind)} onChange={event => onChange(event.target.value as Availability)}>
    {Object.entries(availabilityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>;
}


export function ContributionField({ field, error, debt = false, onChange }: {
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
      <option value="unknown">Weet ik niet</option><option value="zero">{field.automatic ? 'Bereken rendement automatisch' : '€ 0'}</option>
      {field.automatic && <option value="difference">Alles is inleg of opname (€ 0 rendement)</option>}
      <option value="amount">Bedrag invoeren</option>
    </select>{choice.message}</label>
    {typed && <Amount label={'Bedrag ' + label.toLowerCase()} value={draft.amount} onChange={amount => onChange({ ...draft, amount })} required
      calculated={field.calculated} error={error ?? split?.error} />}
    <p className="field-note">{draft.mode === 'difference'
      ? 'Het hele verschil met de ' + (split ? 'stand van ' + dateLabel(split.from) : 'vorige stand') + ' telt als '
        + (field.difference ? (field.difference < 0 ? 'opname' : 'inleg') + ': ' + euros(Math.abs(field.difference)) + '.' : 'inleg of opname.')
      : debt ? 'Wat je in deze periode hebt betaald. Daalt de schuld minder, dan is het verschil rente.'
      : 'Ingelegd min opgenomen. Een negatief bedrag betekent dat je meer hebt opgenomen.'}
      {field.suggested && ' Voorgesteld op basis van de vorige periode.'}
      {field.calculated && ' Berekend uit het maandbedrag.'}</p>
    {split?.remaining !== undefined && <p className="field-note">Resterende inleg t/m {dateLabel(split.to)} is {euros(split.remaining)}.</p>}
    {split && draft.mode === 'unknown' && <p className="field-note">Het rendement over de oorspronkelijke periode blijft beschikbaar.</p>}
  </div>;
}
