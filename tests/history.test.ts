import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from '../src/domain/result.ts';
import { blank, isDebt } from '../src/ledger/model.ts';
import { addAsset, applyRound, closeAsset } from '../src/ledger/operations.ts';
import { history, latestOn, snapshot } from '../src/ledger/queries.ts';
import { netChange, returns } from '../src/ledger/returns.ts';
import { validate } from '../src/ledger/validate.ts';
import type { Ledger } from '../src/types/ledger.ts';

function ledger(): Ledger {
  const weeks = ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22', '2026-01-29', '2026-02-05', '2026-02-12'];
  return validate({
    assets: [
      { id: 'fund', name: 'Fonds', kind: 'investment' },
      { id: 'loan', name: 'Lening', kind: 'debt' },
      { id: 'old', name: 'Oud', kind: 'savings', closedOn: '2026-01-22' },
    ],
    // Deliberately out of order, so the history has to sort.
    measurements: [
      ...weeks.toReversed().map((date, index) => ({ assetId: 'fund', date, cents: 100_000 + index * 3_000 })),
      ...weeks.map((date, index) => ({ assetId: 'loan', date, cents: 50_000 - index * 1_000 })),
      { assetId: 'old', date: '2026-01-15', cents: 7_000 },
      { assetId: 'old', date: '2026-01-01', cents: 5_000 },
      { assetId: 'old', date: '2026-01-22', cents: 0 },
    ],
    contributions: [
      // One period over several points, one over a single interval, then a gap, then a period across the end.
      { assetId: 'fund', from: '2026-01-01', to: '2026-01-22', cents: 4_000 },
      { assetId: 'fund', from: '2026-01-22', to: '2026-01-29', cents: 1_000 },
      { assetId: 'fund', from: '2026-02-05', to: '2026-02-12', cents: 500 },
      { assetId: 'loan', from: '2026-01-08', to: '2026-02-05', cents: 2_500 },
    ],
    notes: [],
    preferences: { rhythm: 'week', chart: 'line', goals: [] },
  });
}

/** The former implementation of returns, which searches all periods for every point, as a reference. */
function naiveReturns(data: Ledger, through = '9999-12-31') {
  return data.assets.filter(asset => asset.kind === 'investment' || data.contributions.some(row => row.assetId === asset.id)).flatMap(asset => {
    const points = data.measurements.filter(row => row.assetId === asset.id).sort((a, b) => a.date.localeCompare(b.date));
    const periods = data.contributions.filter(row => row.assetId === asset.id && row.to <= through);
    return points.flatMap((end, index) => {
      if (!index || end.date > through) { return []; }
      const known = periods.find(row => row.to === end.date);
      if (!known && periods.some(row => row.from < end.date && end.date < row.to)) { return []; }
      const start = known ? points.find(row => row.date === known.from)! : points[index - 1];
      const delta = netChange(asset, start.cents, end.cents);
      return [{
        assetId: asset.id, name: asset.name, debt: isDebt(asset.kind), from: start.date, to: end.date, delta,
        contribution: known?.cents ?? null, gain: known ? delta - known.cents : null,
      }];
    });
  }).sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
}

test('de historie van een post is gesorteerd, gedeeld en bevroren', () => {
  const data = ledger();
  const fund = history(data, 'fund');
  assert.deepEqual(fund.map(row => row.date), [...fund.map(row => row.date)].sort());
  assert.equal(history(data, 'fund'), fund);
  assert.ok(Object.isFrozen(fund));
  assert.deepEqual(history(data, 'onbekend'), []);
});

test('een nieuwe lijst met metingen geeft een nieuwe historie', () => {
  const data = ledger();
  const before = history(data, 'old');
  const changed = { ...data, measurements: data.measurements.map(row => row.assetId === 'old' && row.date === '2026-01-15' ? { ...row, cents: 9_000 } : row) };
  assert.equal(before.find(row => row.date === '2026-01-15')?.cents, 7_000);
  assert.equal(history(changed, 'old').find(row => row.date === '2026-01-15')?.cents, 9_000);
});

test('latestOn vindt de laatste stand op of vóór een datum', () => {
  const points = history(ledger(), 'old');
  assert.equal(latestOn([], '2026-01-15'), undefined);
  assert.equal(latestOn(points, '2025-12-31'), undefined);
  assert.equal(latestOn(points, '2026-01-01')?.cents, 5_000);
  assert.equal(latestOn(points, '2026-01-14')?.cents, 5_000);
  assert.equal(latestOn(points, '2026-01-15')?.cents, 7_000);
  assert.equal(latestOn(points, '2099-01-01')?.cents, 0);
});

test('momentopnamen volgen de standen vóór, op en na metingen en sluitingen', () => {
  const data = ledger();
  assert.deepEqual(snapshot(data, '2025-12-31').rows, []);
  assert.deepEqual(snapshot(data, '2026-01-10').rows.map(row => [row.id, row.cents]), [['fund', 115_000], ['loan', 49_000], ['old', 5_000]]);
  assert.deepEqual(snapshot(data, '2026-01-22').rows.map(row => row.id), ['fund', 'loan']);
  assert.deepEqual(snapshot(data, '2026-01-10', ['old']).rows.map(row => row.cents), [5_000]);
});

test('rendement per periode is gelijk aan de eerdere berekening, ook met een einddatum', () => {
  const data = ledger();
  // Points inside a period drop out; a point that opens a period still closes the interval before it.
  assert.deepEqual(returns(data).map(row => [row.assetId, row.from, row.to, row.contribution, row.gain]), [
    ['loan', '2026-01-01', '2026-01-08', null, null],
    ['fund', '2026-01-01', '2026-01-22', 4_000, -13_000],
    ['fund', '2026-01-22', '2026-01-29', 1_000, -4_000],
    ['loan', '2026-01-08', '2026-02-05', 2_500, 1_500],
    ['fund', '2026-01-29', '2026-02-05', null, null],
    ['fund', '2026-02-05', '2026-02-12', 500, -3_500],
    ['loan', '2026-02-05', '2026-02-12', null, null],
  ]);
  for (const through of [undefined, '2026-01-01', '2026-01-15', '2026-01-22', '2026-02-04', '2026-02-05', '2026-02-12']) {
    assert.deepEqual(returns(data, through), naiveReturns(data, through), `tot ${through ?? 'het einde'}`);
  }
});

test('rendement blijft gelijk aan de eerdere berekening na bijwerken en sluiten in de app', () => {
  let data = unwrap(addAsset(blank(), { id: 'fund', name: 'Fonds', kind: 'investment' }, '2026-01-31', 100_000));
  data = unwrap(addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 20_000));
  data = unwrap(applyRound(data, '2026-02-28', [{ assetId: 'fund', cents: 104_000, contribution: 2_000 }, { assetId: 'cash', cents: 21_000 }]));
  data = unwrap(applyRound(data, '2026-03-31', [{ assetId: 'fund', cents: 103_000 }]));
  data = unwrap(applyRound(data, '2026-04-30', [{ assetId: 'fund', cents: 110_000, contribution: 5_000 }, { assetId: 'cash', cents: 22_000, contribution: 1_000 }]));
  data = unwrap(closeAsset(data, 'fund', '2026-05-31', { assetId: 'cash', cents: 135_000 }, 112_000));
  assert.ok(returns(data).length > 3);
  for (const through of [undefined, '2026-02-28', '2026-04-29', '2026-05-31']) {
    assert.deepEqual(returns(data, through), naiveReturns(data, through), `tot ${through ?? 'het einde'}`);
  }
});
