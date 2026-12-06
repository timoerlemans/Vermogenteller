// What the service worker (src/sw.ts) keeps and serves: only the app shell, never the API or anything else with data.
// Pure functions, so the tests can check them without a browser.

/** The prefix of the cache of each version of the shell. */
const shellPrefix = 'vermogenteller-shell-';

/** The cache of one version of the shell. */
export const shellCacheName = (version: string) => shellPrefix + version;

/**
 * The caches that go when a version activates: the caches of the offline version that kept the ledger in the browser
 * (vermogenteller:*), and older versions of the shell except the newest of them. A page still open on that version
 * can then fetch its lazily loaded screens until it reloads. Keys come in the order they were created.
 */
export function oldCaches(keys: string[], current: string) {
  const previous = keys.filter(key => key.startsWith(shellPrefix) && key !== current);
  return keys.filter(key => key.startsWith('vermogenteller:') || (previous.includes(key) && key !== previous.at(-1)));
}

/**
 * How the service worker handles a request. pass: it does nothing, so the browser goes to the network as without a
 * service worker; that is every API call, every request that is not a GET, everything outside the app, and every file
 * that is not part of the shell. navigate: a page, from the network, with the cached shell when there is no
 * connection. shell: one of the files of the shell (relative to the scope), from the cache when it is there.
 */
export function requestKind(request: { method: string; mode: string; url: string }, scope: string, files: readonly string[])
  : 'pass' | 'navigate' | 'shell' {
  if (request.method !== 'GET' || !request.url.startsWith(scope)) {
    return 'pass';
  }
  if (new URL(request.url).pathname.startsWith(new URL('api/', scope).pathname)) {
    return 'pass';
  }
  if (request.mode === 'navigate') {
    return 'navigate';
  }
  const file = request.url.slice(scope.length).split(/[?#]/)[0] || './';
  return files.includes(file) ? 'shell' : 'pass';
}

/**
 * Whether a response may go into the cache: only a plain 200 from the app itself. A redirect, such as the one to the
 * login page of Cloudflare Access after the session expired, or any error, never does.
 */
export const storable = (response: { status: number; type: string; redirected: boolean }) =>
  response.status === 200 && response.type === 'basic' && !response.redirected;

/** The files of the public folder that belong to the shell; the build adds its own JavaScript and CSS. */
export const publicShellFiles = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

/**
 * The files the service worker stores on install, relative to its scope: the page, the built files except the service
 * worker itself and source maps, and the public files.
 */
export function shellFiles(built: string[]) {
  const assets = built.filter(file => file !== 'sw.js' && file !== 'index.html' && !file.endsWith('.map')).sort();
  return ['./', ...assets, ...publicShellFiles];
}

/**
 * Whether the app shows that it was updated: only when this browser saw another version of the app before, so not on
 * the first visit, nor on a visit to the same version, nor in development, where the page has no version.
 */
export const wasUpdated = (previous: string | null, current: string | null) =>
  previous !== null && current !== null && previous !== current;
