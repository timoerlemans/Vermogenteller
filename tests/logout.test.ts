import test from 'node:test';
import assert from 'node:assert/strict';
import { canLogout } from '../src/logout.ts';

const live = { own: true, email: 'ann@example.nl', hostname: 'vermogenteller.example.workers.dev' };

test('uitloggen kan bij een eigen administratie van een ingelogde gebruiker achter Access', () => {
  assert.equal(canLogout(live), true);
});

test('uitloggen kan niet in de voorbeeldmodus, zonder e-mailadres of lokaal', () => {
  assert.equal(canLogout({ ...live, own: false }), false);
  assert.equal(canLogout({ ...live, email: '' }), false);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(canLogout({ ...live, hostname }), false);
  }
});
