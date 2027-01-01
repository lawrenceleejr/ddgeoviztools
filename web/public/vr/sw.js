// Offline copy. Files whose name changes with what is in them come from it at once. For
// the rest the network wins when it answers within 4 s, so a new deployment is never hidden
// behind an old cache; otherwise the last good copy is used, and for half a minute nobody
// waits again. Conference Wi-Fi is the reason this exists.
//
// This only adds what is missing. The page replaces the files of an old version, all at
// once when it has those of a new one (saveOffline in main.js).
const CACHE = 'maia-vr-1';
const LASTING = /\/assets\/|\/detector\.bin\?v=|\.woff2$/; // also in main.js
const WAIT = 4000; // ms
const DOWN = 30000;
let down = 0; // until when the network counts as gone

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // `?kiosk`, `?tour` and the rest are the same page.
    const saved = await cache.match(request, { ignoreVary: true, ignoreSearch: request.mode === 'navigate' });
    if (saved && (LASTING.test(request.url) || Date.now() < down)) return saved;
    const fresh = fetch(request).then((r) => {
      if (r.type === 'opaqueredirect') return r; // the site has moved: follow it
      // A page without its script would be worse than none.
      if (r.status === 200 && !saved && !/(\/|\.html)$/.test(pathname)) cache.put(request, r.clone()).catch(() => {});
      return r.ok ? r : saved ?? r; // a failing server must not beat a good copy
    });
    if (!saved) return fresh;
    let timer;
    const late = new Promise((done) => { timer = setTimeout(() => { down = Date.now() + DOWN; done(saved); }, WAIT); });
    return Promise.race([fresh.catch(() => saved).finally(() => clearTimeout(timer)), late]);
  })());
});
