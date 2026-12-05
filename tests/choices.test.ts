import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutAttempt } from '../src/choices.ts';

test('na een opslag blijven keuzes die tijdens het opslaan zijn gemaakt staan', () => {
  assert.deepEqual(withoutAttempt({ rhythm: 'week' }, { rhythm: 'week' }), {});
  assert.deepEqual(withoutAttempt({ rhythm: 'week', chart: 'bar' }, { rhythm: 'week' }), { chart: 'bar' });
  // A newer value for the same choice was made during the save; it stays.
  assert.deepEqual(withoutAttempt({ rhythm: 'month' }, { rhythm: 'week' }), { rhythm: 'month' });
});
