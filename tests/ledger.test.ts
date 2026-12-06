import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previousMonth } from '../src/domain/dates.ts';
import { parseCents } from '../src/domain/money.ts';
import { wholeEuros } from '../src/format.ts';
import { goalErrors, readGoals } from '../src/ledger/goals.ts';
import { blank } from '../src/ledger/model.ts';
import { addAsset, applyRound, changeCategory, closeAsset, moveMeasurement, setNote } from '../src/ledger/operations.ts';
import { planMeasurements } from '../src/balances.ts';
import { snapshot, history, noteOn } from '../src/ledger/queries.ts';
import { returns, monthlyReturns } from '../src/ledger/returns.ts';
import { LedgerError, validate } from '../src/ledger/validate.ts';
import { proposeBalances, saveBalances } from '../src/balances.ts';
import { BackupPasswordError, encrypt, decrypt, csv, minPasswordLength, passwordErrors } from '../src/backup.ts';
import { changes } from '../src/restore.ts';

/** Proposes and saves balances in one step, which also validates the ledger. */
function addMeasurements(...args: Parameters<typeof proposeBalances>) {
  return saveBalances(proposeBalances(...args));
}

function fixture() {
  let data = blank();
  data = addAsset(data, { id: 'cash', name: 'Sparen', kind: 'savings' }, '2026-01-31', 1_000_000);
  data = addAsset(data, { id: 'fund', name: 'Beleggen', kind: 'investment' }, '2026-01-31', 500_000);
  return addAsset(data, { id: 'debt', name: 'Hypotheek', kind: 'debt' }, '2026-01-31', 300_000);
}

test('een gewijzigde peildatum verplaatst alleen de gekozen stand en de gekoppelde inleg', () => {
  const data = applyRound(applyRound(fixture(), '2026-02-28', [
    { assetId: 'cash', cents: 950_000 }, { assetId: 'fund', cents: 560_000, contribution: 50_000 },
  ]), '2026-03-31', [{ assetId: 'fund', cents: 580_000, contribution: 10_000 }]);
  const moved = validate(moveMeasurement(data, 'fund', { from: '2026-02-28', to: '2026-03-01', now: '2026-04-30' }));
  assert.deepEqual(history(moved, 'fund').map(row => [row.date, row.cents]), [
    ['2026-01-31', 500_000], ['2026-03-01', 560_000], ['2026-03-31', 580_000],
  ]);
  assert.equal(snapshot(moved, '2026-02-28').rows.find(row => row.id === 'cash')?.cents, 950_000);
  assert.deepEqual(returns(moved).map(row => [row.from, row.to, row.contribution, row.gain]), [
    ['2026-01-31', '2026-03-01', 50_000, 10_000],
    ['2026-03-01', '2026-03-31', 10_000, 10_000],
  ]);
});

test('een gewijzigde peildatum mag op de opgegeven huidige datum vallen', () => {
  const data = fixture();
  const from = '2026-01-31';
  const to = '2026-02-01';
  assert.throws(() => moveMeasurement(data, 'cash', { from, to, now: '2026-01-31' }), /tot en met vandaag/);
  assert.equal(history(moveMeasurement(data, 'cash', { from, to, now: '2026-02-01' }), 'cash')[0].date, to);
});

test('een stand kan een andere stand of sluitingsstand op de gekozen datum niet overschrijven', () => {
  const data = closeAsset(applyRound(fixture(), '2026-02-28', [{ assetId: 'cash', cents: 950_000 }]), 'cash', '2026-03-31');
  assert.throws(() => moveMeasurement(data, 'cash', { from: '2026-01-31', to: '2026-02-28', now: '2026-04-30' }), /al een stand/);
  assert.throws(() => moveMeasurement(data, 'cash', { from: '2026-02-28', to: '2026-03-31', now: '2026-04-30' }), /gesloten/);
  assert.throws(() => moveMeasurement(data, 'cash', { from: '2026-03-31', to: '2026-03-30', now: '2026-04-30' }), /sluitingsstand/i);
});

test('een gewijzigde peildatum mag inlegperiodes niet laten overlappen', () => {
  const data = applyRound(applyRound(applyRound(fixture(), '2026-02-28', [
    { assetId: 'fund', cents: 560_000, contribution: 50_000 },
  ]), '2026-03-31', [{ assetId: 'fund', cents: 580_000 }]), '2026-04-30', [
    { assetId: 'fund', cents: 600_000, contribution: 10_000 },
  ]);
  assert.throws(() => moveMeasurement(data, 'fund', { from: '2026-02-28', to: '2026-04-01', now: '2026-04-30' }), /netto-inleg/);
});

test('een bestaand enkel spaardoel wordt bij het inlezen behouden', () => {
  const data = fixture();
  const goal = { name: 'Buffer', cents: 800_000, assetIds: ['cash'] };
  const legacy = { ...data, preferences: { rhythm: 'month', chart: 'line', goal } };
  const restored = validate(legacy);
  assert.deepEqual(restored.preferences.goals, [{ id: 'legacy-goal', ...goal }]);
  assert.deepEqual(validate({ ...legacy, preferences: { ...legacy.preferences, goal: null } }).preferences.goals, []);
});

test('een versleutelde back-up behoudt alle spaardoelen en hun eigen posten', async () => {
  const data = fixture();
  const goals = [
    { id: 'buffer', name: 'Buffer', cents: 800_000, assetIds: ['cash'] },
    { id: 'later', name: 'Eerder stoppen', cents: 2_500_000, assetIds: ['cash', 'fund'] },
  ];
  const withGoals = { ...data, preferences: { ...data.preferences, goals } };
  const password = 'een eigen back-upwachtwoord';
  assert.deepEqual((await decrypt(await encrypt(withGoals, password), password)).preferences, withGoals.preferences);
});

test('een doel van nul euro kan worden hersteld als alleen schulden en hypotheken meetellen', async () => {
  const data = addAsset(fixture(), { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, '2026-01-31', 500_000);
  const goal = { id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['debt', 'mortgage'] };
  data.preferences.goals = [goal];
  const password = 'een eigen back-upwachtwoord';
  assert.deepEqual((await decrypt(await encrypt(data, password), password)).preferences.goals, [goal]);
  for (const assetIds of [[], ['cash'], ['cash', 'debt'], ['debt', 'onbekend']]) {
    assert.throws(() => validate({ ...data, preferences: { ...data.preferences, goals: [{ ...goal, assetIds }] } }), /ongeldig/);
  }
  assert.throws(() => validate({ ...data, preferences: { ...data.preferences, goals: [{ ...goal, cents: -1 }] } }), /ongeldig/);
});

test('een meetellende schuld kan niet worden omgezet naar een bezitting zolang het nuldoel bestaat', () => {
  const data = fixture();
  data.preferences.goals = [{ id: 'debt-free', name: 'Schuldenvrij', cents: 0, assetIds: ['debt'] }];
  assert.throws(() => changeCategory(data, 'debt', 'property'), /spaardoel/);
  assert.equal(changeCategory(data, 'debt', 'mortgage').assets.find(row => row.id === 'debt')?.kind, 'mortgage');
});

test('spaardoelen met dubbele sleutels of ongeldige posten worden geweigerd', () => {
  const data = fixture();
  const goal = { id: 'buffer', name: 'Buffer', cents: 800_000, assetIds: ['cash'] };
  for (const goals of [[goal, { ...goal }], [{ ...goal, assetIds: ['onbekend'] }]]) {
    assert.throws(() => validate({ ...data, preferences: { rhythm: 'month', chart: 'line', goals } }), /ongeldig/);
  }
});

test('overboeken, rendement, aflossen, eigen doel en overgenomen peildata', () => {
  const start = fixture();
  assert.equal(snapshot(start, '2026-01-31').total, 1_200_000);
  const transfer = applyRound(start, '2026-02-28', [
    { assetId: 'cash', cents: 950_000 }, { assetId: 'fund', cents: 560_000, contribution: 50_000 },
  ]);
  assert.equal(snapshot(transfer, '2026-02-28').total, 1_210_000);
  assert.equal(returns(transfer)[0].gain, 10_000);
  assert.equal(monthlyReturns(transfer, '2026-02-28')[0].gain, 10_000);
  const repayment = applyRound(transfer, '2026-03-31', [
    { assetId: 'cash', cents: 900_000 }, { assetId: 'debt', cents: 250_000 },
  ]);
  assert.equal(snapshot(repayment, '2026-03-31').total, 1_210_000);
  assert.equal(snapshot(repayment, '2026-03-31').rows.find(row => row.id === 'fund')?.date, '2026-02-28');
  assert.equal(snapshot(repayment, '2026-03-31', ['cash', 'fund']).total, 1_460_000);
  assert.equal(previousMonth('2026-03-31'), '2026-02-28');
  assert.equal(previousMonth('2026-02-28'), '2026-01-31');
});

test('een hypotheek telt mee als schuld naast de woning en andere schulden', () => {
  const date = '2026-01-31';
  const withHome = addAsset(blank(), { id: 'home', name: 'Woning', kind: 'property' }, date, 35_000_000);
  const withMortgage = addAsset(withHome, { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, date, 25_000_000);
  const data = addAsset(withMortgage, { id: 'loan', name: 'Lening', kind: 'debt' }, date, 200_000);

  const { assets, debts, total } = snapshot(data, date);
  assert.deepEqual({ assets, debts, total }, { assets: 35_000_000, debts: 25_200_000, total: 9_800_000 });
  assert.equal(snapshot(data, date, ['home', 'mortgage']).total, 10_000_000);
});

test('een hypotheekstand kan nul zijn en moet zonder minteken worden ingevoerd', () => {
  const date = '2026-01-31';
  const data = addAsset(blank(), { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, date, 25_000_000);
  const repaid = applyRound(data, date, [{ assetId: 'mortgage', cents: 0 }]);

  assert.equal(snapshot(repaid, date).debts, 0);
  assert.throws(() => applyRound(data, date, [{ assetId: 'mortgage', cents: -1 }]), /openstaande bedrag/);
});

test('de categorie hypotheek blijft behouden bij herstel van een back-up', async () => {
  const data = addAsset(blank(), { id: 'mortgage', name: 'Woninglening', kind: 'mortgage' }, '2026-01-31', 25_000_000);
  const password = 'een eigen back-upwachtwoord';
  const restored = await decrypt(await encrypt(data, password), password);

  assert.deepEqual(restored, data);
  assert.match(csv(restored), /"Woninglening";"Hypotheek"/);
  assert.throws(() => validate({ ...data, measurements: [{ ...data.measurements[0], cents: -1 }] }), /ongeldig/);
});

test('een categoriewijziging behoudt metingen en past de berekening op eerdere peildata aan', () => {
  const firstDate = '2026-01-31';
  const lastDate = '2026-02-28';
  const entry = addAsset(blank(), { id: 'loan', name: 'Woninglening', kind: 'property' }, firstDate, 25_000_000);
  const data = applyRound(entry, lastDate, [{ assetId: 'loan', cents: 24_900_000 }]);
  data.preferences.goals = [{ id: 'goal', name: 'Doel', cents: 40_000_000, assetIds: ['loan'] }];

  const next = changeCategory(data, 'loan', 'mortgage');

  assert.deepEqual(next.assets, [{ id: 'loan', name: 'Woninglening', kind: 'mortgage' }]);
  assert.deepEqual(next.measurements, data.measurements);
  assert.deepEqual(next.preferences, data.preferences);
  assert.equal(snapshot(next, firstDate).total, -25_000_000);
  assert.equal(snapshot(next, lastDate).debts, 24_900_000);
  assert.equal(data.assets[0].kind, 'property');
});

test('een post met een negatieve historische stand kan geen hypotheek of schuld worden', () => {
  const entry = addAsset(blank(), { id: 'cash', name: 'Rekening', kind: 'savings' }, '2026-01-31', -500);
  const data = applyRound(entry, '2026-02-28', [{ assetId: 'cash', cents: 1000 }]);

  assert.throws(() => changeCategory(data, 'cash', 'mortgage'), /negatieve/);
  assert.throws(() => changeCategory(data, 'cash', 'debt'), /negatieve/);
});

test('vastgelegde inleg en het rendement blijven bewaard na een categoriewijziging en herstel', async () => {
  const original = applyRound(fixture(), '2026-02-28', [{ assetId: 'fund', cents: 560_000, contribution: 50_000 }]);
  const changed = changeCategory(original, 'fund', 'savings');
  const password = 'een eigen back-upwachtwoord';
  const restored = await decrypt(await encrypt(changed, password), password);

  assert.deepEqual(restored.contributions, original.contributions);
  assert.equal(returns(restored)[0].gain, 10_000);
  assert.equal(returns(changeCategory(restored, 'fund', 'investment'))[0].gain, 10_000);
});

test('bedragen met komma accepteren alleen geldige duizendtalgroepen', () => {
  assert.equal(parseCents('1.250,50'), 125_050);
  assert.equal(parseCents('-50,10'), -5010);
  assert.throws(() => parseCents('1.2,34'));
});

test('bedragen uit een bank-app met euroteken en spaties als duizendtalscheiding worden geaccepteerd', () => {
  assert.equal(parseCents('1 250,00'), 125_000);
  assert.equal(parseCents('€ 12'), 1200);
  assert.equal(parseCents('€1.250,50'), 125_050);
  assert.equal(parseCents('-€ 50,10'), -5010);
  assert.equal(parseCents('€ -50,10'), -5010);
  assert.equal(parseCents('12\u00a0345,67'), 1_234_567);
  assert.equal(parseCents('1 250'), 125_000);
  assert.throws(() => parseCents('12 50'));
  assert.throws(() => parseCents('€'));
  assert.throws(() => parseCents('1 2,50'));
});

test('een onvolledige maand levert geen totaal voor alle beleggingen op', () => {
  const data = addAsset(fixture(), { id: 'second', name: 'Tweede fonds', kind: 'investment' }, '2026-01-31', 300_000);
  const partial = applyRound(data, '2026-02-28', [{ assetId: 'fund', cents: 520_000, contribution: 10_000 }]);
  assert.deepEqual(monthlyReturns(partial, '2026-02-28'), []);
  const full = applyRound(partial, '2026-02-28', [{ assetId: 'second', cents: 305_000, contribution: 0 }]);
  assert.equal(monthlyReturns(full, '2026-02-28')[0].gain, 15_000);
});

test('splitsing van inleg en herberekening na een correctie', () => {
  const data = applyRound(fixture(), '2026-04-30', [{ assetId: 'fund', cents: 610_000, contribution: 90_000 }]);
  assert.deepEqual(monthlyReturns(data, '2026-04-30'), []);
  const unsplit = applyRound(data, '2026-03-31', [{ assetId: 'fund', cents: 570_000, contribution: null }]);
  assert.deepEqual(returns(unsplit).map(row => row.gain), [20_000]);
  const split = applyRound(unsplit, '2026-03-31', [{ assetId: 'fund', cents: 570_000, contribution: 60_000 }]);
  assert.deepEqual(returns(split).map(row => row.gain), [10_000, 10_000]);
  const corrected = applyRound(split, '2026-03-31', [{ assetId: 'fund', cents: 575_000 }]);
  assert.deepEqual(returns(corrected).map(row => row.gain), [15_000, 5_000]);
  assert.equal(corrected.measurements.filter(row => row.assetId === 'fund' && row.date === '2026-03-31').length, 1);
});

test('onbekende inleg blijft open, nul inleg levert rendement op', () => {
  const unknown = applyRound(fixture(), '2026-02-28', [{ assetId: 'fund', cents: 510_000, contribution: null }]);
  assert.equal(returns(unknown)[0].gain, null);
  const zero = applyRound(unknown, '2026-02-28', [{ assetId: 'fund', cents: 510_000, contribution: 0 }]);
  assert.equal(returns(zero)[0].gain, 10_000);
  const incomplete = applyRound(zero, '2026-03-31', [{ assetId: 'fund', cents: 530_000 }]);
  assert.equal(returns(incomplete)[1].gain, null);
});

test('sluiten weigert een datum vóór de laatste stand, de post als eigen tegenrekening, een gesloten of onbekende post en een gesloten of onbekende tegenrekening', () => {
  const data = applyRound(fixture(), '2026-02-28', [{ assetId: 'cash', cents: 950_000 }]);
  const fundClosed = closeAsset(data, 'fund', '2026-02-28');
  const before = structuredClone(fundClosed);
  const order = /^Error: Kies een sluitingsdatum op of na de laatste meting en een andere tegenrekening\.$/;
  assert.throws(() => closeAsset(fundClosed, 'cash', '2026-02-27'), order);
  assert.throws(() => closeAsset(fundClosed, 'cash', '2026-03-31', { assetId: 'cash', cents: 0 }), order);
  // A post that is already closed, or that does not exist, cannot be closed again.
  assert.throws(() => closeAsset(fundClosed, 'fund', '2026-03-31'), order);
  assert.throws(() => closeAsset(fundClosed, 'onbekend', '2026-03-31'), order);
  assert.throws(() => closeAsset(fundClosed, 'cash', '2026-03-31', { assetId: 'fund', cents: 950_000 }),
    /^Error: Kies een tegenrekening die op de sluitingsdatum actief is\.$/);
  assert.throws(() => closeAsset(fundClosed, 'cash', '2026-03-31', { assetId: 'onbekend', cents: 950_000 }),
    /^Error: Kies een tegenrekening die op de sluitingsdatum actief is\.$/);
  assert.deepEqual(fundClosed, before);
  // The same close with an open account as recipient is accepted and books its new balance.
  const moved = closeAsset(data, 'cash', '2026-02-28', { assetId: 'fund', cents: 1_450_000 });
  assert.equal(moved.assets.find(row => row.id === 'cash')?.closedOn, '2026-02-28');
  assert.equal(history(moved, 'fund').at(-1)?.cents, 1_450_000);
});

test('validate weigert een ongeldige beschikbaarheid, stand of inlegperiode en noemt de plaats', () => {
  const data = applyRound(fixture(), '2026-02-28', [{ assetId: 'fund', cents: 560_000, contribution: 50_000 }]);
  const rejects = (value: unknown, reason: RegExp, place: { list: string; index?: number }) => {
    assert.throws(() => validate(value), (error: unknown) => {
      assert.ok(error instanceof LedgerError);
      assert.match(error.reason, reason);
      assert.deepEqual(error.place, place);
      return true;
    });
  };
  const asset = (index: number, change: object) => ({ ...data, assets: data.assets.map((row, at) => at === index ? { ...row, ...change } : row) });
  rejects(asset(0, { availability: 'morgen' }), /^„Sparen” heeft een ongeldige beschikbaarheid$/, { list: 'assets', index: 0 });
  rejects(asset(0, { availability: 1 }), /ongeldige beschikbaarheid$/, { list: 'assets', index: 0 });
  // A debt has no availability, not even a valid one.
  rejects(asset(2, { availability: 'direct' }), /^„Hypotheek” heeft een ongeldige beschikbaarheid$/, { list: 'assets', index: 2 });

  const measurement = (change: object) => ({ ...data, measurements: data.measurements.map((row, at) => at === 1 ? { ...row, ...change } : row) });
  const stand = /^stand 2 heeft geen geldige post, datum of bedrag$/;
  rejects(measurement({ date: '2026-02-30' }), stand, { list: 'measurements', index: 1 });
  rejects(measurement({ date: '28-02-2026' }), stand, { list: 'measurements', index: 1 });
  rejects(measurement({ cents: 1.5 }), stand, { list: 'measurements', index: 1 });
  rejects(measurement({ cents: '100' }), stand, { list: 'measurements', index: 1 });

  const period = data.contributions[0];
  const contribution = (change: object) => ({ ...data, contributions: [{ ...period, ...change }] });
  const inleg = /^inlegperiode 1 heeft geen geldige post, datums of bedrag$/;
  rejects(contribution({ from: period.to }), inleg, { list: 'contributions', index: 0 });
  rejects(contribution({ from: period.to, to: period.from }), inleg, { list: 'contributions', index: 0 });
  rejects(contribution({ to: '2026-13-01' }), inleg, { list: 'contributions', index: 0 });
  // The data is valid without the change.
  assert.deepEqual(validate(structuredClone(data)), data);
});

test('de schulden splitsen in hypotheek en overige schulden die samen het totaal zijn', () => {
  let data = addAsset(fixture(), { id: 'car', name: 'Autolening', kind: 'debt' }, '2026-01-31', 40_000);
  data = addAsset(data, { id: 'home', name: 'Hypotheek', kind: 'mortgage' }, '2026-01-31', 25_000_000);
  data = closeAsset(applyRound(data, '2026-02-28', [{ assetId: 'home', cents: 24_900_000 }]), 'car', '2026-02-28');
  const january = snapshot(data, '2026-01-31');
  assert.equal(january.mortgage, 25_000_000);
  assert.equal(january.otherDebts, 340_000);
  assert.equal(january.debts, january.mortgage + january.otherDebts);
  assert.deepEqual(january.mortgageRows.map(row => row.id), ['home']);
  assert.deepEqual(january.otherDebtRows.map(row => row.id), ['debt', 'car']);
  // A closed debt no longer counts, and the other debts keep their latest balance on the reference date.
  const february = snapshot(data, '2026-02-28');
  assert.deepEqual([february.debts, february.mortgage, february.otherDebts], [25_200_000, 24_900_000, 300_000]);
  // Without a mortgage the split still adds up, with zero for the mortgage.
  const none = snapshot(fixture(), '2026-01-31');
  assert.deepEqual([none.debts, none.mortgage, none.otherDebts], [300_000, 0, 300_000]);
  assert.deepEqual(none.mortgageRows, []);
});

test('sluiten met tegenboeking is atomair en bewaart historie', () => {
  const data = fixture();
  const closed = closeAsset(data, 'cash', '2026-02-28', { assetId: 'fund', cents: 1_500_000, contribution: 1_000_000 });
  assert.equal(snapshot(closed, '2026-01-31').rows.length, 3);
  assert.equal(snapshot(closed, '2026-02-28').rows.length, 2);
  assert.equal(snapshot(closed, '2026-02-28').total, 1_200_000);
  assert.throws(() => closeAsset(data, 'cash', '2026-02-28', { assetId: 'debt', cents: -1 }));
  assert.equal(data.assets.find(row => row.id === 'cash')?.closedOn, undefined);
  assert.throws(() => applyRound(closed, '2026-02-28', [{ assetId: 'cash', cents: 2 }]));
});

test('versleuteld herstel, ongeldig bestand en wijzigingen bij oudere back-up', async () => {
  const original = fixture();
  const newer = applyRound(original, '2026-02-28', [{ assetId: 'cash', cents: 950_000 }]);
  const password = 'een eigen back-upwachtwoord';
  const file = await encrypt(original, password);
  assert.notEqual(file, await encrypt(original, password));
  assert.deepEqual(await decrypt(file, password), original);
  // A wrong password is told apart from a file that is no backup at all, so the form can point at the right field.
  await assert.rejects(decrypt(file, 'fout'), BackupPasswordError);
  await assert.rejects(decrypt(file.slice(0, -12), password),
    { message: 'Dit is geen versleutelde back-up van Vermogenteller. Kies een ander bestand.' });
  assert.throws(() => validate({ ...original, measurements: [...original.measurements, original.measurements[0]] }));
  assert.throws(() => validate({ ...original, measurements: [{ assetId: 'missing', date: '2026-01-31', cents: 100 }] }));
  assert.match(changes(newer, original).join(', '), /Sparen.*28 februari 2026.*verdwijnt/);
  assert.match(csv(original), /10000,00/);
});

test('verkoop verschuift alleen de direct beschikbare middelen', () => {
  const date = '2026-01-31';
  let data = blank();
  for (const [kind, cents] of [['property', 40_000_000], ['mortgage', 25_000_000], ['investment', 3_000_000], ['savings', 2_000_000]] as const) {
    data = addAsset(data, { id: kind, name: kind, kind }, date, cents);
  }
  function amounts(day: string) {
    const { total, liquid, direct } = snapshot(data, day);
    return [total, liquid, direct];
  }
  data = validate(data);
  assert.deepEqual(amounts(date), [20_000_000, 5_000_000, 2_000_000]);
  data = applyRound(data, '2026-02-28', [{ assetId: 'investment', cents: 2_000_000 }, { assetId: 'savings', cents: 3_000_000 }]);
  assert.deepEqual(amounts('2026-02-28'), [20_000_000, 5_000_000, 3_000_000]);
  data = applyRound(data, '2026-03-31', [{ assetId: 'mortgage', cents: 24_500_000 }, { assetId: 'savings', cents: 2_500_000 }]);
  assert.deepEqual(amounts('2026-03-31'), [20_000_000, 4_500_000, 2_500_000]);
  assert.deepEqual(amounts(date), [20_000_000, 5_000_000, 2_000_000]);
  data = validate(changeCategory(data, 'savings', 'savings', 'locked'));
  assert.deepEqual(amounts(date), [20_000_000, 3_000_000, 0]);
});

test('inleg bij spaargeld levert rendement op zonder de maandreeks van oudere posten te breken', () => {
  const data = applyRound(fixture(), '2026-02-28', [
    { assetId: 'cash', cents: 1_030_000, contribution: 25_000 },
    { assetId: 'fund', cents: 520_000, contribution: 10_000 },
  ]);
  assert.deepEqual(returns(data).map(row => [row.assetId, row.contribution, row.gain]), [
    ['cash', 25_000, 5_000], ['fund', 10_000, 10_000],
  ]);
  assert.deepEqual(monthlyReturns(data, '2026-02-28'), [{ month: '2026-02', contribution: 35_000, gain: 15_000 }]);
  const later = applyRound(data, '2026-03-31', [{ assetId: 'fund', cents: 530_000, contribution: 0 }]);
  assert.deepEqual(monthlyReturns(later, '2026-03-31').map(row => row.month), ['2026-02']);
});

test('spaargeld zonder vastgelegde inleg telt niet mee in het rendement', () => {
  const data = applyRound(fixture(), '2026-02-28', [
    { assetId: 'cash', cents: 950_000 }, { assetId: 'fund', cents: 520_000, contribution: 10_000 },
  ]);
  assert.deepEqual(returns(data).map(row => row.assetId), ['fund']);
  assert.equal(monthlyReturns(data, '2026-02-28')[0].gain, 10_000);
});

test('aflossing op een schuld telt als inleg en achterblijvende daling als rente', () => {
  const data = applyRound(fixture(), '2026-02-28', [
    { assetId: 'fund', cents: 500_000, contribution: 0 }, { assetId: 'debt', cents: 291_000, contribution: 10_000 },
  ]);
  const row = returns(data).find(row => row.assetId === 'debt')!;
  assert.deepEqual([row.debt, row.delta, row.contribution, row.gain], [true, 9_000, 10_000, -1_000]);
  assert.deepEqual(monthlyReturns(data, '2026-02-28'), [{ month: '2026-02', contribution: 10_000, gain: -1_000 }]);
  const without = { ...data, preferences: { ...data.preferences, includeDebtReturn: false } };
  assert.deepEqual(monthlyReturns(without, '2026-02-28'), [{ month: '2026-02', contribution: 0, gain: 0 }]);
  assert.equal(returns(without).find(row => row.assetId === 'debt')?.gain, -1_000);
});

test('een oud bestand zonder notities of schuldrentevoorkeur wordt nog ingelezen', () => {
  const { notes: _notes, ...rest } = fixture();
  const { includeDebtReturn: _include, ...preferences } = rest.preferences;
  const restored = validate({ ...rest, preferences });
  assert.deepEqual(restored.notes, []);
  assert.equal(restored.preferences.includeDebtReturn, true);
  assert.throws(() => validate({ ...rest, preferences, notes: [{ date: '2026-01-31', text: '' }] }), /ongeldig/);
});

test('een notitie per peildatum blijft bewaard in een versleutelde back-up', async () => {
  const data = setNote(setNote(fixture(), '2026-01-31', 'Vakantiegeld ontvangen'), '2026-02-28', 'Weg');
  const cleared = setNote(data, '2026-02-28', '  ');
  assert.equal(noteOn(cleared, '2026-02-28'), '');
  const password = 'een eigen back-upwachtwoord';
  const restored = await decrypt(await encrypt(cleared, password), password);
  assert.equal(noteOn(restored, '2026-01-31'), 'Vakantiegeld ontvangen');
  assert.deepEqual(changes(fixture(), restored), ['Notitie bij 31 januari 2026 wordt toegevoegd']);
});

test('een grote administratie valideert binnen redelijke tijd', () => {
  const day = (index: number) => new Date(Date.UTC(1900, 0, 1) + index * 86_400_000).toISOString().slice(0, 10);
  let data = blank();
  for (let index = 0; index < 50; index++) {
    data = addAsset(data, { id: 'a' + index, name: 'Post ' + index, kind: index % 2 ? 'debt' : 'savings' }, '2026-01-31', 100);
  }
  const debts = data.assets.filter(asset => asset.kind === 'debt').map(asset => asset.id);
  const big = {
    ...data,
    measurements: [...data.measurements, ...Array.from({ length: 20_000 }, (_, index) => ({ assetId: 'a0', date: day(index), cents: index }))],
    notes: Array.from({ length: 40_000 }, (_, index) => ({ date: day(index), text: 'Notitie' })),
    preferences: { ...data.preferences, goals: Array.from({ length: 2_000 }, (_, index) => ({
      id: 'g' + index, name: 'Schuldenvrij ' + index, cents: 0, assetIds: debts,
    })) },
  };
  const start = performance.now();
  const valid = validate(big);
  const elapsed = performance.now() - start;
  assert.equal(valid.notes.length, 40_000);
  assert.equal(valid.preferences.goals.length, 2_000);
  // The quadratic note check alone took seconds for this many notes.
  assert.ok(elapsed < 1_000, 'validatie duurde ' + Math.round(elapsed) + ' ms');
  assert.throws(() => validate({ ...big, notes: [...big.notes, { date: day(39_999), text: 'Dubbel' }] }), /ongeldig/);
});

test('een reeks historische standen voor één post wordt in één keer opgeslagen', () => {
  const data = fixture();
  const rows = [
    { date: '2023-12-31', cents: 700_000 },
    { date: '2024-12-31', cents: 800_000 },
    { date: '2025-12-31', cents: 900_000, contribution: 50_000 },
  ];
  const plan = planMeasurements(data, 'cash', rows, false, '2026-12-01');
  assert.deepEqual(plan.checks.map(check => check.status), ['new', 'new', 'new']);
  assert.equal(plan.checks[2].status === 'new' && plan.checks[2].contributionFrom, '2024-12-31');
  const next = addMeasurements(data, 'cash', rows, false, '2026-12-01');
  assert.deepEqual(history(next, 'cash').map(row => [row.date, row.cents]), [
    ['2023-12-31', 700_000], ['2024-12-31', 800_000], ['2025-12-31', 900_000], ['2026-01-31', 1_000_000],
  ]);
  assert.deepEqual(next.contributions, [{ assetId: 'cash', from: '2024-12-31', to: '2025-12-31', cents: 50_000 }]);
  // The order of the rows does not matter.
  assert.deepEqual(sortedLedger(addMeasurements(data, 'cash', [...rows].reverse(), false, '2026-12-01')), sortedLedger(next));
});

function sortedLedger(data: ReturnType<typeof fixture>) {
  const key = (row: object) => JSON.stringify(row);
  return { ...data, measurements: [...data.measurements].sort((a, b) => key(a).localeCompare(key(b))),
    contributions: [...data.contributions].sort((a, b) => key(a).localeCompare(key(b))) };
}

test('bestaande standen worden overgeslagen of overschreven, ongeldige regels gemeld', () => {
  const data = fixture();
  const rows = [
    { date: '2026-01-31', cents: 1_100_000 },
    { date: '2025-12-31', cents: 900_000 },
    { date: '2025-12-31', cents: 950_000 },
    { date: '2026-13-01', cents: 1 },
    { date: '2027-01-31', cents: 1 },
  ];
  const plan = planMeasurements(data, 'cash', rows, undefined, '2026-12-01');
  assert.deepEqual(plan.checks.map(check => check.status), ['skip', 'new', 'invalid', 'invalid', 'invalid']);
  assert.equal(plan.result, null);
  assert.deepEqual(plan.checks.flatMap(check => check.status === 'invalid' ? [check.error] : []),
    ['Deze datum komt vaker voor.', 'Ongeldige datum.', 'Deze datum ligt in de toekomst.']);
  assert.throws(() => addMeasurements(data, 'cash', rows, false, '2026-12-01'), /vaker voor/);

  const valid = rows.slice(0, 2);
  const skipped = addMeasurements(data, 'cash', valid, false, '2026-12-01');
  assert.equal(history(skipped, 'cash').find(row => row.date === '2026-01-31')?.cents, 1_000_000);
  const overwritten = planMeasurements(data, 'cash', valid, true, '2026-12-01');
  assert.deepEqual(overwritten.checks[0], { date: '2026-01-31', cents: 1_100_000, status: 'overwrite', existing: 1_000_000 });
  assert.equal(history(overwritten.result!, 'cash').find(row => row.date === '2026-01-31')?.cents, 1_100_000);
  assert.throws(() => addMeasurements(data, 'weg', valid, false, '2026-12-01'), /bestaat niet/);
});

test('bulkinvoer volgt de regels voor schulden en gesloten posten', () => {
  const debt = planMeasurements(fixture(), 'debt', [{ date: '2025-12-31', cents: -1 }, { date: '2024-12-31', cents: 350_000 }], false, '2026-12-01');
  assert.deepEqual(debt.checks.map(check => check.status), ['invalid', 'new']);
  assert.match(debt.checks[0].status === 'invalid' ? debt.checks[0].error : '', /positief/);

  const closed = closeAsset(fixture(), 'cash', '2026-03-31');
  const plan = planMeasurements(closed, 'cash', [
    { date: '2026-02-28', cents: 500_000 }, { date: '2026-03-31', cents: 1 }, { date: '2026-04-30', cents: 1 },
  ], true, '2026-12-01');
  assert.deepEqual(plan.checks.map(check => check.status), ['new', 'invalid', 'invalid']);
  assert.match(plan.checks[1].status === 'invalid' ? plan.checks[1].error : '', /gesloten/);
  const before = addMeasurements(closed, 'cash', [{ date: '2026-02-28', cents: 500_000 }], false, '2026-12-01');
  assert.deepEqual(history(before, 'cash').map(row => row.date), ['2026-01-31', '2026-02-28', '2026-03-31']);
});

test('bulkinvoer binnen een bestaande inlegperiode splitst die periode zoals een tussenmeting', () => {
  const data = applyRound(fixture(), '2026-04-30', [{ assetId: 'fund', cents: 800_000, contribution: 200_000 }]);
  // Without a contribution the original period stays intact.
  const unknown = addMeasurements(data, 'fund', [{ date: '2026-02-28', cents: 600_000 }], false, '2026-12-01');
  assert.deepEqual(unknown.contributions, data.contributions);

  const rows = [{ date: '2026-02-28', cents: 600_000, contribution: 50_000 }, { date: '2026-03-31', cents: 700_000, contribution: 100_000 }];
  const plan = planMeasurements(data, 'fund', rows, false, '2026-12-01');
  assert.deepEqual(plan.checks.map(check => check.status === 'new' && check.contributionFrom), ['2026-01-31', '2026-02-28']);
  const split = validate(plan.result);
  assert.deepEqual(split.contributions.filter(row => row.assetId === 'fund').sort((a, b) => a.from.localeCompare(b.from)), [
    { assetId: 'fund', from: '2026-01-31', to: '2026-02-28', cents: 50_000 },
    { assetId: 'fund', from: '2026-02-28', to: '2026-03-31', cents: 100_000 },
    { assetId: 'fund', from: '2026-03-31', to: '2026-04-30', cents: 50_000 },
  ]);

  const first = planMeasurements(data, 'fund', [{ date: '2025-12-31', cents: 1, contribution: 5 }], false, '2026-12-01');
  assert.match(first.checks[0].status === 'invalid' ? first.checks[0].error : '', /eerste stand/);
});

test('bulkinvoer verwijdert met inleg null de inleg die op een overschreven stand eindigt', () => {
  const data = applyRound(fixture(), '2026-02-28', [{ assetId: 'debt', cents: 299_000, contribution: 1_000 }]);
  // Without a contribution the existing period stays.
  assert.deepEqual(addMeasurements(data, 'debt', [{ date: '2026-02-28', cents: 299_000 }], true, '2026-12-01').contributions, data.contributions);

  const plan = planMeasurements(data, 'debt', [{ date: '2026-02-28', cents: 299_000, contribution: null }], true, '2026-12-01');
  assert.equal(plan.checks[0].status === 'overwrite' && plan.checks[0].removedContribution, 1_000);
  assert.deepEqual(validate(plan.result).contributions, []);
  assert.deepEqual(history(validate(plan.result), 'debt').map(row => [row.date, row.cents]), [['2026-01-31', 300_000], ['2026-02-28', 299_000]]);

  // A new balance has no contribution to remove, and an aggregate period cannot be removed from one date.
  const fresh = planMeasurements(data, 'debt', [{ date: '2026-03-31', cents: 298_000, contribution: null }], false, '2026-12-01');
  assert.equal(fresh.checks[0].status === 'new' && fresh.checks[0].removedContribution, undefined);
  const aggregate = applyRound(data, '2026-02-15', [{ assetId: 'debt', cents: 299_500 }]);
  const refused = planMeasurements(aggregate, 'debt', [{ date: '2026-02-28', cents: 299_000, contribution: null }], true, '2026-12-01');
  assert.match(refused.checks[0].status === 'invalid' ? refused.checks[0].error : '', /totale inleg vanaf/);
});

test('een nieuwe back-up vraagt een wachtwoord van minstens 12 tekens', async () => {
  assert.equal(minPasswordLength, 12);
  await assert.rejects(encrypt(fixture(), ''), /Kies een back-upwachtwoord/);
  await assert.rejects(encrypt(fixture(), 'kort12345'), /minstens 12 tekens/);
  await assert.rejects(encrypt(fixture(), '12345678901'), /minstens 12 tekens/);
  // Six emoji are twelve UTF-16 code units but only six characters.
  await assert.rejects(encrypt(fixture(), '🔑🔑🔑🔑🔑🔑'), /minstens 12 tekens/);
  const file = await encrypt(fixture(), '123456789012');
  assert.deepEqual(await decrypt(file, '123456789012'), fixture());
});

test('spaardoelen geven per veld een melding en noemen veld en doel bij opslaan', () => {
  const data = addAsset(addAsset(blank(), { id: 'cash', name: 'Spaarrekening', kind: 'savings' }, '2026-01-31', 100_000),
    { id: 'loan', name: 'Studieschuld', kind: 'debt' }, '2026-01-31', 50_000);
  const goal = { id: 'g', name: 'Buffer', amount: '5.000', assetIds: ['cash'] };
  assert.deepEqual(goalErrors(data.assets, goal), { name: undefined, amount: undefined, assetIds: undefined });
  assert.deepEqual(goalErrors(data.assets, { ...goal, name: ' ', amount: 'veel', assetIds: [] }), {
    name: 'Geef het spaardoel een naam.', amount: 'Vul een bedrag in, bijvoorbeeld 1.250,50.', assetIds: 'Kies minstens één post.',
  });
  assert.equal(goalErrors(data.assets, { ...goal, amount: '-1' }).amount, 'Vul een streefbedrag van € 0 of hoger in.');
  assert.equal(goalErrors(data.assets, { ...goal, amount: '0' }).amount, 'Een streefbedrag van € 0 kan alleen bij schulden of hypotheken.');
  assert.equal(goalErrors(data.assets, { ...goal, amount: '0', assetIds: ['loan'] }).amount, undefined);

  assert.deepEqual(readGoals(data.assets, [{ ...goal, name: ' Buffer ' }]), [{ id: 'g', name: 'Buffer', cents: 500_000, assetIds: ['cash'] }]);
  assert.throws(() => readGoals(data.assets, [goal, { ...goal, id: 'h', name: '' }]),
    { message: 'Controleer de naam van spaardoel 2. Geef het spaardoel een naam.' });
  assert.throws(() => readGoals(data.assets, [{ ...goal, amount: '0' }]),
    { message: 'Controleer het streefbedrag van spaardoel Buffer. Een streefbedrag van € 0 kan alleen bij schulden of hypotheken.' });
  assert.throws(() => readGoals(data.assets, [{ ...goal, assetIds: [] }]),
    { message: 'Controleer de meetellende posten van spaardoel Buffer. Kies minstens één post.' });
  // The first goal with an error is named, and within it the first field on screen.
  assert.throws(() => readGoals(data.assets, [{ ...goal, assetIds: [] }, { ...goal, id: 'h', name: '' }]),
    { message: 'Controleer de meetellende posten van spaardoel Buffer. Kies minstens één post.' });
  assert.throws(() => readGoals(data.assets, [{ ...goal, name: '', amount: 'veel', assetIds: [] }]),
    { message: 'Controleer de naam van spaardoel 1. Geef het spaardoel een naam.' });
});

test('het back-upformulier geeft per wachtwoordveld een melding', () => {
  const long = 'paard batterij nietje';
  assert.deepEqual(passwordErrors(long, long), { password: undefined, confirmation: undefined });
  assert.deepEqual(passwordErrors('', ''), { password: 'Kies een back-upwachtwoord.', confirmation: 'Herhaal je back-upwachtwoord.' });
  assert.equal(passwordErrors('kort', 'kort').password, 'Kies een back-upwachtwoord van minstens ' + minPasswordLength + ' tekens.');
  assert.equal(passwordErrors(long, long + '!').confirmation, 'De twee wachtwoorden komen niet overeen.');
  // The boundary counts characters, so an emoji is one character, as in encrypt.
  assert.ok(passwordErrors('a'.repeat(minPasswordLength - 1), '').password);
  assert.equal(passwordErrors('a'.repeat(minPasswordLength), '').password, undefined);
  assert.ok(passwordErrors('🔑'.repeat(minPasswordLength - 1), '').password);
  assert.equal(passwordErrors('🔑'.repeat(minPasswordLength), '').password, undefined);
});

test('wholeEuros laat ,00 weg bij hele euro’s en houdt centen', () => {
  assert.equal(wholeEuros(250_000_00), '€ 250.000');
  assert.equal(wholeEuros(-5_000_00), '€ -5.000');
  assert.equal(wholeEuros(1_234_50), '€ 1.234,50');
});
