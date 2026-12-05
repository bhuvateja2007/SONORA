/* SONORA PWA Service Worker
 * - Precaches core app shell for offline launch
 * - Strictly bypasses /api/*, auth/OAuth, Firebase, Google Drive, and audio Range streams
 */

const SHELL_CACHE = 'sonora-shell-v1';
const RUNTIME_CACHE = 'sonora-runtime-v1';
const SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
];

const BYPASS_HOST_PATTERNS = [
  'googleapis.com',
  'accounts.google.com',
  'firebaseapp.com',
  'firebaseio.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'googleusercontent.com',
];

function shouldBypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('range')) return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

  // Never cache or intercept backend API routes, auth, sessions, or Drive streams
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    return true;
  }

  // Never intercept /sw.js itself or Vite dev HMR / module endpoints
  if (
    url.origin === self.location.origin &&
    (url.pathname === '/sw.js' ||
      url.pathname.startsWith('/@') ||
      url.pathname.startsWith('/node_modules/') ||
      url.pathname.startsWith('/src/'))
  ) {
    return true;
  }

  // Never intercept Google OAuth, Firebase Auth, or Drive APIs
  if (BYPASS_HOST_PATTERNS.some((host) => url.hostname.endsWith(host))) {
    return true;
  }

  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          SHELL_URLS.map((assetUrl) =>
            cache.add(new Request(assetUrl, { cache: 'reload' })).catch(() => undefined)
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
          keys
            .filter((key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassRequest(request, url)) {
    return;
  }

  // Navigation requests: network-first with cached app shell fallback for offline startup
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/');
          return cached || Response.error();
        })
    );
    return;
  }

  // Static production app bundles (/assets/*), icons, manifest & Google Fonts: stale-while-revalidate
  const isSameOriginAsset =
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.endsWith('.png') ||
      url.pathname.endsWith('.svg') ||
      url.pathname.endsWith('.webmanifest') ||
      url.pathname.endsWith('.woff2'));

  const isFontAsset =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

  if (isSameOriginAsset || isFontAsset) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && (response.ok || response.type === 'opaque')) {
              cache.put(request, response.clone()).catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached || Response.error());

        return cached || networkPromise;
      })
    );
  }
});
