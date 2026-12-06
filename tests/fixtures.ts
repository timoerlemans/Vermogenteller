import { unwrap } from '../src/domain/result.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset, applyRound, closeAsset, editAsset, setLoan, setNote } from '../src/ledger/operations.ts';
import { check } from '../src/ledger/validate.ts';
import type { Ledger } from '../src/types/ledger.ts';

export function sample(): Ledger {
  let data = unwrap(addAsset(blank(), { id: 'save', name: 'Spaarrekening', kind: 'savings', availability: 'locked' }, '2026-01-31', 500_000));
  data = unwrap(addAsset(data, { id: 'loan', name: '=Studieschuld', kind: 'debt' }, '2026-01-31', 1_000_000));
  data = unwrap(addAsset(data, { id: 'fund', name: 'Fonds; "groei"', kind: 'investment' }, '2026-01-31', 200_000));
  data = unwrap(editAsset(data, 'fund', { name: 'Fonds; "groei"', color: '#336699' }));
  data = unwrap(setLoan(data, 'loan', { method: 'effective', debitDay: 0, terms: [
    { from: '2026-01-01', rate: 1_500, payment: 5_000 }, { from: '2027-01-01', rate: 2_750, payment: 7_500 },
  ] }));
  data = unwrap(applyRound(data, '2026-02-28', [
    { assetId: 'save', cents: 560_000, contribution: 50_000 },
    { assetId: 'loan', cents: 990_000, contribution: 12_000 },
    { assetId: 'fund', cents: 210_050, contribution: -1_250 },
  ]));
  data = unwrap(closeAsset(data, 'fund', '2026-03-31', { assetId: 'save', cents: 770_050 }, null));
  data = unwrap(setNote(data, '2026-02-28', 'Bonus gespaard'));
  data.preferences.goals = [{ id: 'buffer', name: 'Buffer', cents: 1_000_000, assetIds: ['save', 'fund'] }];
  return data;
}

export function sorted(data: Ledger) {
  const key = (row: { assetId: string; date?: string; from?: string }) => row.assetId + (row.date ?? row.from);
  return { ...data, measurements: [...data.measurements].sort((a, b) => key(a).localeCompare(key(b))),
    contributions: [...data.contributions].sort((a, b) => key(a).localeCompare(key(b))) };
}

/** The rule an invalid ledger breaks, or undefined when it is valid. */
export function brokenRule(value: unknown) {
  const result = check(value);
  return result.ok ? undefined : result.error.rule;
}
