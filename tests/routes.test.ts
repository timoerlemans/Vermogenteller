import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFromHash, routeTitle } from '../src/routes.ts';

test('de hash bepaalt het scherm, met het overzicht als terugval', () => {
  assert.equal(routeFromHash('#bijwerken'), 'bijwerken');
  assert.equal(routeFromHash('#instellingen'), 'instellingen');
  assert.equal(routeFromHash(''), 'overzicht');
  assert.equal(routeFromHash('#onbekend'), 'overzicht');
  assert.equal(routeTitle('bezittingen'), 'Bezittingen');
});
