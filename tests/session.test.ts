import test from 'node:test';
import assert from 'node:assert/strict';
import { load, SessionExpiredError } from '../src/storage.ts';
import { loadFailure, startLoad } from '../src/loadFailure.ts';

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

test('opnieuw proberen wist de vorige laadfout en laadt maar één keer tegelijk', async () => {
  const running = { current: false };
  const steps: string[] = [];
  const record = {
    begin: () => steps.push('begin'),
    loaded: (value: string) => steps.push(`geladen: ${value}`),
    failed: (failure: { message: string }) => steps.push(`mislukt: ${failure.message}`),
    ended: () => steps.push('klaar'),
  };

  await startLoad(running, () => Promise.reject(new Error('Geen verbinding.')), record);
  assert.deepEqual(steps, ['begin', 'mislukt: Geen verbinding.', 'klaar']);
  assert.equal(running.current, false);

  steps.length = 0;
  let finish = (_value: string) => {};
  const first = startLoad(running, () => new Promise<string>(resolve => { finish = resolve; }), record);
  assert.equal(startLoad(running, async () => 'tweede', record), null);
  finish('administratie');
  await first;
  assert.deepEqual(steps, ['begin', 'geladen: administratie', 'klaar']);
  assert.equal(running.current, false);
});

test('een fout bij het verwerken van de geladen administratie geldt als laadfout', async () => {
  const running = { current: false };
  let failure: unknown = null;
  await startLoad(running, async () => 'administratie', {
    begin: () => {},
    loaded: () => { throw new Error('Kapot.'); },
    failed: result => { failure = result; },
    ended: () => {},
  });
  assert.deepEqual(failure, { message: 'Kapot.', sessionExpired: false });
  assert.equal(running.current, false);
});
