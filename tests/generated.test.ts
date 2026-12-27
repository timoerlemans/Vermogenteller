import test from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { unwrap } from '../src/domain/result.ts';
import { isDate, nextMeasurement } from '../src/domain/dates.ts';
import { maxCents, parseCents } from '../src/domain/money.ts';
import { euros, inputCents } from '../src/format.ts';

// A failing property reports its seed and path. Replay that counterexample first with the name of that one test, since
// the path only fits the property that failed:
// FC_SEED=<seed> FC_PATH=<path> node --test --test-name-pattern='<test name>' tests/generated.test.ts
if (process.env.FC_SEED) {
  const seed = Number(process.env.FC_SEED);
  // fast-check would quietly pick a random seed for a typo, and replay something else.
  if (!Number.isInteger(seed)) {
    throw new Error(`FC_SEED moet een geheel getal zijn, niet ${process.env.FC_SEED}.`);
  }
  fc.configureGlobal({ seed, path: process.env.FC_PATH, endOnFailure: true });
}

const day = 24 * 60 * 60 * 1000;
// The amounts validCents accepts.
const cents = fc.integer({ min: -maxCents, max: maxCents });

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const iso = (year: number, month: number, date: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
// Any valid date, and dates at the end of a month, where months of different lengths and the turn of the year meet.
// The years end at 9998, since the measurement after December 9999 has a year of five digits, which no date accepts.
const anyDate = fc.date({ min: new Date('1000-01-01T00:00:00Z'), max: new Date('9998-12-31T00:00:00Z'), noInvalidDate: true })
  .map(date => date.toISOString().slice(0, 10));
// Century years test the leap year rules: 1900 and 2100 have no 29 February, 2000 has one.
const year = fc.oneof(fc.integer({ min: 1000, max: 9998 }), fc.constantFrom(1900, 2000, 2024, 2100));
const monthEnd = fc.record({ year, month: fc.integer({ min: 1, max: 12 }), back: fc.integer({ min: 0, max: 3 }) })
  .map(({ year, month, back }) => iso(year, month, daysIn(year, month) - back));
const dates = fc.oneof(anyDate, monthEnd);
const turns = [['2026-12-31'], ['2026-01-31'], ['2026-01-30'], ['2024-01-31'], ['2024-02-29'], ['2026-11-30'], ['1900-01-31'],
  ['2000-01-31'], ['2100-01-29']] as [string][];
// Dates are cheap to check, so more runs reach the rarer month ends.
const dateRuns = { numRuns: 1000, examples: turns };

test('een bedrag in centen komt via het invoerveld ongewijzigd terug', async () => {
  await fc.assert(fc.property(cents, value => {
    assert.equal(unwrap(parseCents(inputCents(value))), value);
  }), { examples: [[0], [1], [-1], [99], [100_000_000_000_000], [-100_000_000_000_000]] });
});

test('een bedrag buiten het bereik wordt geweigerd', () => {
  for (const value of [maxCents + 1, -maxCents - 1]) {
    assert.deepEqual(parseCents(inputCents(value)), { ok: false, error: { code: 'amountRange' } });
  }
});

test('een bedrag zoals de app het toont, wordt bij plakken als hetzelfde bedrag gelezen', async () => {
  // A fixed example, so a wrong format that parseCents happens to accept still fails.
  assert.equal(euros(-123_456_789).replace(/\s/g, ' '), '€ -1.234.567,89');
  await fc.assert(fc.property(cents, value => {
    assert.equal(unwrap(parseCents(euros(value))), value);
  }), { examples: [[0], [-1], [123_456_789], [-100_000_000_000_000]] });
});

test('de volgende maandelijkse peildatum is een geldige datum in de maand erna, op dezelfde dag of het maandeinde', async () => {
  await fc.assert(fc.property(dates, date => {
    const next = nextMeasurement(date, 'month');
    assert.ok(isDate(next), next);
    assert.ok(next > date);
    const [year, month, dayOfMonth] = date.split('-').map(Number);
    const [nextYear, nextMonth] = month === 12 ? [year + 1, 1] : [year, month + 1];
    assert.equal(next, iso(nextYear, nextMonth, Math.min(dayOfMonth, daysIn(nextYear, nextMonth))));
  }), dateRuns);
});

test('de volgende wekelijkse peildatum is een geldige datum precies zeven dagen later', async () => {
  await fc.assert(fc.property(dates, date => {
    const next = nextMeasurement(date, 'week');
    assert.ok(isDate(next), next);
    assert.equal(Date.parse(next) - Date.parse(date), 7 * day);
  }), dateRuns);
});
