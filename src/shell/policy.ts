// What the service worker (src/sw.ts) keeps and serves: only the app shell, never the API or anything else with data.
// Pure functions, so the tests can check them without a browser.

/** The prefix of the cache of each version of the shell. */
const shellPrefix = 'vermogenteller-shell-';

/** The cache of one version of the shell. */
export const shellCacheName = (version: string) => shellPrefix + version;

/**
 * Whether a cache may go: an older version of the shell, or a cache of the offline version that kept the ledger in
 * the browser (vermogenteller:*), so its users move over cleanly.
 */
export const isOldCache = (key: string, current: string) =>
  key.startsWith('vermogenteller:') || (key.startsWith(shellPrefix) && key !== current);

/**
 * How the service worker handles a request. pass: it does nothing, so the browser goes to the network as without a
 * service worker; that is every API call, every request that is not a GET, and everything outside the app.
 * navigate: a page, from the network, with the cached shell when there is no connection. shell: a file of the shell,
 * from the cache when it is there.
 */
export function requestKind(request: { method: string; mode: string; url: string }, scope: string): 'pass' | 'navigate' | 'shell' {
  if (request.method !== 'GET' || !request.url.startsWith(scope)) {
    return 'pass';
  }
  if (new URL(request.url).pathname.startsWith(new URL('api/', scope).pathname)) {
    return 'pass';
  }
  return request.mode === 'navigate' ? 'navigate' : 'shell';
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
