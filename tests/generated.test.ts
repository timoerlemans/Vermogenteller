import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { euros, inputCents, isDate, nextMeasurement, parseCents } from '../src/ledger.ts';

// A failing property reports its seed and path. Replay that counterexample first with:
// FC_SEED=<seed> FC_PATH=<path> node --test --test-name-pattern='<test name>' tests/generated.test.ts
if (process.env.FC_SEED) {
  fc.configureGlobal({ seed: Number(process.env.FC_SEED), path: process.env.FC_PATH, endOnFailure: true });
}

const day = 24 * 60 * 60 * 1000;
// The amounts validCents accepts.
const cents = fc.integer({ min: -100_000_000_000_000, max: 100_000_000_000_000 });

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const iso = (year: number, month: number, date: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
// Any valid date, and dates at the end of a month, where months of different lengths and the turn of the year meet.
const anyDate = fc.date({ min: new Date('1000-01-01T00:00:00Z'), max: new Date('9998-12-31T00:00:00Z'), noInvalidDate: true })
  .map(date => date.toISOString().slice(0, 10));
const monthEnd = fc.record({ year: fc.integer({ min: 1000, max: 9998 }), month: fc.integer({ min: 1, max: 12 }), back: fc.integer({ min: 0, max: 3 }) })
  .map(({ year, month, back }) => iso(year, month, daysIn(year, month) - back));
const dates = fc.oneof(anyDate, monthEnd);
const turns = [['2026-12-31'], ['2026-01-31'], ['2024-01-31'], ['2024-02-29'], ['2026-11-30']] as [string][];

test('een bedrag in centen komt via het invoerveld ongewijzigd terug', () => {
  fc.assert(fc.property(cents, value => {
    assert.equal(parseCents(inputCents(value)), value);
  }), { examples: [[0], [1], [-1], [99], [100_000_000_000_000], [-100_000_000_000_000]] });
});

test('een bedrag zoals de app het toont, wordt bij plakken als hetzelfde bedrag gelezen', () => {
  fc.assert(fc.property(cents, value => {
    assert.equal(parseCents(euros(value)), value);
  }), { examples: [[0], [-1], [123_456_789], [-100_000_000_000_000]] });
});

test('de volgende maandelijkse peildatum is een geldige datum in de maand erna, op dezelfde dag of het maandeinde', () => {
  fc.assert(fc.property(dates, date => {
    const next = nextMeasurement(date, 'month');
    assert.ok(isDate(next), next);
    assert.ok(next > date);
    const [year, month, dayOfMonth] = date.split('-').map(Number);
    const [nextYear, nextMonth] = month === 12 ? [year + 1, 1] : [year, month + 1];
    assert.equal(next, iso(nextYear, nextMonth, Math.min(dayOfMonth, daysIn(nextYear, nextMonth))));
  }), { examples: turns });
});

test('de volgende wekelijkse peildatum is een geldige datum precies zeven dagen later', () => {
  fc.assert(fc.property(dates, date => {
    const next = nextMeasurement(date, 'week');
    assert.ok(isDate(next), next);
    assert.equal(Date.parse(next) - Date.parse(date), 7 * day);
  }), { examples: turns });
});
