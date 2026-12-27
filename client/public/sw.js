/* Krikbuzz Live service worker.
 *
 * - App shell + hashed static assets: cache-first / stale-while-revalidate,
 *   so the app opens offline.
 * - NEVER cache /api or /ws. Live data is network-only; offline scores
 *   come from localStorage (saved match list + scorecard snapshot), so a
 *   cached API response can never show a stale score as if it were live.
 * - Everything else (auth, chat, predictions, any non-GET): network only,
 *   never cached. WebSockets are not fetch events, so the live feed is
 *   untouched.
 *
 * Bump VERSION when the caching strategy changes; old caches (including
 * the v1 API cache) are deleted on activate.
 */
const VERSION = 'v2';
const SHELL_CACHE = `krikbuzz-shell-${VERSION}`;
const STATIC_CACHE = `krikbuzz-static-${VERSION}`;
const CURRENT_CACHES = [SHELL_CACHE, STATIC_CACHE];

const SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/stadium.webp',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
];

/** Static file kinds that are safe to keep: code, styles, fonts, images. */
const STATIC_EXTENSIONS = /\.(?:js|css|woff2?|ttf|otf|png|jpe?g|webp|svg|ico|webmanifest)$/;

const isStatic = (pathname) =>
  SHELL_URLS.includes(pathname) ||
  pathname.startsWith('/assets/') ||
  pathname.startsWith('/icons/') ||
  STATIC_EXTENSIONS.test(pathname);

const isCacheable = (response) => {
  if (!response || !response.ok || response.type !== 'basic') return false;
  const control = response.headers.get('Cache-Control') ?? '';
  return !/no-store|private/.test(control);
};

async function putInCache(cacheName, request, response) {
  if (!isCacheable(response)) return;
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
}

/**
 * The hashed JS/CSS names are only known from the built index.html, and the
 * first page load fetches them before this worker controls the page. So on
 * install, read index.html (and its CSS, for font files) and precache the
 * assets it names; otherwise an offline reload would have HTML but no app.
 */
async function precacheBuildAssets(cache) {
  try {
    const html = await (await fetch('/index.html')).text();
    const assets = new Set(
      [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]),
    );
    await Promise.allSettled([...assets].map((url) => cache.add(url)));
    for (const url of assets) {
      if (!url.endsWith('.css')) continue;
      try {
        const css = await (await fetch(url)).text();
        const fonts = [...css.matchAll(/url\(([^)]+)\)/g)]
          .map((m) => m[1].replace(/['"]/g, ''))
          .filter((u) => u.startsWith('/assets/'));
        await Promise.allSettled(fonts.map((u) => cache.add(u)));
      } catch {
        // Fonts are decoration; the app still opens without them offline.
      }
    }
  } catch {
    // Runtime caching will pick the assets up on the next controlled load.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // One missing file must not fail the whole install.
      await Promise.allSettled(SHELL_URLS.map((url) => cache.add(url)));
      await precacheBuildAssets(cache);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('krikbuzz-') && !CURRENT_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

/** Stale-while-revalidate: instant from cache, refreshed in the background. */
async function staleWhileRevalidate(event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = (await cache.match(event.request)) ?? (await caches.match(event.request));
  const network = fetch(event.request)
    .then(async (response) => {
      await putInCache(STATIC_CACHE, event.request, response.clone());
      return response;
    })
    .catch(() => null);
  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  const response = await network;
  if (response) return response;
  throw new Error('offline and nothing cached');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Never touch writes (auth, chat, predictions, ask): network only.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Live data is never cached. Offline scores come from localStorage.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/ws' || url.pathname.startsWith('/ws/')) return;

  // Page loads: fresh HTML when online, the cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          await putInCache(SHELL_CACHE, '/index.html', response.clone());
          return response;
        } catch {
          const shell = (await caches.match('/index.html')) ?? (await caches.match('/'));
          if (shell) return shell;
          throw new Error('offline and no cached shell');
        }
      })(),
    );
    return;
  }

  // Same-origin static files only (hashed JS/CSS/fonts, stadium image,
  // manifest, icons). Anything else goes straight to the network.
  if (isStatic(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event));
  }
});
