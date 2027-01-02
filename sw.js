const CACHE = 'jobbook-d0b03bdf0b30';
const FILES = ["./", "app.js", "config.js", "fonts.css", "fonts/barlow-extra-400-normal.woff2", "fonts/barlow-extra-500-normal.woff2", "fonts/barlow-extra-600-normal.woff2", "fonts/barlow-latin-400-normal.woff2", "fonts/barlow-latin-500-normal.woff2", "fonts/barlow-latin-600-normal.woff2", "fonts/barlow-latin-ext-400-normal.woff2", "fonts/barlow-latin-ext-500-normal.woff2", "fonts/barlow-latin-ext-600-normal.woff2", "fonts/barlow-semi-condensed-extra-600-normal.woff2", "fonts/barlow-semi-condensed-extra-700-normal.woff2", "fonts/barlow-semi-condensed-latin-600-normal.woff2", "fonts/barlow-semi-condensed-latin-700-normal.woff2", "fonts/barlow-semi-condensed-latin-ext-600-normal.woff2", "fonts/barlow-semi-condensed-latin-ext-700-normal.woff2", "fonts/frank-ruhl-libre-extra-500-normal.woff2", "fonts/frank-ruhl-libre-extra-700-normal.woff2", "fonts/frank-ruhl-libre-hebrew-500-normal.woff2", "fonts/frank-ruhl-libre-hebrew-700-normal.woff2", "fonts/frank-ruhl-libre-latin-500-normal.woff2", "fonts/frank-ruhl-libre-latin-700-normal.woff2", "fonts/frank-ruhl-libre-latin-ext-500-normal.woff2", "fonts/frank-ruhl-libre-latin-ext-700-normal.woff2", "index.html", "logo-192.png", "logo-512.png", "logo-maskable-512.png", "manifest.webmanifest", "web.css"];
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

/* A notification from your Google script. It arrives with nothing in it, so the words are here */
let testUntil = 0;
self.addEventListener('message', e => { if (e.data === 'push-test') testUntil = Date.now() + 60000; });
self.addEventListener('push', e => {
  const test = Date.now() < testUntil;
  testUntil = 0;
  e.waitUntil(self.registration.showNotification('Workbench', {
    body: test ? 'Notifications are on.' : 'New bank payments to check.', icon: 'logo-192.png', tag: 'bank', renotify: true }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => {
    const open = all.find(c => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
