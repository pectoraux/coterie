/* eslint-disable */
/**
 * Coterie Service Worker
 * ─────────────────────────────────────────────────────────────────────────────
 * Strategies:
 *   • App shell (HTML / bundled JS / CSS / fonts)  → cache-first (offline-capable)
 *   • Static assets (icons, images, fonts)          → stale-while-revalidate
 *   • API calls (/api/*)                            → network-first, falls back to cache
 *   • Navigation requests                           → network-first with offline fallback page
 *
 * The SW is intentionally dependency-free so it installs in <50ms and survives
 * even when the CDN is unreachable. It does NOT cache POST/PUT/DELETE — those
 * are always passed straight through to the network.
 */

const VERSION = 'coterie-v1';
const APP_SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;
const IMAGE_CACHE = `${VERSION}-images`;

const APP_SHELL_ASSETS = [
  '/',
  '/manifest.json',
  '/offline.html',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/favicon-32.png',
];

// ─── Install: pre-cache the app shell ────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_SHELL_CACHE);
      // Use individual adds so one failure doesn't abort the whole install.
      await Promise.allSettled(
        APP_SHELL_ASSETS.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload' });
            if (res.ok) await cache.put(url, res.clone());
          } catch (_e) {
            /* ignore individual asset failure */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

// ─── Activate: clean up old caches ───────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => !k.startsWith(VERSION))
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Network-first: try the network, fall back to cache, finally to offline page.
 * Used for navigation + API requests.
 */
async function networkFirst(request, cacheName, { fallback } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const networkResponse = await fetch(request);
    // Only cache successful GET responses.
    if (request.method === 'GET' && networkResponse && networkResponse.ok) {
      cache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (_err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallback) {
      const fb = await caches.match(fallback);
      if (fb) return fb;
    }
    return new Response('Offline and no cache available', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}

/**
 * Cache-first: serve from cache, fall back to network. Used for the app shell.
 */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      cache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (_err) {
    return new Response('Offline', { status: 503 });
  }
}

/**
 * Stale-while-revalidate: serve cache immediately, refresh in background.
 * Used for images.
 */
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const fetchPromise = fetch(request)
    .then((networkResponse) => {
      if (networkResponse && networkResponse.ok) {
        cache.put(request, networkResponse.clone()).catch(() => {});
      }
      return networkResponse;
    })
    .catch(() => cached);
  return cached || fetchPromise;
}

// ─── Fetch handler ───────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle GET. POST/PUT/DELETE go straight to the network.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Skip cross-origin requests (e.g. analytics, OAuth providers).
  if (url.origin !== self.location.origin) return;

  // Skip NextAuth + Next.js internal HMR paths.
  if (url.pathname.startsWith('/api/auth/')) return;
  if (url.pathname.startsWith('/_next/webpack-hmr')) return;

  // ─── Navigation requests ─────────────────────────────────────────────────
  if (request.mode === 'navigate') {
    event.respondWith(
      networkFirst(request, RUNTIME_CACHE, { fallback: '/offline.html' }),
    );
    return;
  }

  // ─── API calls (network-first) ───────────────────────────────────────────
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(request, RUNTIME_CACHE));
    return;
  }

  // ─── Static assets from _next/ (cache-first) ─────────────────────────────
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request, APP_SHELL_CACHE));
    return;
  }

  // ─── Fonts (cache-first, long-lived) ─────────────────────────────────────
  if (
    url.pathname.endsWith('.woff') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.ttf') ||
    url.pathname.endsWith('.otf')
  ) {
    event.respondWith(cacheFirst(request, APP_SHELL_CACHE));
    return;
  }

  // ─── Images (stale-while-revalidate) ─────────────────────────────────────
  if (
    request.destination === 'image' ||
    /\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(url.pathname)
  ) {
    event.respondWith(staleWhileRevalidate(request, IMAGE_CACHE));
    return;
  }

  // ─── Everything else (cache-first with network fallback) ─────────────────
  event.respondWith(cacheFirst(request, RUNTIME_CACHE));
});

// ─── Push notifications ──────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  let payload = { title: 'Coterie', body: 'You have a new update' };
  try {
    if (event.data) {
      payload = { ...payload, ...event.data.json() };
    }
  } catch (_e) {
    if (event.data) payload.body = event.data.text();
  }
  const { title, body, ...rest } = payload;
  event.waitUntil(
    self.registration.showNotification(title || 'Coterie', {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      vibrate: [80, 40, 80],
      data: rest?.data || {},
      ...rest,
    }),
  );
});

// ─── Notification click ──────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of allClients) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try { await client.navigate(targetUrl); } catch (_e) {}
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});

// ─── Message handler (manual skipWaiting from the page) ──────────────────────
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
