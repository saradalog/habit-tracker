const CACHE_NAME = 'habit-tracker-shell-v4';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=4',
  './app.js?v=4',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL_ASSETS.map((asset) =>
            fetch(asset, { cache: 'no-store' })
              .then((res) => (res && res.ok ? cache.put(asset, res) : null))
              .catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // GAS APIなど外部オリジンはキャッシュせず常にネットワークへ
  if (url.origin !== self.location.origin) {
    return;
  }

  // 同一オリジンの静的アセット: Network-First（オンライン時は no-store で最新取得）
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const networkRes = await fetch(req, { cache: 'no-store' });
        if (networkRes && networkRes.ok && networkRes.type === 'basic') {
          cache.put(req, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      } catch (_err) {
        const cached =
          (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
        if (cached) return cached;
        throw _err;
      }
    })
  );
});
