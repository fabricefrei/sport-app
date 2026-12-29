// The app's files come from the phone, not over the network (2026-12-23: every file was asked for again each time, and a
// screen opened for the first time waited for three or four round trips to the NAS). The web image carries files.txt, one
// line "<sha256>  ./<path>" per file (frontend/Dockerfile). A start asks for that list once: when it changed, the changed
// files are fetched first and the app starts with them, so an update shows on the next start. If the list does not come
// in time, or there is no connection, the app starts with what is here; js/app-version.js then loads the page again once the
// update is here, and also looks when the app comes back to the front.
// All files of a start belong to one list, so old and new files never mix. /api is never kept.
// Without files.txt (development) every file comes from the network and the copy here is only for being offline.
const KEEP = 'sport-app-files'; // address?<sha256> -> file, and the two lists below
const NOW = '/files.txt?now'; // the list of the files in use
const NEXT = '/files.txt?next'; // complete and waiting for the next start
const OFFLINE = 'sport-app-files-dev'; // without files.txt
const LIST_WAIT_MS = 1000;
const UPDATE_WAIT_MS = 3000;
// Kept from the start. The still pictures of exercises come when they are first shown, videos never (they are read in pieces).
const CODE = /^\/((index\.html|version\.txt)$|js\/|css\/|pages\/|assets\/(fonts|icons|svg)\/)/;

const line = /^([0-9a-f]{64}) [ *]\.(\/.+)$/;
function readList(text) {
  const files = new Map();
  for (const row of text.trim().split('\n')) {
    const found = line.exec(row);
    if (!found) return null; // another answer than the list
    files.set(found[2], found[1]);
  }
  return files;
}
const keyOf = (path, hash) => `${encodeURI(path)}?${hash}`;
const sha256 = async (data) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((x) => x.toString(16).padStart(2, '0')).join('');

let lists = null; // the list in use, read once
async function currentList(cache) {
  lists ??= cache.match(NOW).then(async (kept) => (kept ? readList(await kept.text()) : null));
  return lists;
}

// Fetches a file and keeps it only when it is the one the list means.
async function fetchFile(cache, path, hash) {
  const res = await fetch(encodeURI(path), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  const copy = res.clone();
  if (await sha256(await copy.arrayBuffer()) === hash) await cache.put(keyOf(path, hash), res.clone());
  else throw new Error(`${path} is another version`);
  return res;
}

// Asks for the list; when it is new, gets every file that is not here yet and notes the list as the next one.
let updating = null;
let fetching = false; // the list is new and its files are on their way
function update() {
  updating ??= (async () => {
    const res = await fetch('files.txt', { cache: 'no-cache' });
    if (!res.ok && res.status !== 404) throw new Error(`files.txt: ${res.status}`); // the NAS is starting, for example
    const text = res.ok ? await res.text() : '';
    const files = readList(text);
    const cache = await caches.open(KEEP);
    if (!files) { // no list on this server: nothing kept here counts
      lists = Promise.resolve(null);
      await Promise.all([cache.delete(NOW), cache.delete(NEXT)]);
      return 'none';
    }
    const kept = await cache.match(NOW);
    if (kept && await kept.text() === text) { await cache.delete(NEXT); return 'same'; }
    fetching = true;
    const has = new Set((await cache.keys()).map((request) => new URL(request.url)).map((url) => url.pathname + url.search));
    await Promise.all([...files].filter(([path, hash]) => CODE.test(path) && !has.has(keyOf(path, hash)))
      .map(([path, hash]) => fetchFile(cache, path, hash)));
    await cache.put(NEXT, new Response(text));
    return 'new';
  })().finally(() => { updating = null; fetching = false; });
  return updating;
}

// The next list becomes the one in use, and files only the old one named are dropped.
async function takeNext(cache) {
  const next = await cache.match(NEXT);
  if (!next) return;
  const text = await next.text();
  await cache.put(NOW, new Response(text));
  await cache.delete(NEXT);
  const files = readList(text);
  lists = Promise.resolve(files);
  await caches.delete(OFFLINE);
  const wanted = new Set([...files].map(([path, hash]) => keyOf(path, hash)).concat(NOW));
  for (const request of await cache.keys()) {
    const url = new URL(request.url);
    if (!wanted.has(url.pathname + url.search)) await cache.delete(request);
  }
}

// A page asks which version is ready here (js/app-version.js): gets what changed first, then answers with the version.txt of
// the newest complete list; the page loads itself again to use it. null: not known, or no connection.
async function newestVersion() {
  await update();
  const cache = await caches.open(KEEP);
  const list = await cache.match(NEXT) ?? await cache.match(NOW);
  const hash = list && readList(await list.text())?.get('/version.txt');
  if (!hash) return null;
  return (await (await cache.match(keyOf('/version.txt', hash)) ?? await fetchFile(cache, '/version.txt', hash)).text()).trim();
}

self.addEventListener('message', (event) => {
  if (!event.data?.newest) return;
  event.waitUntil(newestVersion().catch(() => null).then((version) => event.ports[0].postMessage(version)));
});

self.addEventListener('install', (event) => {
  event.waitUntil(update().catch(() => { /* tried again at the next start */ }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('sport-app-shell-')).map((key) => caches.delete(key)))) // before 2026-12-23
    .then(() => self.clients.claim()));
});

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function start(event) {
  const cache = await caches.open(KEEP);
  const checked = update().catch(() => 'offline');
  event.waitUntil(checked);
  const answer = await Promise.race([checked, wait(LIST_WAIT_MS)]);
  if (!answer && fetching) await Promise.race([checked, wait(UPDATE_WAIT_MS)]);
  await takeNext(cache);
  return file('/index.html', event.request);
}

async function file(path, request) {
  const cache = await caches.open(KEEP);
  const hash = (await currentList(cache))?.get(path);
  if (!hash) return fromNetwork(request);
  const kept = await cache.match(keyOf(path, hash));
  if (kept) return kept;
  return fetchFile(cache, path, hash).catch(() => fromNetwork(request));
}

async function fromNetwork(request) {
  const cache = await caches.open(OFFLINE);
  try {
    const res = await fetch(request, request.mode === 'navigate' ? undefined : { cache: 'no-cache' });
    if (res.ok && res.type === 'basic') cache.put(request, res.clone());
    return res;
  } catch (error) {
    const kept = await cache.match(request);
    if (kept) return kept;
    throw error;
  }
}

const NOT_KEPT = /^\/(api\/|mcp$|files\.txt$|service-worker\.js$|manifest\.webmanifest$|assets\/videos\/)/;

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || NOT_KEPT.test(url.pathname)) return;
  if (event.request.mode === 'navigate') event.respondWith(start(event));
  else event.respondWith(file(decodeURI(url.pathname), event.request));
});
