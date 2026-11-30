import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const output = new URL('../dist/', import.meta.url)
const files = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name !== 'sw.js')
  .map(entry => relative(fileURLToPath(output), join(entry.parentPath, entry.name)).split('\\').join('/'))
  .sort()
const hash = createHash('sha256')
for (const file of files) hash.update(file).update(await readFile(new URL(file, output)))
const version = hash.digest('hex').slice(0, 16)

await writeFile(new URL('sw.js', output), `const cacheName = 'vermogenteller:' + self.registration.scope + ':${version}';
const files = ${JSON.stringify(files)}.map(file => new URL(file, self.registration.scope).href);
const index = new URL('index.html', self.registration.scope).href;
// Let open pages finish using their current build before replacing its cache.
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(url => new Request(url, { cache: 'reload' })))));
});
self.addEventListener('activate', event => {
  const prefix = 'vermogenteller:' + self.registration.scope + ':';
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)))));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const navigation = event.request.mode === 'navigate' && event.request.url.startsWith(self.registration.scope);
  if (navigation) {
    event.respondWith((async () => {
      const fresh = await fetch(event.request, { cache: 'no-cache' }).catch(() => undefined);
      if (fresh?.ok) return fresh;
      const cache = await caches.open(cacheName);
      return await cache.match(index) || fresh || Response.error();
    })());
    return;
  }
  if (!files.includes(event.request.url)) return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    return await cache.match(event.request) || fetch(event.request);
  }));
});
`);
