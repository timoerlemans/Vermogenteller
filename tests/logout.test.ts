import test from 'node:test';
import assert from 'node:assert/strict';
import { behindAccess } from '../src/logout.ts';

test('uitloggen kan alleen buiten de lokale ontwikkelomgeving', () => {
  assert.equal(behindAccess('vermogenteller.example.workers.dev'), true);
  assert.equal(behindAccess('localhost'), false);
  assert.equal(behindAccess('127.0.0.1'), false);
  assert.equal(behindAccess('[::1]'), false);
});
