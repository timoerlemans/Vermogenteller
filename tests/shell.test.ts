import test from 'node:test';
import assert from 'node:assert/strict';
import { oldCaches, requestKind as kindOf, shellCacheName, shellFiles, storable, wasUpdated } from '../src/shell/policy.ts';

const scope = 'https://geld.example.nl/';
const get = (url: string, mode = 'cors') => ({ method: 'GET', mode, url });
const files = shellFiles(['assets/index-abc.js']);
const requestKind = (request: Parameters<typeof kindOf>[0], at: string) => kindOf(request, at, files);

test('de API en alles wat geen GET van de app zelf is, laat de service worker met rust', () => {
  assert.equal(requestKind(get(scope + 'api/ledger'), scope), 'pass');
  assert.equal(requestKind(get(scope + 'api/ledger?x=1', 'navigate'), scope), 'pass');
  assert.equal(requestKind({ method: 'PUT', mode: 'cors', url: scope + 'api/ledger' }, scope), 'pass');
  assert.equal(requestKind({ method: 'POST', mode: 'cors', url: scope + 'assets/index.js' }, scope), 'pass');
  assert.equal(requestKind(get('https://andere.example.nl/assets/index.js'), scope), 'pass');
  // The login page of Access lives on another origin.
  assert.equal(requestKind(get('https://team.cloudflareaccess.com/cdn-cgi/access/login', 'navigate'), scope), 'pass');
});

test('een pagina komt van het netwerk, een bestand van de app uit de cache', () => {
  assert.equal(requestKind(get(scope, 'navigate'), scope), 'navigate');
  assert.equal(requestKind(get(scope + 'assets/index-abc.js'), scope), 'shell');
  assert.equal(requestKind(get(scope + 'icon-192.png', 'no-cors'), scope), 'shell');
  assert.equal(requestKind(get(scope + 'assets/index-abc.js?v=1'), scope), 'shell');
  assert.equal(requestKind(get(scope), scope), 'shell');
  // A file outside the shell goes to the network, also one whose name only starts like the API.
  assert.equal(requestKind(get(scope + 'assets/oud-123.js'), scope), 'pass');
  assert.equal(requestKind(get(scope + 'apiweergave.png'), scope), 'pass');
  assert.equal(requestKind(get(scope + 'apiweergave', 'navigate'), scope), 'navigate');
});

test('de API blijft buiten de cache als de app in een submap staat', () => {
  const nested = 'https://geld.example.nl/teller/';
  assert.equal(requestKind(get(nested + 'api/ledger'), nested), 'pass');
  assert.equal(requestKind(get(nested + 'assets/index-abc.js'), nested), 'shell');
  assert.equal(requestKind(get('https://geld.example.nl/api/ledger'), nested), 'pass');
});

test('alleen een gewone 200 van de app zelf mag in de cache, nooit een doorverwijzing naar de inlogpagina', () => {
  assert.equal(storable({ status: 200, type: 'basic', redirected: false }), true);
  assert.equal(storable({ status: 0, type: 'opaqueredirect', redirected: false }), false);
  assert.equal(storable({ status: 200, type: 'basic', redirected: true }), false);
  assert.equal(storable({ status: 200, type: 'opaque', redirected: false }), false);
  assert.equal(storable({ status: 200, type: 'cors', redirected: false }), false);
  assert.equal(storable({ status: 404, type: 'basic', redirected: false }), false);
  assert.equal(storable({ status: 206, type: 'basic', redirected: false }), false);
});

test('bij het activeren gaan de caches van de offline-versie en oudere versies weg, behalve de vorige', () => {
  const current = shellCacheName('c3');
  assert.equal(current, 'vermogenteller-shell-c3');
  const keys = ['vermogenteller:ledger', 'vermogenteller-shell-a1', 'iets-anders', 'vermogenteller-shell-b2', current];
  // The previous version stays, so a page still open on it can load its screens until it reloads.
  assert.deepEqual(oldCaches(keys, current), ['vermogenteller:ledger', 'vermogenteller-shell-a1']);
  assert.deepEqual(oldCaches([current, 'iets-anders'], current), []);
});

test('de shell bevat de pagina, de gebouwde bestanden en de iconen, maar niet de service worker of source maps', () => {
  assert.deepEqual(shellFiles(['sw.js', 'index.html', 'assets/b.js', 'assets/a.css', 'assets/b.js.map', 'manifest.webmanifest']).slice(0, 3),
    ['./', 'assets/a.css', 'assets/b.js']);
  const files = shellFiles(['assets/a.js']);
  assert.ok(files.includes('manifest.webmanifest') && files.includes('apple-touch-icon.png'));
  assert.equal(new Set(files).size, files.length);
});

test('"bijgewerkt" verschijnt alleen na een andere versie, niet bij de eerste installatie of in ontwikkeling', () => {
  assert.equal(wasUpdated('a1', 'b2'), true);
  assert.equal(wasUpdated(null, 'b2'), false);
  assert.equal(wasUpdated('b2', 'b2'), false);
  assert.equal(wasUpdated('a1', null), false);
});
