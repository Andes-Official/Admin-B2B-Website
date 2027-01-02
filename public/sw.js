const CACHE_VERSION = 'andes-admin-pwa-v1';
const OFFLINE_URL = '/offline.html';
const MAX_ASSET_CACHE_ENTRIES = 80;
const PRECACHE_URLS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

async function trimAssetCache(cache) {
  try {
    const keys = await cache.keys();
    const assetKeys = keys.filter((req) => {
      try {
        return new URL(req.url).pathname.startsWith('/assets/');
      } catch {
        return false;
      }
    });
    if (assetKeys.length <= MAX_ASSET_CACHE_ENTRIES) return;
    const toDelete = assetKeys.slice(0, assetKeys.length - MAX_ASSET_CACHE_ENTRIES);
    await Promise.all(toDelete.map((req) => cache.delete(req)));
  } catch {
    // ignore cache trim errors
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION && key.startsWith('andes-admin-pwa-'))
            .map((key) => caches.delete(key)),
        ),
      ),
      caches.open(CACHE_VERSION).then(trimAssetCache),
      self.registration.navigationPreload
        ? self.registration.navigationPreload.enable().catch(() => {})
        : Promise.resolve(),
    ]).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function shouldBypass(url) {
  if (url.origin !== self.location.origin) return true;
  if (url.pathname === '/version.json') return true;
  if (url.pathname === '/sw.js') return true;
  if (url.pathname.startsWith('/__/auth/')) return true;
  if (url.pathname.startsWith('/api/')) return true;
  return false;
}

function isHashedAsset(pathname) {
  return pathname.startsWith('/assets/');
}

function isUnhashedStaticIcon(pathname) {
  return /^\/(pwa-.*\.png|apple-touch-icon\.png|favicon.*\.svg|andes-logo\.(?:png|svg))$/.test(pathname);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (shouldBypass(url)) return;

  // Network-first (with Navigation Preload) for HTML navigations so fresh deploys and auth stay current.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const preload = await event.preloadResponse;
          if (preload) return preload;
          return await fetch(req, { cache: 'no-store' });
        } catch {
          const cached = await caches.match(OFFLINE_URL);
          if (cached) return cached;
          return new Response("You're offline. Please reconnect and reload.", {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  // Cache-first for immutable content-hashed assets (with bounded LRU-ish trimming).
  if (isHashedAsset(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_VERSION)
              .then((cache) => cache.put(req, copy).then(() => trimAssetCache(cache)))
              .catch(() => {});
          }
          return res;
        });
      }),
    );
    return;
  }

  // Stale-while-revalidate for unhashed root icons/logos.
  if (isUnhashedStaticIcon(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkPromise;
      }),
    );
  }
});
