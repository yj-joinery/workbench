const CACHE = 'jobbook-__VERSION__';
const FILES = __FILES__;
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('jobbook-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
/* the kept copy opens at once, signal or not; a new version arrives as a whole new set of files, installed above */
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = e.request.mode === 'navigate' ? 'index.html' : e.request;
    return (await cache.match(key, { ignoreSearch: true })) || fetch(e.request);
  })());
});
