import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type FocusEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Building2, CalendarDays, CircleDollarSign, House, Landmark, LoaderCircle, PiggyBank, TrendingUp, Wallet, X } from 'lucide-react';
import { closeOnBack } from './dialogHistory.ts';
import { dateLabel } from './format.ts';
import { errorMessage } from './messages.ts';
import type { Asset, Kind } from './types/ledger.ts';
import type { Toast } from './types/ui.ts';

/** The default colour of each kind, as a hex value for the colour picker; on screen kindColor follows the theme. */
export const colors: Record<Kind, string> = {
  savings: '#8c77d2',
  investment: '#5c4695',
  property: '#e6a385',
  mortgage: '#9d674e',
  other: '#86a9ac',
  debt: '#756d83',
};

/** The colour of a kind on screen: a CSS variable of styles.css, lighter in the dark theme. */
export const kindColor = (kind: Kind) => `var(--kind-${kind})`;

export function assetColor(asset: Pick<Asset, 'kind' | 'color'>) {
  return asset.color ?? kindColor(asset.kind);
}

const icons = { savings: PiggyBank, investment: TrendingUp, property: Building2, mortgage: House, other: Wallet, debt: Landmark };

export function AssetIcon({ kind }: { kind: Kind }) {
  const Icon = icons[kind];
  return <span className={'asset-icon ' + kind}><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>;
}

/**
 * The reference date picker in a page heading. It only passes on a complete, valid date, so clearing the field or
 * typing halfway keeps the last date; an invalid date gets an error under the field once the user leaves it.
 * The visible text is hidden on small screens, so ariaLabel names the field; it should start with that text.
 * The CSS for small screens relies on the order icon, text, input.
 */
export function DateControl({ ariaLabel, value, max, onChange }: { ariaLabel: string; value: string; max: string; onChange(date: string): void }) {
  const [invalid, setInvalid] = useState(false);
  // A date set from elsewhere replaces whatever invalid input the field held.
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    setInvalid(false);
  }
  const check = useFieldError(invalid ? 'Kies een geldige peildatum tot en met ' + dateLabel(max) + '.' : undefined);
  return <div className="date-field"><label className="date-control"><CalendarDays size={17} aria-hidden="true" /><span>Peildatum</span>
    <input type="date" aria-label={ariaLabel} value={value} max={max} {...check.describe}
      onChange={event => {
        const valid = !!event.target.value && event.target.validity.valid;
        setInvalid(!valid);
        check.onType();
        if (valid) {
          onChange(event.target.value);
        }
      }} onBlur={check.onLeave} />
  </label>{check.message}</div>;
}

/**
 * Scrolls a wide table sideways on a narrow screen. It is a tab stop while the table overflows, so the table can be
 * scrolled with the arrow keys; without overflow it adds no tab stop. It stays a named region either way, so its
 * landmark does not come and go while the window is resized.
 */
export function TableScroll({ label, labelledBy, children }: { label?: string; labelledBy?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  // A layout effect, so a table that overflows is a tab stop from its first paint.
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => setOverflows(element.scrollWidth > element.clientWidth);
    const resized = new ResizeObserver(measure);
    // Observes the current table, and the new one when the content is replaced.
    const observeContent = () => {
      resized.disconnect();
      resized.observe(element);
      for (const child of element.children) {
        resized.observe(child);
      }
      measure();
    };
    observeContent();
    const replaced = new MutationObserver(observeContent);
    replaced.observe(element, { childList: true });
    return () => {
      resized.disconnect();
      replaced.disconnect();
    };
  }, []);
  return <div ref={ref} className="table-scroll" role="region" aria-label={label} aria-labelledby={labelledBy}
    tabIndex={overflows ? 0 : undefined}>{children}</div>;
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="empty panel">
    <span className="empty-icon"><CircleDollarSign size={30} strokeWidth={1.5} /></span>
    <h2>{title}</h2><p>{children}</p>{action}
  </div>;
}

/**
 * A list that scrolls once it is long, such as the changes of a restore. It is a named region in the tab order, so a
 * keyboard can reach and scroll it too.
 */
export function ScrollList({ label, children }: { label: string; children: ReactNode }) {
  return <div className="scroll-list" role="region" aria-label={label} tabIndex={0}><ul>{children}</ul></div>;
}

/**
 * A modal dialog. While `busy` is true it cannot be closed, so the outcome of a save
 * still reaches the form that started it. On unmount, focus returns to the element that opened it.
 * The back button closes it as well, see closeOnBack.
 */
export function Dialog({ title, onClose, children, wide = false, busy = false }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Read during the first render, before an autoFocus field inside the dialog can take the focus.
  const opener = useRef<Element | null | undefined>(undefined);
  if (opener.current === undefined) {
    opener.current = document.activeElement;
  }
  useEffect(() => {
    dialog.current?.showModal();
    const element = opener.current;
    return () => {
      if (element instanceof HTMLElement && element.isConnected) {
        element.focus();
      }
    };
  }, []);
  // The latest props for the back button, which is set up once while the dialog is open.
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };
  useEffect(() => closeOnBack(() => {
    if (latest.current.busy) {
      return false;
    }
    latest.current.onClose();
    return true;
  }), []);
  // A button that turns disabled while saving drops the focus to the body; keep it inside the dialog.
  useEffect(() => {
    const current = dialog.current;
    const active = document.activeElement;
    if (busy && current && (!current.contains(active) || active?.matches(':disabled'))) {
      current.focus();
    }
  }, [busy]);
  function close() {
    if (!busy) {
      onClose();
    }
  }
  return <dialog ref={dialog} className={wide ? 'wide' : undefined} aria-labelledby={titleId} aria-busy={busy || undefined}
    tabIndex={-1} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="dialog-header"><h2 id={titleId}>{title}</h2>
      <button className="icon-button" type="button" aria-label="Sluiten" onClick={close} disabled={busy}><X size={22} /></button>
    </div>
    {children}
  </dialog>;
}

/**
 * A button whose action can take a while: while busy it is disabled, marked aria-busy and shows a spinner with busyLabel.
 * Disabled for another reason, it keeps its own label and no wait cursor.
 */
export function BusyButton({ busy, busyLabel, disabled = false, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy: boolean; busyLabel: string;
}) {
  return <button {...props} disabled={busy || disabled} aria-busy={busy || undefined}>
    {busy ? <><LoaderCircle size={17} className="spinner" aria-hidden="true" /> {busyLabel}</> : children}
  </button>;
}

export function errorText(error: unknown) {
  return errorMessage(error);
}

/** Receives from a form whether it holds unsaved changes; the app provides it. owner tells the forms apart. */
export const UnsavedReport = createContext<(owner: object, unsaved: boolean) => void>(() => {});

/**
 * Tells the app whether a form holds unsaved changes, and that it no longer does once the form goes away.
 * Returns a function that marks the form as saved right away, for a form that navigates away after saving.
 */
export function useReportUnsaved(unsaved: boolean) {
  const report = useContext(UnsavedReport);
  const [owner] = useState(() => ({}));
  useEffect(() => { report(owner, unsaved); }, [owner, unsaved, report]);
  useEffect(() => () => report(owner, false), [owner, report]);
  return useCallback(() => report(owner, false), [owner, report]);
}

/** How many times the form around a field was submitted with errors; each new submit shows every field's error. */
const FailedSubmits = createContext(0);

/** Gives the fields inside the number of failed submits of their form; failedSubmits comes from useFormErrors. */
export function FormErrors({ failedSubmits, children }: { failedSubmits: number; children: ReactNode }) {
  return <FailedSubmits.Provider value={failedSubmits}>{children}</FailedSubmits.Provider>;
}

/**
 * The errors of a form: wrap the fields in FormErrors with failedSubmits, and call reveal when a submit finds an error.
 * Without FormErrors the fields only show their errors once they are left.
 * reveal shows the error of every field, including fields the user did not touch yet, and moves the focus to the
 * first invalid field.
 */
export function useFormErrors() {
  const [failedSubmits, setFailedSubmits] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  // Runs after the render that shows the messages, also when reveal is called after an await.
  useEffect(() => {
    if (!failedSubmits) {
      return;
    }
    const invalid = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    // A group such as a fieldset cannot take the focus itself; its first field can.
    (invalid?.matches('fieldset') ? invalid.querySelector<HTMLElement>('input, select, textarea') : invalid)?.focus();
  }, [failedSubmits]);
  const reveal = useCallback(() => setFailedSubmits(count => count + 1), []);
  return { form, reveal, failedSubmits };
}

/**
 * The error of one field: shown once the user has left the field or the form was submitted, and hidden again while
 * the user types in it until the next blur or submit. A field that only just appeared, such as an empty amount, stays
 * quiet until then. Spread describe on the input, call onType on a change and onLeave on blur, and render message.
 * The message is hidden from the field's name, because it often sits inside the label, and read as its description.
 */
export function useFieldError(error: string | undefined) {
  const id = useId();
  const submits = useContext(FailedSubmits);
  const [left, setLeft] = useState(false);
  // The failed submit count while the user typed; a later failed submit shows the error again.
  const [typingAt, setTypingAt] = useState<number | null>(null);
  const shown = error && typingAt !== submits && (left || submits > 0) ? error : undefined;
  return {
    shown,
    describe: { 'aria-invalid': shown ? true : undefined, 'aria-describedby': shown ? id : undefined },
    onType: () => setTypingAt(submits),
    onLeave: (event?: FocusEvent) => {
      const leave = () => {
        setLeft(true);
        setTypingAt(null);
      };
      // A message that appears under the field moves what is below it, so a press on a button that moves the focus
      // would be released beside the button and not click it. Show the message once that press is over.
      const pressed = event?.relatedTarget;
      if (pressed instanceof HTMLElement && pressed.matches(':active')) {
        const release = () => {
          window.removeEventListener('pointerup', release, true);
          window.removeEventListener('pointercancel', release, true);
          // The click follows the release in the same task.
          setTimeout(leave);
        };
        window.addEventListener('pointerup', release, true);
        window.addEventListener('pointercancel', release, true);
        return;
      }
      leave();
    },
    message: shown ? <span className="field-error" id={id} aria-hidden="true">{shown}</span> : null,
  };
}

/** A labelled input with its own error, shown and announced as useFieldError describes. */
export function InputField({ label, error, onValue, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'onBlur'> & {
  label: string; error?: string; onValue(value: string): void;
}) {
  const check = useFieldError(error);
  return <label className="field">{label}<input {...props} {...check.describe}
    aria-describedby={describedBy(props['aria-describedby'], check.describe['aria-describedby'])}
    onChange={event => { check.onType(); onValue(event.target.value); }} onBlur={check.onLeave} />{check.message}</label>;
}

/** Joins the ids of an element's own description and of its error. */
function describedBy(...ids: (string | undefined)[]) {
  return ids.filter(Boolean).join(' ') || undefined;
}

/**
 * A fieldset with one error for the whole group, such as "choose at least one". The error shows once the focus leaves
 * the group or the form is submitted; a change inside the group hides it until then.
 */
export function FieldGroup({ legend, error, children }: { legend: ReactNode; error?: string; children: ReactNode }) {
  const check = useFieldError(error);
  return <fieldset {...check.describe} onChange={check.onType}
    onBlur={event => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) { check.onLeave(event); }
    }}>
    <legend>{legend}</legend>{children}{check.message}
  </fieldset>;
}

/** A checkbox with its own error under the label, shown and announced as useFieldError describes. */
export function CheckboxField({ label, error, onValue, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'onBlur' | 'type'> & {
  label: ReactNode; error?: string; checked: boolean; onValue(checked: boolean): void;
}) {
  const check = useFieldError(error);
  return <div className="checkbox-field"><label className="checkbox"><input {...props} type="checkbox" {...check.describe}
    onChange={event => { check.onType(); onValue(event.target.checked); }} onBlur={check.onLeave} /> {label}</label>{check.message}</div>;
}

/**
 * A short-lived status message that disappears by itself. Every call shows a new message with its own id,
 * so the same text twice is announced again and stays for the full duration. Ids may start over once a toast is
 * gone, which is fine because the key only has to differ from the toast on screen. Two calls in one render show the last.
 */
export function useToast(duration = 3500) {
  const [toast, setToast] = useState<Toast | null>(null);
  const show = useCallback((text: string) => {
    setToast(current => ({ text, id: (current?.id ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(timer);
  }, [toast, duration]);
  return [toast, show] as const;
}

/**
 * The live region for toasts. It is always in the page, because screen readers often skip a live region that appears
 * together with its text; a new key per message makes a repeated text a new announcement.
 */
export function ToastRegion({ toast, children }: { toast: Toast | null; children?: ReactNode }) {
  return <div className="toast-region" role="status">
    {children}
    {toast && <div className="toast" key={toast.id}>{toast.text}</div>}
  </div>;
}
