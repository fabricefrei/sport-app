// Offline cache for the app shell. Static files come from the network first, so an update shows up
// on the next load; the cache is only used when the NAS cannot be reached. /api is never cached.
// Bump CACHE when the file list changes; the old cache is deleted on activate.
const CACHE = 'sport-app-shell-v21';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/fonts.css',
  'css/tokens.css',
  'css/themes/iris.css',
  'css/themes/tide.css',
  'css/themes/peony.css',
  'css/themes/mono.css',
  'css/themes/dark.css',
  'css/base.css',
  'css/layout.css',
  'css/components.css',
  'js/app.js',
  'js/keyboard.js',
  'js/router.js',
  'js/back-stack.js',
  'js/state.js',
  'js/api.js',
  'js/offline-sets.js',
  'assets/fonts/inter-latin.woff2',
  'assets/fonts/dm-sans-latin.woff2',
  'assets/fonts/bricolage-grotesque-latin.woff2',
  'assets/fonts/outfit-latin.woff2',
  'assets/fonts/figtree-latin.woff2',
  'assets/svg/muscle-map.svg',
  'assets/svg/muscle-map-female.svg',
  'assets/icons/icon.svg',
  'assets/icons/tabler.svg',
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
  // Exercise videos are fetched in byte ranges by the browser: a partial answer cannot be cached, so they skip this.
  if (url.pathname.startsWith('/assets/videos/')) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      try {
        const res = await fetch(event.request, { cache: 'no-cache' });
        if (res.ok) cache.put(event.request, res.clone());
        return res;
      } catch (err) {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        throw err;
      }
    }),
  );
});
