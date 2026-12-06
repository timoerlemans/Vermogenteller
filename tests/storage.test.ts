import test from 'node:test';
import assert from 'node:assert/strict';
import { blank } from '../src/ledger/model.ts';
import { AccountChangedError, ConflictError, load, SessionExpiredError, store } from '../src/storage.ts';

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

test('een geldig antwoord wordt geaccepteerd en een afwijkend succesvol antwoord duidelijk gemeld', async () => {
  const original = globalThis.fetch;
  const unexpected = /De server gaf een onverwacht antwoord\./;
  try {
    respond(200, { revision: 2, data: blank(), email: 'ann@example.nl', ledger: 'ann' });
    assert.deepEqual(await load(), { revision: 2, data: blank(), email: 'ann@example.nl', ledger: 'ann' });
    for (const body of [{ revision: 2, data: blank(), email: 'ann@example.nl' }, { revision: -1, data: blank(), email: 'a', ledger: 'ann' },
      { revision: 2, data: { ...blank(), assets: 'kapot' }, email: 'a', ledger: 'ann' }, null]) {
      respond(200, body);
      await assert.rejects(load(), unexpected);
    }
    for (const body of [{}, { revision: 1.5 }, { revision: '4' }]) {
      respond(200, body);
      await assert.rejects(store(3, blank(), 'ann'), unexpected);
    }
    globalThis.fetch = async () => new Response('{', { status: 200, headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(load(), unexpected);
    // A refusal without a readable message still gets a Dutch one.
    respond(500, { fout: 'x' });
    await assert.rejects(store(3, blank(), 'ann'), /^Error: Opslaan is mislukt\./);
    respond(409, { error: 'Elders gewijzigd.', reason: 'iets nieuws' });
    await assert.rejects(store(3, blank(), 'ann'), error => error instanceof ConflictError && error.message === 'Elders gewijzigd.');
    respond(409, null);
    await assert.rejects(store(3, blank(), 'ann'), ConflictError);
    // The Access login page in place of the API is still an expired session.
    globalThis.fetch = async () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    await assert.rejects(load(), SessionExpiredError);
  } finally {
    globalThis.fetch = original;
  }
});
