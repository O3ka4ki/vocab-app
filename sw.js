const CACHE_NAME = 'vocab-master-v55';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/db.js',
  './js/srs.js',
  './js/engine.js',
  './js/swipe.js',
  './js/importer.js',
  './js/speech.js',
  './js/sync.js',
  './js/firebase-config.js',
  './manifest.json',
  './samples/sample_words.csv',
  './samples/kin_no_phrase.csv'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.map((k) => {
        if (k !== CACHE_NAME) return caches.delete(k);
      })
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  // ネットワークファースト: オンライン時は常に最新版を取得し、キャッシュも最新化（オフライン時はキャッシュ利用）
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((response) => {
        if (response && (response.status === 200 || response.type === 'opaque')) {
          const resClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, resClone));
        }
        return response;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

