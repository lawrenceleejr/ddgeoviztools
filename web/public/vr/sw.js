// Offline copy. The network always wins when it answers within 4 s, so a new
// deployment is never hidden behind an old cache; otherwise the last good copy
// is used. Conference Wi-Fi is the reason this exists.
const CACHE = 'maia-vr-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // `?kiosk`, `?tour` and the rest are the same page.
    const saved = await cache.match(request, { ignoreVary: true, ignoreSearch: request.mode === 'navigate' });
    const fresh = fetch(request).then((r) => {
      if (r.type === 'opaqueredirect') return r; // the site has moved: follow it
      if (r.status === 200) cache.put(request, r.clone()).catch(() => {});
      return r.ok ? r : saved ?? r; // a failing server must not beat a good copy
    });
    if (!saved) return fresh;
    fresh.catch(() => {});
    const late = new Promise((done) => setTimeout(() => done(saved), 4000));
    return Promise.race([fresh.catch(() => saved), late]);
  })());
});
