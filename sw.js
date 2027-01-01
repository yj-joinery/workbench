const CACHE = 'jobbook-a6d534cc071d';
const FILES = ["./", "app.js", "config.js", "fonts.css", "fonts/barlow-extra-400-normal.woff2", "fonts/barlow-extra-500-normal.woff2", "fonts/barlow-extra-600-normal.woff2", "fonts/barlow-latin-400-normal.woff2", "fonts/barlow-latin-500-normal.woff2", "fonts/barlow-latin-600-normal.woff2", "fonts/barlow-latin-ext-400-normal.woff2", "fonts/barlow-latin-ext-500-normal.woff2", "fonts/barlow-latin-ext-600-normal.woff2", "fonts/barlow-semi-condensed-extra-600-normal.woff2", "fonts/barlow-semi-condensed-extra-700-normal.woff2", "fonts/barlow-semi-condensed-latin-600-normal.woff2", "fonts/barlow-semi-condensed-latin-700-normal.woff2", "fonts/barlow-semi-condensed-latin-ext-600-normal.woff2", "fonts/barlow-semi-condensed-latin-ext-700-normal.woff2", "fonts/frank-ruhl-libre-extra-500-normal.woff2", "fonts/frank-ruhl-libre-extra-700-normal.woff2", "fonts/frank-ruhl-libre-hebrew-500-normal.woff2", "fonts/frank-ruhl-libre-hebrew-700-normal.woff2", "fonts/frank-ruhl-libre-latin-500-normal.woff2", "fonts/frank-ruhl-libre-latin-700-normal.woff2", "fonts/frank-ruhl-libre-latin-ext-500-normal.woff2", "fonts/frank-ruhl-libre-latin-ext-700-normal.woff2", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "index.html", "manifest.webmanifest", "web.css"];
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
