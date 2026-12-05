import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPendingChoice, withoutAttempt, type Choices } from '../src/choices.ts';

const saved: Choices = { rhythm: 'month', chart: 'line', includeDebtReturn: true, milestoneStep: 10_000_00 };

test('een keuze wacht alleen als die afwijkt van de opgeslagen voorkeuren', () => {
  assert.equal(hasPendingChoice(saved, {}), false);
  assert.equal(hasPendingChoice(saved, { rhythm: 'month' }), false);
  assert.equal(hasPendingChoice(saved, { rhythm: 'week' }), true);
  assert.equal(hasPendingChoice(saved, { chart: 'line', includeDebtReturn: false }), true);
});

test('na een mislukte opslag blijven keuzes die tijdens het opslaan zijn gemaakt staan', () => {
  assert.deepEqual(withoutAttempt({ rhythm: 'week' }, { rhythm: 'week' }), {});
  assert.deepEqual(withoutAttempt({ rhythm: 'week', chart: 'bar' }, { rhythm: 'week' }), { chart: 'bar' });
  // A newer value for the same choice was made during the save; it stays.
  assert.deepEqual(withoutAttempt({ rhythm: 'month' }, { rhythm: 'week' }), { rhythm: 'month' });
});
