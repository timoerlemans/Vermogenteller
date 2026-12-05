import { dateLabel, failure, inputCents, isDate, parseCents, validCents, type Asset, type Measurement } from './ledger.ts';

export type InterestMethod = 'nominal' | 'effective';
/** One period of a loan: from this date on, the annual rate in thousandths of a percent and the monthly payment in cents. */
export type LoanTerm = { from: string; rate: number; payment: number };
/** debitDay 0 means the last working day (Monday to Friday) of the month; 1 to 31 is a fixed day, capped at the month's end. */
export type Loan = { method: InterestMethod; debitDay: number; terms: LoanTerm[] };
/** The loan form: rates and payments as typed text. */
export type LoanDraft = { enabled: boolean; method: InterestMethod; debitDay: number; terms: { from: string; rate: string; payment: string }[] };
/** The calculated balance on a date, the amount paid since the previous balance and the payment of the last debit. */
export type LoanProposal = { cents: number; paid: number; debits: number; payment: number };
/** The expected balance after 1, 5 and 10 years and the payoff date, starting at the latest balance with the rate that applies then. */
export type LoanOutlook = { from: string; rate: number; at: { years: 1 | 5 | 10; cents: number }[]; paidOffOn?: string; horizonYears: number };

const maxRate = 30_000;
const horizonYears = 50;
const rateError = 'Vul de rente in als percentage tot 30, bijvoorbeeld 3,875.';

/** A clean copy of a stored loan, or null when it is invalid. Terms must be in ascending order. */
export function readLoan(value: unknown): Loan | null {
  if (typeof value !== 'object' || value === null) { return null; }
  const loan = value as Record<string, unknown>;
  if ((loan.method !== 'nominal' && loan.method !== 'effective') || !Number.isInteger(loan.debitDay) ||
      (loan.debitDay as number) < 0 || (loan.debitDay as number) > 31 || !Array.isArray(loan.terms) || !loan.terms.length) { return null; }
  const terms: LoanTerm[] = [];
  for (const term of loan.terms as unknown[]) {
    if (typeof term !== 'object' || term === null) { return null; }
    const { from, rate, payment } = term as Record<string, unknown>;
    if (!isDate(from) || from <= (terms.at(-1)?.from ?? '') || !Number.isInteger(rate) || (rate as number) < 0 || (rate as number) > maxRate ||
        !validCents(payment) || payment < 0) { return null; }
    terms.push({ from, rate: rate as number, payment });
  }
  return { method: loan.method, debitDay: loan.debitDay as number, terms };
}

export function rateLabel(rate: number) {
  return rateText(rate) + '%';
}

/** The form for a debt, starting a new loan at the latest balance on or before today. */
export function loanDraft(asset: Asset, points: readonly Measurement[], today: string): LoanDraft {
  const loan = asset.loan;
  if (!loan) {
    const start = points.filter(row => row.date <= today).at(-1)?.date ?? today.slice(0, 8) + '01';
    return { enabled: false, method: 'nominal', debitDay: 0, terms: [{ from: start, rate: '', payment: '' }] };
  }
  return {
    enabled: true, method: loan.method, debitDay: loan.debitDay,
    terms: loan.terms.map(term => ({ from: term.from, rate: rateText(term.rate), payment: inputCents(term.payment) })),
  };
}

/** The loan in a filled-in form, or undefined when it is switched off. Throws on an unreadable rate or payment. */
/** The errors of the fields of one term in the loan form. */
export type TermErrors = { from?: string; rate?: string; payment?: string };

const termFields = { from: 'de ingangsdatum', rate: 'de rente', payment: 'het maandbedrag' } as const;

/** The error of each field of each term in the loan form; a second term on the same date gets the error at its date. */
export function draftErrors(draft: LoanDraft): TermErrors[] {
  return draft.terms.map((term, index) => {
    if (!draft.enabled) { return {}; }
    const payment = failure(() => parseCents(term.payment));
    return {
      from: !isDate(term.from) ? 'Kies de datum waarop deze periode begint.'
        : draft.terms.some((other, position) => position < index && other.from === term.from) ? 'Een andere periode begint al op deze datum.'
          : undefined,
      rate: failure(() => parseRate(term.rate)),
      payment: payment ?? (parseCents(term.payment) < 0 ? 'Vul een maandbedrag van € 0 of meer in.' : undefined),
    };
  });
}

/** The loan from the form; throws the first error in screen order, naming the field and the term. */
export function readDraft(draft: LoanDraft): Loan | undefined {
  if (!draft.enabled) { return undefined; }
  draftErrors(draft).forEach((errors, index) => {
    for (const field of ['from', 'rate', 'payment'] as const) {
      const error = errors[field];
      if (error) {
        const from = draft.terms[index].from;
        const term = isDate(from) ? 'de periode vanaf ' + dateLabel(from) : 'periode ' + (index + 1);
        throw new Error('Controleer ' + termFields[field] + ' van ' + term + '. ' + error);
      }
    }
  });
  return {
    method: draft.method, debitDay: draft.debitDay,
    terms: draft.terms.map(term => ({ from: term.from, rate: parseRate(term.rate), payment: parseCents(term.payment) })),
  };
}

/** Whether the monthly payment of the asset's loan is debited on the date itself. */
export function isDebitDay(asset: Asset, date: string) {
  return !!asset.loan && isDate(date) && debitIn(asset.loan, Number(date.slice(0, 4)), Number(date.slice(5, 7))) === date;
}

/**
 * The calculated balance of an open debt on a date, from the previous balance in its history (ascending), when there is at
 * least one debit since then, every debit has a term and nothing is entered on or after the date yet.
 */
export function loanProposal(asset: Asset, points: readonly Measurement[], date: string): LoanProposal | undefined {
  const loan = asset.loan;
  const previous = points.findLast(row => row.date < date);
  if (!loan || asset.closedOn || !isDate(date) || !previous || previous.cents <= 0 || points.some(row => row.date >= date)) { return; }
  const result = amortize(loan, previous, date);
  if (!result.debits || !result.complete) { return; }
  return { cents: result.cents, paid: result.paid, debits: result.debits, payment: termOn(loan, result.last)!.payment };
}

/** The projection of an open debt from its latest balance (history ascending), continuing the last term. */
export function loanOutlook(asset: Asset, points: readonly Measurement[]): LoanOutlook | null {
  const loan = asset.loan;
  const start = points.at(-1);
  if (!loan || asset.closedOn || !start || start.cents === 0) { return null; }
  const first = debitDates(loan, start.date, addYears(start.date, 1))[0];
  const term = first && termOn(loan, first);
  if (!term) { return null; }
  const at = ([1, 5, 10] as const).map(years => ({ years, cents: amortize(loan, start, addYears(start.date, years)).cents }));
  const paidOffOn = amortize(loan, start, addYears(start.date, horizonYears)).paidOffOn;
  return { from: start.date, rate: term.rate, at, ...(paidOffOn ? { paidOffOn } : {}), horizonYears };
}

/** Reads a percentage such as 3,875 or 3.875 into thousandths of a percent, without floating point rounding. */
function parseRate(raw: string) {
  const match = /^(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(raw.trim());
  if (!match) { throw new Error(rateError); }
  const rate = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  if (rate > maxRate) { throw new Error(rateError); }
  return rate;
}

function rateText(rate: number) {
  const whole = Math.floor(rate / 1000);
  const fraction = String(rate % 1000).padStart(3, '0').replace(/0+$/, '');
  return whole + (fraction ? ',' + fraction : '');
}

function termOn(loan: Loan, date: string) {
  return loan.terms.findLast(term => term.from <= date);
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function debitIn(loan: Loan, year: number, month: number) {
  let day = Math.min(loan.debitDay || 31, daysInMonth(year, month));
  if (loan.debitDay === 0) {
    while ([0, 6].includes(new Date(Date.UTC(year, month - 1, day)).getUTCDay())) { day--; }
  }
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

/** The debit dates d with after < d <= through, in ascending order. */
function debitDates(loan: Loan, after: string, through: string) {
  const dates: string[] = [];
  let year = Number(after.slice(0, 4));
  let month = Number(after.slice(5, 7));
  while (true) {
    const date = debitIn(loan, year, month);
    if (date > through) { return dates; }
    if (date > after) { dates.push(date); }
    month++;
    if (month > 12) { month = 1; year++; }
  }
}

function monthlyRate(loan: Loan, rate: number) {
  const annual = rate / 100_000;
  return loan.method === 'nominal' ? annual / 12 : (1 + annual) ** (1 / 12) - 1;
}

/** Applies every debit after start through the given date: a whole month of interest, then the monthly payment. */
function amortize(loan: Loan, start: { date: string; cents: number }, through: string) {
  let cents = start.cents;
  let paid = 0;
  let debits = 0;
  let last = start.date;
  for (const date of debitDates(loan, start.date, through)) {
    const term = termOn(loan, date);
    if (!term) { return { cents, paid, debits, last, complete: false }; }
    const interest = Math.round(cents * monthlyRate(loan, term.rate));
    debits++;
    last = date;
    if (term.payment >= cents + interest) {
      return { cents: 0, paid: paid + cents + interest, debits, last, paidOffOn: date, complete: true };
    }
    cents += interest - term.payment;
    paid += term.payment;
  }
  return { cents, paid, debits, last, complete: true };
}

function addYears(date: string, years: number) {
  const year = Number(date.slice(0, 4)) + years;
  const month = Number(date.slice(5, 7));
  const day = Math.min(Number(date.slice(8, 10)), daysInMonth(year, month));
  return year + date.slice(4, 8) + String(day).padStart(2, '0');
}
