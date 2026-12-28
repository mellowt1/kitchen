// Kitchen offline cache: the app shell, and the photos of the plates in a cache of their own. The data is kept by the page itself
// (localStorage), so this never caches the Worker's answer.
// The Pages workflow replaces CACHE with the commit on every publish. One cache is one
// version: it is filled once, at install, and the app's files are only ever served from it,
// so a page never gets files from two versions. A new version waits until an open page asks
// it to take over ('skip-waiting'); that page then reloads itself when nothing can be lost.
// The value here is only used locally (with &sw=1): after a change to the files, unregister
// the worker or change this name to see it.
const CACHE = 'kitchen-dev';
const FILES = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './logic.js',
  './plates.js',
  './fonts/hanken-grotesk.woff2',
  './fonts/source-serif-4.woff2',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
];
// The photos (6 MB) do not change with a version, so they are kept once instead of again with
// every publish. A changed photo needs a new name here.
const PLATES = 'kitchen_plates-3';
const PHOTO = /\/photos\/(wide\/)?[a-z0-9]+\.webp$/;

self.addEventListener('install', (e) => {
  // Every file is fetched with the cache name as a query, so neither the browser's cache nor
  // the GitHub Pages CDN can hand back the previous version of one of them. All or nothing:
  // if one file fails, this version is not installed and the one before stays.
  // No skipWaiting here: with a version already running, this one waits to be asked (below).
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f + '?' + CACHE, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('kitchen-') && k !== CACHE) || (k.startsWith('kitchen_plates-') && k !== PLATES)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  // A loaded page asks the new version to take over; it reloads itself once that is done.
  if (e.data && e.data.type === 'skip-waiting') self.skipWaiting();
});

async function photo(request) {
  const c = await caches.open(PLATES);
  const hit = await c.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await c.put(request, res.clone());
  return res;
}

// The app's own files: from this version's cache and from nowhere else, never refreshed in
// place (a refreshed file would sit next to older ones). Anything not in it goes to the network.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (PHOTO.test(url.pathname)) { e.respondWith(photo(e.request)); return; }
  e.respondWith(
    caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request))
  );
});
