import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { unwrap } from '../src/domain/result.ts';
import { blank } from '../src/ledger/model.ts';
import { setLoan } from '../src/ledger/operations.ts';
import { api } from '../worker/api.ts';
import { authenticate } from '../worker/auth.ts';
import { memoryDatabase } from '../db/sqlite.ts';
import { sample, sorted } from './fixtures.ts';
import type { ApiEnv } from '../worker/types/env.ts';

const team = 'mijnteam.cloudflareaccess.com';
const aud = 'vermogenteller-aud';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: 'sleutel', alg: 'RS256' }] });

function token(claims: Record<string, unknown> = {}, expires: string | number = '1h', audience = aud) {
  return new SignJWT({ email: 'ann@example.nl', ...claims }).setProtectedHeader({ alg: 'RS256', kid: 'sleutel' })
    .setIssuer('https://' + team).setAudience(audience).setIssuedAt().setExpirationTime(expires).sign(privateKey);
}
function request(method: string, jwt?: string, body?: unknown, host = 'https://geld.example.nl') {
  return new Request(host + '/api/ledger', {
    method, headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {}, body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const env = (extra: Partial<ApiEnv> = {}): ApiEnv => ({
  DB: memoryDatabase(), SAVE_LIMITER: { limit: async () => ({ success: true }) }, ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ...extra,
});
/** The id of the ledger of the user behind this token, as the app reads it when it loads. */
async function ledgerOf(settings: ApiEnv, jwt: string): Promise<string> {
  return (await (await api(request('GET', jwt), settings, keys)).json()).ledger;
}

test('alleen een geldige Access-token levert een gebruiker op', async () => {
  const settings = env();
  assert.equal(await authenticate(request('GET', await token()), settings, keys), 'ann@example.nl');
  assert.equal(await authenticate(request('GET'), settings, keys), null);
  assert.equal(await authenticate(request('GET', await token({}, '1h', 'ander')), settings, keys), null);
  assert.equal(await authenticate(request('GET', await token({}, Math.floor(Date.now() / 1000) - 60)), settings, keys), null);
  assert.equal(await authenticate(request('GET', await token({ email: undefined })), settings, keys), null);
  assert.equal(await authenticate(request('GET', await token()), env({ ACCESS_AUD: '' }), keys), null);
});

test('de ontwikkelgebruiker geldt alleen op localhost en zonder ACCESS_AUD', async () => {
  const local = (host = 'http://localhost:8787') => request('GET', undefined, undefined, host);
  const settings = env({ DEV_USER_EMAIL: 'dev@example.nl', ACCESS_AUD: '' });
  assert.equal(await authenticate(local(), settings, keys), 'dev@example.nl');
  assert.equal(await authenticate(local('http://127.0.0.1:8787'), settings, keys), 'dev@example.nl');
  assert.equal(await authenticate(request('GET'), settings, keys), null);
  assert.equal(await authenticate(local('http://192.168.1.20:8787'), settings, keys), null);
});

test('een vervalste Host-header omzeilt Access niet met de productieconfiguratie', async () => {
  const settings = env({ DEV_USER_EMAIL: 'dev@example.nl' });
  // A client on the network sends Host: localhost to a dev server that listens on 0.0.0.0.
  assert.equal(await authenticate(request('GET', undefined, undefined, 'http://localhost:8787'), settings, keys), null);
  assert.equal(await authenticate(request('GET', undefined, undefined, 'http://127.0.0.1:8787'), settings, keys), null);
  assert.equal((await api(request('GET', undefined, undefined, 'http://localhost:8787'), settings, keys)).status, 401);
  assert.equal(await authenticate(request('GET', await token(), undefined, 'http://localhost:8787'), settings, keys), 'ann@example.nl');
});

test('de API laadt en bewaart de administratie van de ingelogde gebruiker', async () => {
  const settings = env();
  const jwt = await token();
  const empty = await api(request('GET', jwt), settings, keys);
  assert.equal(empty.status, 200);
  const { ledger, ...rest } = await empty.json();
  assert.deepEqual(rest, { revision: 0, data: blank(), email: 'ann@example.nl' });
  assert.match(ledger, /^[0-9a-f-]{36}$/);

  const saved = await api(request('PUT', jwt, { ledger, expected: 0, data: sample() }), settings, keys);
  assert.deepEqual([saved.status, await saved.json()], [200, { revision: 1 }]);
  const loaded = await (await api(request('GET', jwt), settings, keys)).json();
  assert.equal(loaded.revision, 1);
  assert.deepEqual(sorted(loaded.data), sorted(sample()));

  const other = await (await api(request('GET', await token({ email: 'bob@example.nl' })), settings, keys)).json();
  assert.deepEqual(other.data, blank());
});

test('de API bewaart rente en maandbedrag van een schuld', async () => {
  const settings = env();
  const jwt = await token();
  const debt = sample().assets.find(row => row.kind === 'debt' || row.kind === 'mortgage')!;
  const data = unwrap(setLoan(sample(), debt.id, { method: 'effective', debitDay: 15, terms: [{ from: '2026-01-01', rate: 2500, payment: 50_000 }] }));
  const saved = await api(request('PUT', jwt, { ledger: await ledgerOf(settings, jwt), expected: 0, data }), settings, keys);
  assert.equal(saved.status, 200);
  const loaded = await (await api(request('GET', jwt), settings, keys)).json();
  assert.deepEqual(loaded.data.assets.find((row: { id: string }) => row.id === debt.id).loan, data.assets.find(row => row.id === debt.id)!.loan);
});

test('de API weigert conflicten, ongeldige gegevens en onbekende verzoeken', async () => {
  const settings = env();
  const jwt = await token();
  const ledger = await ledgerOf(settings, jwt);
  await api(request('PUT', jwt, { ledger, expected: 0, data: sample() }), settings, keys);

  const conflict = await api(request('PUT', jwt, { ledger, expected: 0, data: blank() }), settings, keys);
  assert.equal(conflict.status, 409);
  assert.match((await conflict.json()).error, /gewijzigd/);
  const invalid = await api(request('PUT', jwt, { ledger, expected: 1, data: { ...blank(), assets: 'kapot' } }), settings, keys);
  assert.deepEqual([invalid.status, (await invalid.json()).error],
    [400, 'De administratie is ongeldig en is niet opgeslagen: de lijsten met posten, standen, inleg of de voorkeuren ontbreken.']);
  // The reason names the row that breaks a rule, so a client sees what to fix.
  const twice = sample();
  twice.measurements.push({ ...twice.measurements[0] });
  const duplicate = await api(request('PUT', jwt, { ledger, expected: 1, data: twice }), settings, keys);
  assert.match((await duplicate.json()).error, /heeft twee standen op \d{4}-\d{2}-\d{2}\.$/);
  for (const expected of [undefined, -1, 1.5, '1', 2 ** 53]) {
    const refused = await api(request('PUT', jwt, { ledger, expected, data: blank() }), settings, keys);
    assert.deepEqual([refused.status, (await refused.json()).error], [400, 'De revisie van de administratie ontbreekt.']);
  }
  // A body that is no object is a page from before ledger ids, and the save without a ledger is a broken ledger.
  for (const body of [null, {}]) {
    const outdated = await api(request('PUT', jwt, body), settings, keys);
    assert.deepEqual([outdated.status, (await outdated.json()).reason], [409, 'account']);
  }
  const missing = await api(request('PUT', jwt, { ledger, expected: 1 }), settings, keys);
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /^De administratie is ongeldig en is niet opgeslagen: /);
  assert.equal((await api(new Request('https://geld.example.nl/api/ledger', { method: 'PUT', body: '{', headers: { 'Cf-Access-Jwt-Assertion': jwt } }), settings, keys)).status, 400);
  assert.equal((await api(request('PUT', jwt, { ledger, expected: 1, data: { ...blank(), notes: [{ date: '2026-01-31', text: 'x'.repeat(1_000_001) }] } }), settings, keys)).status, 413);
  const multibyte = JSON.stringify({ ledger, expected: 1, data: { ...blank(), notes: [{ date: '2026-01-31', text: '€'.repeat(400_000) }] } });
  assert.ok(multibyte.length < 1_000_000);
  const streamed = new Request('https://geld.example.nl/api/ledger', {
    method: 'PUT', headers: { 'Cf-Access-Jwt-Assertion': jwt }, body: new Blob([multibyte]).stream(), duplex: 'half',
  } as RequestInit);
  assert.equal((await api(streamed, settings, keys)).status, 413);
  // A body without a known length is read only up to the limit: the rest is never pulled, and the ledger is kept.
  const chunk = new TextEncoder().encode('x'.repeat(65_536));
  function counted() {
    const body = { pulled: 0, cancelled: false, stream: null as unknown as ReadableStream<Uint8Array> };
    body.stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        // Ends at 5 MB, so code that reads everything fails this test instead of hanging.
        if (body.pulled >= 5_000_000) {
          controller.close();
          return;
        }
        body.pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        body.cancelled = true;
      },
    }, { highWaterMark: 0 });
    return body;
  }
  const put = (body: BodyInit, headers: Record<string, string> = {}) => api(new Request('https://geld.example.nl/api/ledger', {
    method: 'PUT', headers: { 'Cf-Access-Jwt-Assertion': jwt, ...headers }, body, duplex: 'half',
  } as RequestInit), settings, keys);
  const endless = counted();
  assert.equal((await put(endless.stream)).status, 413);
  assert.ok(endless.pulled <= 1_000_000 + 2 * chunk.byteLength, `${endless.pulled} bytes gelezen`);
  assert.equal(endless.cancelled, true);
  // Without a known length, one byte over the limit is refused and exactly the limit is read and saved.
  const exact = JSON.stringify({ ledger, expected: 1, data: blank() });
  const padded = exact.slice(0, -1) + ' '.repeat(1_000_000 - new TextEncoder().encode(exact).byteLength) + '}';
  assert.equal(new TextEncoder().encode(padded).byteLength, 1_000_000);
  assert.equal((await put(new Blob([padded.slice(0, -1) + ' }']).stream())).status, 413);
  const atLimit = await put(new Blob([padded]).stream());
  assert.deepEqual([atLimit.status, await atLimit.json()], [200, { revision: 2 }]);
  // A known length above the limit is refused before a single chunk is read.
  const announced = counted();
  assert.equal((await put(announced.stream, { 'Content-Length': '1000001' })).status, 413);
  assert.equal(announced.pulled, 0);
  // An upload that breaks off halfway is refused like invalid JSON.
  const broken = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(chunk);
      controller.error(new Error('verbinding verbroken'));
    },
  });
  assert.equal((await put(broken)).status, 400);
  assert.equal((await (await api(request('GET', jwt), settings, keys)).json()).revision, 2);
  assert.equal((await api(request('GET'), settings, keys)).status, 401);
  assert.equal((await api(request('DELETE', jwt), settings, keys)).status, 405);
  assert.equal((await api(new Request('https://geld.example.nl/api/iets'), settings, keys)).status, 404);
});

test('de API begrenst het aantal opslagen per gebruiker en slaat daarboven niets op', async () => {
  const counts = new Map<string, number>();
  const settings = env({ SAVE_LIMITER: { limit: async ({ key }) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { success: counts.get(key)! <= 1 };
  } } });
  const ann = await token();
  const bob = await token({ email: 'bob@example.nl' });
  const ledger = await ledgerOf(settings, ann);
  const save = (jwt: string, id: string, expected: number) => api(request('PUT', jwt, { ledger: id, expected, data: sample() }), settings, keys);
  assert.equal((await save(ann, ledger, 0)).status, 200);
  const refused = await save(ann, ledger, 1);
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).error, /Er is niets opgeslagen/);
  // Loading does not count, and another user has a limit of their own.
  assert.equal((await (await api(request('GET', ann), settings, keys)).json()).revision, 1);
  assert.equal((await save(bob, await ledgerOf(settings, bob), 0)).status, 200);
  assert.equal(counts.size, 2);
});

test('een opslag voor de administratie van een ander account wordt geweigerd, ook bij dezelfde revisie', async () => {
  const settings = env();
  const ann = await token();
  const bob = await token({ email: 'bob@example.nl' });
  const annLedger = await ledgerOf(settings, ann);
  const bobLedger = await ledgerOf(settings, bob);
  assert.notEqual(annLedger, bobLedger);
  await api(request('PUT', ann, { ledger: annLedger, expected: 0, data: sample() }), settings, keys);
  await api(request('PUT', bob, { ledger: bobLedger, expected: 0, data: blank() }), settings, keys);

  // A tab that loaded Ann's ledger is logged in as Bob now, with both ledgers at revision 1: the revision Ann's tab
  // expects matches Bob's, or does not.
  for (const expected of [1, 0]) {
    const refused = await api(request('PUT', bob, { ledger: annLedger, expected, data: blank() }), settings, keys);
    assert.equal(refused.status, 409);
    assert.deepEqual((await refused.json()).reason, 'account');
  }
  const missing = await api(request('PUT', bob, { expected: 1, data: blank() }), settings, keys);
  const missingBody = await missing.json();
  assert.deepEqual([missing.status, missingBody.reason], [409, 'account']);
  assert.match(missingBody.error, /verouderd/);
  // An invalid ledger for another account is refused for the account, before anything about its contents.
  const invalid = await api(request('PUT', bob, { ledger: annLedger, expected: 0, data: { assets: 'kapot' } }), settings, keys);
  assert.equal(invalid.status, 409);

  assert.equal((await (await api(request('GET', bob), settings, keys)).json()).revision, 1);
  const annNow = await (await api(request('GET', ann), settings, keys)).json();
  assert.equal(annNow.revision, 1);
  assert.deepEqual(sorted(annNow.data), sorted(sample()));
});
