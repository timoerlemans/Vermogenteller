import test from 'node:test';
import assert from 'node:assert/strict';
import { blank } from '../src/ledger/model.ts';
import { shouldOfferMigration } from '../src/legacy.ts';
import { sample } from './fixtures.ts';

test('overzetten wordt alleen aangeboden bij een lege server en een gevulde lokale administratie', () => {
  const local = { revision: 3, data: sample() };
  assert.equal(shouldOfferMigration(0, local, null), true);
  assert.equal(shouldOfferMigration(1, local, null), false);
  assert.equal(shouldOfferMigration(0, local, '2026-11-30'), false);
  assert.equal(shouldOfferMigration(0, null, null), false);
  assert.equal(shouldOfferMigration(0, { revision: 0, data: sample() }, null), false);
  assert.equal(shouldOfferMigration(0, { revision: 2, data: blank() }, null), false);
});
