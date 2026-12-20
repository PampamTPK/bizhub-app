// Offline cache. Bump VERSION whenever files in www/ change.
const VERSION = 'bizhub-v1.0.2';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first (so updates arrive), fall back to cache when offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const fromCache = () => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'));
  e.respondWith(fetch(e.request).then((r) => {
    // Only cache real app files: never a redirect or an error page.
    if (r.ok && r.type === 'basic' && !r.redirected) {
      const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy));
      return r;
    }
    // Site down / unpublished (404 etc.): keep running from the cached copy.
    return fromCache().then((c) => c || r);
  }).catch(fromCache));
});
