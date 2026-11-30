// Vermogenteller werkt niet meer offline. Deze service worker vervangt de oude,
// wist de offline-caches, schrijft zichzelf uit en laadt open vensters opnieuw.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('vermogenteller:')) await caches.delete(key)
    await self.registration.unregister()
    for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url)
  })())
})
