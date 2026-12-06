import test from 'node:test';
import assert from 'node:assert/strict';
import { blank } from '../src/ledger.ts';
import { AccountChangedError, ConflictError, store } from '../src/storage.ts';

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function respond(status: number, body: unknown) {
  globalThis.fetch = async () => json(status, body);
}

test('een opslagconflict wordt herkenbaar gemeld zodat de app de invoer kan bewaren', async () => {
  const original = globalThis.fetch;
  try {
    respond(409, { error: 'De administratie is gewijzigd.' });
    await assert.rejects(store(3, blank(), 'ann'), ConflictError);
    respond(409, { error: 'Ander account.', reason: 'account' });
    await assert.rejects(store(3, blank(), 'ann'), AccountChangedError);
    respond(500, { error: 'Opslaan is mislukt.' });
    await assert.rejects(store(3, blank(), 'ann'), error => !(error instanceof ConflictError) && error instanceof Error);
    respond(200, { revision: 4 });
    assert.equal((await store(3, blank(), 'ann')).revision, 4);
  } finally {
    globalThis.fetch = original;
  }
});
