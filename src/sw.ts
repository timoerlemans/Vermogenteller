// The service worker: it keeps the app shell (the page, its JavaScript and CSS, the manifest and the icons), so the app
// starts from the cache and opens without a connection. The ledger itself stays on the server: API calls pass by.
import { oldCaches, requestKind, shellCacheName, storable } from './shell/policy.ts';
import type { ShellManifest, WorkerScope } from './types/serviceWorker.ts';

const worker = self as unknown as WorkerScope;
// The build (scripts/shellPlugin.ts) defines the version and files of the shell of that build.
declare const __VERMOGENTELLER_SHELL__: ShellManifest;
const manifest = __VERMOGENTELLER_SHELL__;
const cacheName = shellCacheName(manifest.version);
const scope = worker.registration.scope;

/** Stores every file of the shell; one that does not come back as a plain 200, such as a login page, fails the install. */
async function precache() {
  const cache = await caches.open(cacheName);
  await Promise.all(manifest.files.map(async file => {
    const url = new URL(file, scope).href;
    const response = await fetch(url, { cache: 'reload', credentials: 'same-origin', redirect: 'manual' });
    if (!storable(response)) {
      throw new Error(`${file} kon niet worden opgeslagen (${response.status}).`);
    }
    await cache.put(url, response);
  }));
}

// The new shell takes over at once: a page always comes from the network when there is one, so an open window keeps
// working, and it offers to reload when the version of its page differs (src/serviceWorker.ts).
worker.addEventListener('install', event => event.waitUntil(precache().then(() => worker.skipWaiting())));

worker.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of oldCaches(await caches.keys(), cacheName)) {
    await caches.delete(key);
  }
  await worker.clients.claim();
})()));

worker.addEventListener('fetch', event => {
  const kind = requestKind(event.request, scope, manifest.files);
  if (kind === 'navigate') {
    event.respondWith(fetch(event.request).catch(async () => await caches.match(scope, { cacheName }) ?? Response.error()));
  } else if (kind === 'shell') {
    // Any version of the shell: a page of the previous version still finds its files there.
    event.respondWith(caches.match(event.request).then(hit => hit ?? fetch(event.request)));
  }
});

// The app asks the version of the shell, to see whether the page it shows is still the newest.
worker.addEventListener('message', event => {
  if (event.data === 'version') {
    event.ports[0]?.postMessage(manifest.version);
  }
});
