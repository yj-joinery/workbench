const CACHE = 'jobbook-__VERSION__';
const FILES = __FILES__;
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('jobbook-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
/* newest copy when there is signal, the kept copy when there isn't */
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = e.request.mode === 'navigate' ? 'index.html' : e.request;
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(key, r.clone()); return r; });
    net.catch(() => {});
    try {
      const r = await Promise.race([net, new Promise((_, no) => setTimeout(no, 3000))]);
      if (r.ok) return r;
    } catch {}
    return (await cache.match(key, { ignoreSearch: true })) || net;
  })());
});
