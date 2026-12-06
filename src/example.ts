import { blank } from './ledger/model.ts';
import { unwrap } from './domain/result.ts';
import { addAsset, applyRound, setLoan } from './ledger/operations.ts';
import type { Kind } from './types/ledger.ts';

const accounts: { id: string; name: string; kind: Kind; balances: number[] }[] = [
  { id: 'savings', name: 'Spaarrekening', kind: 'savings', balances: [23500, 25900, 25300, 27500, 26700, 28800, 30400, 31800] },
  { id: 'investment', name: 'Beleggingsrekening', kind: 'investment', balances: [59900, 62600, 61900, 66300, 68200, 71000, 73450, 77200] },
  { id: 'property', name: 'Woning', kind: 'property', balances: [350000, 350000, 350000, 350000, 352000, 352000, 352000, 352000] },
  { id: 'debt', name: 'Hypotheek', kind: 'mortgage', balances: [282750, 282300, 281850, 281400, 280950, 280500, 280050, 279600] },
];

// Savings earn € 50 interest per month; for the mortgage the contribution is the monthly payment, repayment plus interest.
function contribution({ kind, balances }: typeof accounts[number], index: number) {
  if (kind === 'investment') { return 100_000; }
  if (kind === 'savings') { return (balances[index] - balances[index - 1] - 50) * 100; }
  if (kind === 'mortgage') { return mortgage.terms[0].payment; }
}

const mortgage = { method: 'nominal' as const, debitDay: 0, terms: [{ from: '2026-01-01', rate: 3500, payment: 127_000 }] };

const dates = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31', '2026-08-31'];
export const exampleDate = dates[dates.length - 1];
// The example is fixed and valid, so unwrap only throws after a bug.
export const example = unwrap(setLoan(dates.slice(1).reduce((data, date, index) =>
  unwrap(applyRound(data, date, accounts.map(account => ({
    assetId: account.id, cents: account.balances[index + 1] * 100,
    contribution: contribution(account, index + 1),
  })))),
accounts.reduce((data, { id, name, kind, balances }) =>
  unwrap(addAsset(data, { id, name, kind }, dates[0], balances[0] * 100)), blank())), 'debt', mortgage));

example.preferences.goals = [{
  id: 'financial-freedom',
  name: 'Financiële vrijheid',
  cents: 25_000_000,
  assetIds: accounts.map(row => row.id),
}, {
  id: 'buffer',
  name: 'Financiële buffer',
  cents: 4_000_000,
  assetIds: ['savings'],
}];
