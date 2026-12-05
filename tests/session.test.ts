import test from 'node:test';
import assert from 'node:assert/strict';
import { load, SessionExpiredError } from '../src/storage.ts';
import { loadFailure } from '../src/loadFailure.ts';

function respond(status: number, body: string, type = 'application/json') {
  globalThis.fetch = async () => new Response(body, { status, headers: { 'Content-Type': type } });
}

test('een verlopen sessie is te onderscheiden van een gewone laadfout', async () => {
  const original = globalThis.fetch;
  try {
    respond(401, '{}');
    await assert.rejects(load(), SessionExpiredError);
    respond(403, 'Forbidden', 'text/html');
    await assert.rejects(load(), SessionExpiredError);
    respond(200, '<html>Inloggen</html>', 'text/html');
    await assert.rejects(load(), SessionExpiredError);
    respond(502, 'Bad gateway', 'text/plain');
    await assert.rejects(load(), error => error instanceof Error && !(error instanceof SessionExpiredError));
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(load(), error => error instanceof Error && !(error instanceof SessionExpiredError));
  } finally {
    globalThis.fetch = original;
  }
});

test('een laadfout zegt of opnieuw inloggen of opnieuw proberen de uitweg is', () => {
  assert.deepEqual(loadFailure(new SessionExpiredError()), { message: 'Je sessie is verlopen.', sessionExpired: true });
  assert.deepEqual(loadFailure(new Error('Geen verbinding.')), { message: 'Geen verbinding.', sessionExpired: false });
  assert.deepEqual(loadFailure('onbekend'), { message: 'Er is iets misgegaan.', sessionExpired: false });
});
