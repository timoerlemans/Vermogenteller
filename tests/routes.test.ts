import test from 'node:test';
import assert from 'node:assert/strict';
import { mayLeave, needsOwnLedger, pageTitle, routeFromHash, routeTitle } from '../src/routes.ts';

test('de hash bepaalt het scherm, met het overzicht als terugval', () => {
  assert.equal(routeFromHash('#bijwerken'), 'bijwerken');
  assert.equal(routeFromHash('#instellingen'), 'instellingen');
  assert.equal(routeFromHash(''), 'overzicht');
  assert.equal(routeFromHash('#onbekend'), 'overzicht');
  assert.equal(routeTitle('bezittingen'), 'Bezittingen');
});

test('weggaan van een scherm vraagt alleen om bevestiging als het scherm echt wisselt', () => {
  let asked = 0;
  const refuse = () => { asked++; return false; };
  assert.equal(mayLeave('bijwerken', 'bijwerken', refuse), true);
  assert.equal(asked, 0);
  assert.equal(mayLeave('bijwerken', 'overzicht', refuse), false);
  assert.equal(asked, 1);
  assert.equal(mayLeave('bijwerken', 'overzicht', () => true), true);
});

test('de vraag om te mogen weggaan krijgt het doel mee', () => {
  const targets: string[] = [];
  mayLeave('overzicht', 'instellingen', next => { targets.push(next); return true; });
  assert.deepEqual(targets, ['instellingen']);
});

test('alleen bijwerken en instellingen vragen een eigen administratie', () => {
  assert.equal(needsOwnLedger('bijwerken'), true);
  assert.equal(needsOwnLedger('instellingen'), true);
  assert.equal(needsOwnLedger('overzicht'), false);
  assert.equal(needsOwnLedger('bezittingen'), false);
});

test('de tabtitel noemt de pagina en de app', () => {
  assert.equal(pageTitle('bijwerken'), 'Bijwerken · Vermogenteller');
  assert.equal(pageTitle('overzicht'), 'Overzicht · Vermogenteller');
});
