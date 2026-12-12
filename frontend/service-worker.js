// Offline cache for the app shell. Static files are served from the cache and refreshed in the
// background (stale-while-revalidate); /api is never cached, so data is always fresh.
// Bump CACHE when the file list changes.
const CACHE = 'sport-app-shell-v1';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/fonts.css',
  'css/tokens.css',
  'css/themes/warm-paper.css',
  'css/base.css',
  'css/layout.css',
  'css/components.css',
  'js/app.js',
  'js/router.js',
  'js/state.js',
  'js/api.js',
  'js/config.js',
  'assets/fonts/inter-latin.woff2',
  'assets/fonts/fraunces-latin.woff2',
  'assets/svg/muscle-map.svg',
  'assets/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      const fresh = fetch(event.request)
        .then((res) => { if (res.ok) cache.put(event.request, res.clone()); return res; })
        .catch(() => cached);
      return cached ?? fresh;
    }),
  );
});
