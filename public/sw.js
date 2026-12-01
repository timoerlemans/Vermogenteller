// Vermogenteller no longer works offline. This service worker replaces the old one,
// clears the offline caches, unregisters itself and reloads open windows.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) { if (key.startsWith('vermogenteller:')) { await caches.delete(key); } }
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: 'window' })) { client.navigate(client.url); }
  })());
});
