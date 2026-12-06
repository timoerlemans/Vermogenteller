import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from '../src/domain/result.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset, applyRound, deleteAsset, editAsset, moveAsset } from '../src/ledger/operations.ts';
import { deleteImpact } from '../src/ledger/queries.ts';
import { validate } from '../src/ledger/validate.ts';
import { changes } from '../src/backup/diff.ts';
import { setLoan } from '../src/ledger/operations.ts';
import { brokenRule, sample } from './fixtures.ts';

function fixture() {
  let data = blank();
  data = unwrap(addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 1_000_000));
  data = unwrap(addAsset(data, { id: 'loan', name: 'Studieschuld', kind: 'debt' }, '2026-01-31', 300_000));
  data = unwrap(addAsset(data, { id: 'fund', name: 'Beleggen', kind: 'investment' }, '2026-01-31', 500_000));
  data = unwrap(addAsset(data, { id: 'home', name: 'Hypotheek', kind: 'mortgage' }, '2026-01-31', 2_000_000));
  data = unwrap(applyRound(data, '2026-02-28', [{ assetId: 'fund', cents: 520_000, contribution: 10_000 }]));
  return { ...data, preferences: { ...data.preferences, goals: [
    { id: 'buffer', name: 'Buffer', cents: 1_500_000, assetIds: ['cash', 'fund'] },
    { id: 'solo', name: 'Alleen beleggen', cents: 600_000, assetIds: ['fund'] },
    { id: 'free', name: 'Schuldenvrij', cents: 0, assetIds: ['loan', 'home'] },
  ] } };
}

test('hernoemen en een kleur kiezen werkt, een lege naam of ongeldige kleur niet', () => {
  const data = unwrap(editAsset(fixture(), 'cash', { name: '  Noodbuffer ', color: '#12ab9f' }));
  assert.deepEqual(data.assets[0], { id: 'cash', name: 'Noodbuffer', kind: 'savings', color: '#12ab9f' });
  assert.deepEqual(validate(data).assets[0].color, '#12ab9f');
  assert.equal(unwrap(editAsset(data, 'cash', { name: 'Noodbuffer' })).assets[0].color, undefined);
  assert.deepEqual(editAsset(data, 'cash', { name: '   ' }), { ok: false, error: { code: 'nameMissing' } });
  assert.deepEqual(editAsset(data, 'cash', { name: 'X', color: 'rood' }), { ok: false, error: { code: 'invalidColor' } });
  assert.deepEqual(editAsset(data, 'weg', { name: 'X' }), { ok: false, error: { code: 'assetMissing' } });
  assert.deepEqual(changes(fixture(), data), ['Sparen (Spaargeld, Direct beschikbaar) wijzigt naar Noodbuffer (Spaargeld, Direct beschikbaar, kleur #12ab9f)']);
});

test('een ongeldige kleur maakt het bestand ongeldig', () => {
  const data = fixture();
  const broken = { ...data, assets: data.assets.map(row => row.id === 'cash' ? { ...row, color: 'red' } : row) };
  assert.equal(brokenRule(broken), 'assetColor');
});

test('verplaatsen blijft binnen bezittingen of schulden', () => {
  const ids = (data: ReturnType<typeof fixture>) => data.assets.map(row => row.id);
  assert.deepEqual(ids(unwrap(moveAsset(fixture(), 'fund', -1))), ['fund', 'loan', 'cash', 'home']);
  assert.deepEqual(ids(unwrap(moveAsset(fixture(), 'loan', 1))), ['cash', 'home', 'fund', 'loan']);
  assert.deepEqual(ids(unwrap(moveAsset(fixture(), 'cash', -1))), ids(fixture()));
  assert.deepEqual(ids(unwrap(moveAsset(fixture(), 'home', 1))), ids(fixture()));
  assert.deepEqual(changes(fixture(), unwrap(moveAsset(fixture(), 'fund', -1))), ['De volgorde van de posten wijzigt']);
});

test('verwijderen ruimt standen, inleg en doelen op', () => {
  const data = fixture();
  assert.deepEqual(deleteImpact(data, 'fund'), { measurements: 2, contributions: 1, goals: ['Buffer'], dropped: ['Alleen beleggen'] });
  const next = validate(unwrap(deleteAsset(data, 'fund')));
  assert.deepEqual(next.assets.map(row => row.id), ['cash', 'loan', 'home']);
  assert.equal(next.measurements.some(row => row.assetId === 'fund'), false);
  assert.equal(next.contributions.length, 0);
  assert.deepEqual(next.preferences.goals.map(goal => [goal.id, goal.assetIds]), [
    ['buffer', ['cash']], ['free', ['loan', 'home']],
  ]);
  const debtFree = validate(unwrap(deleteAsset(data, 'loan'))).preferences.goals.find(goal => goal.id === 'free');
  assert.deepEqual(debtFree?.assetIds, ['home']);
  assert.deepEqual(deleteAsset(data, 'weg'), { ok: false, error: { code: 'assetMissing' } });
});

test('changes meldt gewijzigde rente en maandbedrag', () => {
  const before = sample();
  const after = unwrap(setLoan(before, 'loan', { method: 'nominal', debitDay: 15, terms: [{ from: '2026-01-01', rate: 2_000, payment: 9_000 }] }));
  assert.deepEqual(changes(before, after), ['Rente en maandbedrag van =Studieschuld wijzigen']);
  assert.deepEqual(changes(before, unwrap(setLoan(before, 'loan', undefined))), ['Rente en maandbedrag van =Studieschuld wijzigen']);
});
