const CACHE_VERSION = 'v4';
const CACHE_PREFIX = 'tabflow-shell-';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const IMAGE_CACHE_PREFIX = 'tabflow-img-';
const IMAGE_CACHE_NAME = `${IMAGE_CACHE_PREFIX}${CACHE_VERSION}`;

const MAX_STATIC_ENTRIES = 160;
const MAX_IMAGE_ENTRIES = 80;

const PRECACHE_URLS = [
  '/',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png',
];

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    await Promise.all(keys.slice(0, excess).map((req) => cache.delete(req)));
  } catch {
    // Ignore cache trimming errors in restricted storage contexts.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })))
        )
      )
      .then(() => {
        // Only activate immediately on first install when no active worker controls tabs,
        // preventing mid-session chunk hash mismatches after a deploy.
        if (!self.registration.active) {
          return self.skipWaiting();
        }
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) ||
                (key.startsWith(IMAGE_CACHE_PREFIX) && key !== IMAGE_CACHE_NAME)
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
    return;
  }

  if (data.type === 'WARM_CACHE' && Array.isArray(data.urls)) {
    const safeUrls = data.urls
      .filter((u) => typeof u === 'string')
      .map((u) => {
        try {
          const parsed = new URL(u, self.location.origin);
          if (parsed.origin !== self.location.origin) return null;
          if (!parsed.pathname.startsWith('/_next/static/')) return null;
          return parsed.href;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .slice(0, 60);

    if (safeUrls.length === 0) return;

    event.waitUntil(
      caches.open(CACHE_NAME).then(async (cache) => {
        await Promise.allSettled(
          safeUrls.map(async (href) => {
            const existing = await cache.match(href);
            if (existing) return;
            const res = await fetch(href, { credentials: 'same-origin' });
            if (isCacheableResponse(res)) {
              await cache.put(href, res);
            }
          })
        );
        await trimCache(CACHE_NAME, MAX_STATIC_ENTRIES);
      })
    );
  }
});

function isCacheableResponse(response) {
  return Boolean(response && response.ok && response.type === 'basic');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept cross-origin requests (Firebase/Firestore/Auth/Google/CDNs), API routes, or SW itself.
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/') ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  const acceptHeader = request.headers.get('accept') || '';
  const isNavigation =
    request.mode === 'navigate' ||
    (request.destination === 'document' && acceptHeader.includes('text/html'));

  if (isNavigation) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const copy = response.clone();
            const cacheKey = url.pathname === '/' ? '/' : request;
            void caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const exact = await cache.match(request);
          if (exact) return exact;
          const shell = await cache.match('/');
          if (shell) return shell;
          return new Response('Offline', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        })
    );
    return;
  }

  if (url.pathname.startsWith('/_next/static/')) {
    // Content-hashed build assets: cache-first with LRU eviction.
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (isCacheableResponse(response)) {
          await cache.put(request, response.clone());
          event.waitUntil(trimCache(CACHE_NAME, MAX_STATIC_ENTRIES));
        }
        return response;
      })
    );
    return;
  }

  if (url.pathname.startsWith('/_next/image')) {
    // Optimized Next.js image responses: stale-while-revalidate in a dedicated bounded cache.
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then(async (response) => {
            if (isCacheableResponse(response)) {
              await cache.put(request, response.clone());
              await trimCache(IMAGE_CACHE_NAME, MAX_IMAGE_ENTRIES);
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const networkResponse = await networkPromise;
        return (
          networkResponse ||
          new Response('', { status: 504, statusText: 'Gateway Timeout' })
        );
      })
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    // Non-hashed static assets: stale-while-revalidate.
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (isCacheableResponse(response)) {
              void cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const networkResponse = await networkPromise;
        return (
          networkResponse ||
          new Response('', { status: 504, statusText: 'Gateway Timeout' })
        );
      })
    );
  }
});
