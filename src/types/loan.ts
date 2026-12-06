import type { InterestMethod } from './ledger.ts';

/** The loan form: rates and payments as typed text. */
export type LoanDraft = { enabled: boolean; method: InterestMethod; debitDay: number; terms: { from: string; rate: string; payment: string }[] };

/** The calculated balance on a date, the amount paid since the previous balance and the payment of the last debit. */
export type LoanProposal = { cents: number; paid: number; debits: number; payment: number };

/** The expected balance after 1, 5 and 10 years and the payoff date, starting at the latest balance with the rate that applies then. */
export type LoanOutlook = { from: string; rate: number; at: { years: 1 | 5 | 10; cents: number }[]; paidOffOn?: string; horizonYears: number };

/** The errors of the fields of one term in the loan form. */
export type TermErrors = { from?: string; rate?: string; payment?: string };
