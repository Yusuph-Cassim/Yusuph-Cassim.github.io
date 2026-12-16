// SukumaKete service worker. Built copies update 20261216085829 on every export so a
// new deploy installs a fresh worker and drops the previous cache.
//
// Strategy:
//  - navigations: network first, fall back to the cached app shell (offline)
//  - same-origin static assets and the CanvasKit CDN: cache first
//  - Supabase (any API/auth/Realtime host): always network, never cached
const CACHE = 'sukumakete-20261216085829';
const CORE = [
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/favicon.png',
];
// Big and optional: cached separately so a slow connection cannot stop the app
// shell from being cached.
const BOARD_RUNTIME = '/canvaskit/canvaskit.wasm';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(async (cache) => {
        await Promise.allSettled(
          CORE.map(async (url) => {
            const response = await fetch(url, { cache: 'reload' });
            if (response.ok) await cache.put(url, response);
          }),
        );
        try {
          const wasm = await fetch(BOARD_RUNTIME, { cache: 'reload' });
          if (wasm.ok) await cache.put(BOARD_RUNTIME, wasm);
        } catch {
          // The board runtime is fetched and cached on demand instead.
        }
      })
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept Supabase (auth, REST, Realtime, functions).
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('supabase.in')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => {
          return (
            (await caches.match('/index.html')) ||
            (await caches.match(request)) ||
            new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
          );
        }),
    );
    return;
  }

  const sameOrigin = url.origin === self.location.origin;
  const canvasKit = url.hostname === 'cdn.jsdelivr.net';
  if (!sameOrigin && !canvasKit) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && (response.ok || response.type === 'opaque')) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached || Response.error());
    }),
  );
});
