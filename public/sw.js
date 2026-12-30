self.addEventListener('install', event => event.waitUntil((async () => {
  await caches.open('brain-quest-v1')
  await self.skipWaiting()
})()))
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys()
  await Promise.all(keys.filter(key => key !== 'brain-quest-v1').map(key => caches.delete(key)))
  await self.clients.claim()
})()))
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  event.respondWith((async () => {
    const cache = await caches.open('brain-quest-v1')
    try {
      const response = await fetch(event.request)
      if (response.ok && new URL(event.request.url).origin === self.location.origin) {
        await cache.put(event.request, response.clone())
      }
      return response
    } catch {
      const cached = await cache.match(event.request)
      if (cached) return cached
      if (event.request.mode === 'navigate') {
        const scope = new URL(self.registration.scope)
        return (await cache.match(scope.href)) || (await cache.match(new URL('index.html', scope).href))
      }
      return Response.error()
    }
  })())
})
