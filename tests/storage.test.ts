import test from 'node:test';
import assert from 'node:assert/strict';
import { blank } from '../src/ledger.ts';
import { ConflictError, store, storeOrReload } from '../src/storage.ts';
import type { Stored } from '../src/ledger.ts';

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function respond(status: number, body: unknown) {
  globalThis.fetch = async () => json(status, body);
}

/** Answers each request with the next response in the list. */
function respondInTurn(...responses: (() => Response)[]) {
  let call = 0;
  globalThis.fetch = async () => responses[call++]();
}

test('een opslagconflict wordt herkenbaar gemeld zodat de app de invoer kan bewaren', async () => {
  const original = globalThis.fetch;
  try {
    respond(409, { error: 'De administratie is gewijzigd.' });
    await assert.rejects(store(3, blank()), ConflictError);
    respond(500, { error: 'Opslaan is mislukt.' });
    await assert.rejects(store(3, blank()), error => !(error instanceof ConflictError) && error instanceof Error);
    respond(200, { revision: 4 });
    assert.equal((await store(3, blank())).revision, 4);
  } finally {
    globalThis.fetch = original;
  }
});

test('na een opslagconflict wordt de nieuwste versie geladen en blijft de invoer staan', async () => {
  const original = globalThis.fetch;
  try {
    const latest = { ...blank(), notes: [{ date: '2026-12-01', text: 'Elders gewijzigd.' }] };
    respondInTurn(() => json(409, { error: 'De administratie is gewijzigd.' }), () => json(200, { revision: 7, data: latest, email: 'ann@example.nl' }));
    const reloaded: Stored[] = [];
    await assert.rejects(storeOrReload(3, blank(), stored => reloaded.push(stored)), /De nieuwste versie is geladen en je invoer staat er nog/);
    assert.deepEqual(reloaded, [{ revision: 7, data: latest }]);
  } finally {
    globalThis.fetch = original;
  }
});

test('mislukt het laden na een opslagconflict, dan blijft het een conflictmelding', async () => {
  const original = globalThis.fetch;
  try {
    respondInTurn(() => json(409, { error: 'De administratie is gewijzigd.' }), () => json(500, { error: 'Laden is mislukt.' }));
    const reloaded: Stored[] = [];
    await assert.rejects(storeOrReload(3, blank(), stored => reloaded.push(stored)), /de nieuwste versie kon niet worden geladen/);
    assert.deepEqual(reloaded, []);
  } finally {
    globalThis.fetch = original;
  }
});

test('zonder conflict slaat storeOrReload gewoon op', async () => {
  const original = globalThis.fetch;
  try {
    respond(200, { revision: 4 });
    const reloaded: Stored[] = [];
    assert.equal((await storeOrReload(3, blank(), stored => reloaded.push(stored))).revision, 4);
    assert.deepEqual(reloaded, []);
  } finally {
    globalThis.fetch = original;
  }
});
