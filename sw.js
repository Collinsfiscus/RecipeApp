/* Offline shell + Android share-target handling. */

const VERSION = 'v3';
const SHELL_CACHE = `shell-${VERSION}`;
const RUNTIME_CACHE = `runtime-${VERSION}`;
const SHARED_CACHE = 'shared-media';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/db.js',
  './js/parse.js',
  './js/ocr.js',
  './js/url-import.js',
  './js/categorise.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE && k !== SHARED_CACHE)
        .map((k) => caches.delete(k)),
    );
    await self.clients.claim();
  })());
});

/** Stash shared screenshots so the page can pick them up, then redirect. */
async function handleShare(request) {
  try {
    const formData = await request.formData();
    const files = formData.getAll('files').filter((f) => f && f.size);
    const cache = await caches.open(SHARED_CACHE);
    for (const [index, file] of files.entries()) {
      await cache.put(
        new Request(`shared-${Date.now()}-${index}`),
        new Response(file, { headers: { 'content-type': file.type || 'image/jpeg' } }),
      );
    }
  } catch (_) { /* fall through to the import screen regardless */ }
  return Response.redirect('./index.html#/import?shared=1', 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(handleShare(request));
    return;
  }
  if (request.method !== 'GET') return;

  // Navigations: serve the shell so deep links work offline.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (_) {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  if (url.origin === self.location.origin) {
    // Code and styles go network-first, so an update takes effect immediately and
    // the cache is only a fallback for being offline. Images, which never change
    // under the same name, are served from the cache straight away.
    const isCode = /\.(?:js|css|webmanifest|html)$/i.test(url.pathname) || url.pathname.endsWith('/');
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      if (!isCode) {
        const hit = await cache.match(request, { ignoreSearch: true });
        if (hit) return hit;
      }
      try {
        const response = await fetch(request);
        if (response && response.ok) cache.put(request, response.clone());
        return response;
      } catch (_) {
        const hit = await cache.match(request, { ignoreSearch: true });
        return hit || Response.error();
      }
    })());
    return;
  }

  // The OCR engine and its language data: cache them so later runs are offline.
  if (/tesseract|tessdata/i.test(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const hit = await cache.match(request, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone());
        }
        return response;
      } catch (err) {
        return Response.error();
      }
    })());
  }
});
