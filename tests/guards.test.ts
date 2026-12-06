import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleExit, fallsBackToOverview } from '../src/guards.ts';

test('het voorbeeld verlaten mag meteen met een eigen administratie, na een vraag als die geladen is, en niet tijdens laden of na een laadfout', () => {
  assert.equal(exampleExit({ own: true, loading: false, failed: false }), 'allowed');
  assert.equal(exampleExit({ own: true, loading: true, failed: true }), 'allowed');
  assert.equal(exampleExit({ own: false, loading: false, failed: false }), 'ask');
  assert.equal(exampleExit({ own: false, loading: true, failed: false }), 'refused');
  assert.equal(exampleExit({ own: false, loading: false, failed: true }), 'refused');
});

test('een scherm dat een eigen administratie vraagt, valt in het voorbeeld terug op het overzicht, maar niet tijdens laden', () => {
  const example = { own: false, loading: false };
  assert.equal(fallsBackToOverview(example, 'bijwerken'), true);
  assert.equal(fallsBackToOverview(example, 'instellingen'), true);
  assert.equal(fallsBackToOverview(example, 'bezittingen'), false);
  assert.equal(fallsBackToOverview(example, 'overzicht'), false);
  assert.equal(fallsBackToOverview({ own: false, loading: true }, 'instellingen'), false);
  assert.equal(fallsBackToOverview({ own: true, loading: false }, 'instellingen'), false);
});
