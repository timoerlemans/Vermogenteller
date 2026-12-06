// All Dutch formatting of amounts, dates and numbers for display, so one place holds the Intl formatters.
const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const compact = new Intl.NumberFormat('nl-NL', { notation: 'compact', maximumFractionDigits: 1 });
const longDate = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeZone: 'UTC' });
const longMonth = new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('nl-NL', { month: 'short', timeZone: 'UTC' });

export function euros(cents: number) { return money.format(cents / 100); }
/** A round amount without cents, such as a goal or a milestone: € 250.000; an amount with cents keeps them. */
export function wholeEuros(cents: number) { return euros(cents).replace(/,00$/, ''); }
export function signed(cents: number) { return cents > 0 ? '+' + euros(cents) : euros(cents); }
/** A short amount for a chart axis, such as € 1,2 mln. */
export function compactEuros(cents: number) { return '€ ' + compact.format(cents / 100); }
/** An amount as the amount fields show and read it: 1250,50. */
export function inputCents(cents: number) { return (cents / 100).toFixed(2).replace('.', ','); }
/** A number with a decimal comma, such as a percentage: 12,5. */
export function decimal(value: number) { return value.toLocaleString('nl-NL'); }
/** A file size in megabytes with at most one decimal: 2,5 MB. */
export function megabytes(bytes: number) { return (bytes / 1_000_000).toLocaleString('nl-NL', { maximumFractionDigits: 1 }) + ' MB'; }

/** A full date (YYYY-MM-DD) written out: 6 december 2026. */
export function dateLabel(date: string) { return longDate.format(new Date(date)); }
/** The month and year of a date or a month (YYYY-MM): december 2026. */
export function monthYear(date: string) { return longMonth.format(new Date(date.slice(0, 7) + '-01')); }
/** The short name of the month of a date, without a full stop: dec. */
export function monthShort(date: string) { return shortMonth.format(new Date(date.slice(0, 7) + '-01T00:00:00Z')).replace('.', ''); }
