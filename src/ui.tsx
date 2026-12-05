import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Building2, CircleDollarSign, House, Landmark, PiggyBank, TrendingUp, Wallet, X } from 'lucide-react';
import { errorAttributes, shownAmountError } from './amountField.ts';
import { type Asset, type Kind } from './ledger.ts';

export const colors: Record<Kind, string> = {
  savings: '#8c77d2',
  investment: '#5c4695',
  property: '#e6a385',
  mortgage: '#9d674e',
  other: '#86a9ac',
  debt: '#756d83',
};

export function assetColor(asset: Pick<Asset, 'kind' | 'color'>) {
  return asset.color ?? colors[asset.kind];
}

const icons = { savings: PiggyBank, investment: TrendingUp, property: Building2, mortgage: House, other: Wallet, debt: Landmark };

export function AssetIcon({ kind }: { kind: Kind }) {
  const Icon = icons[kind];
  return <span className={'asset-icon ' + kind}><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>;
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="empty panel">
    <span className="empty-icon"><CircleDollarSign size={30} strokeWidth={1.5} /></span>
    <h2>{title}</h2><p>{children}</p>{action}
  </div>;
}

export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className={wide ? 'wide' : undefined} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-header"><h2 id={titleId}>{title}</h2>
      <button className="icon-button" type="button" aria-label="Sluiten" onClick={onClose}><X size={22} /></button>
    </div>
    {children}
  </dialog>;
}

/** An amount in euros that shows below itself why it cannot be read, once the user leaves the field or presses Enter. */
export function Amount({ label, value, onChange, required = false, calculated = false, error }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; calculated?: boolean;
  /** An error from elsewhere, such as a rule for this amount; by default the field only checks that it is an amount. */
  error?: string;
}) {
  const errorId = useId();
  const [typed, setTyped] = useState<string>();
  const shown = shownAmountError(value, typed, error);
  return <label className="field"><span>{label}</span><div className={'amount-input' + (calculated ? ' calculated' : '') + (shown ? ' invalid' : '')}><span aria-hidden="true">€</span>
    <input inputMode="decimal" value={value} onChange={event => { setTyped(event.target.value); onChange(event.target.value); }}
      onBlur={() => setTyped(undefined)} onKeyDown={event => { if (event.key === 'Enter') { setTyped(undefined); } }}
      placeholder="0,00" required={required} {...errorAttributes(shown, errorId)} />
  </div>{shown && <span className="field-error" id={errorId}>{shown}</span>}</label>;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Er is iets misgegaan.';
}

/** Receives from the current screen whether it holds unsaved changes; the app provides it. */
export const UnsavedReport = createContext<(unsaved: boolean) => void>(() => {});

/**
 * Tells the app whether a form holds unsaved changes, and that it no longer does once the form goes away.
 * Returns a function that marks the form as saved right away, for a form that navigates away after saving.
 */
export function useReportUnsaved(unsaved: boolean) {
  const report = useContext(UnsavedReport);
  useEffect(() => { report(unsaved); }, [unsaved, report]);
  useEffect(() => () => report(false), [report]);
  return useCallback(() => report(false), [report]);
}

/** A short-lived status message that disappears by itself. */
export function useToast(duration = 3500) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) {
      return;
    }
    const timer = window.setTimeout(() => setMessage(''), duration);
    return () => window.clearTimeout(timer);
  }, [message, duration]);
  return [message, setMessage] as const;
}
