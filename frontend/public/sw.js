/*
 * NEXUS service worker: makes the site installable and lets it open without internet.
 * - Pages: network first, the saved copy when offline.
 * - Built files (/assets/*, hashed names): saved on first use, then served from the cache.
 * - Google Fonts: served from the cache and refreshed in the background.
 * - The NEXUS API and other sites are never cached here (search data for offline use is kept
 *   by the app itself, in IndexedDB).
 */
const SHELL = 'nexus-shell-v1';
const FONTS = 'nexus-fonts-v1';
const PRECACHE = ['/', '/index.html', '/manifest.webmanifest', '/nexus.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== FONTS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** After a new deploy, drops built files the current page no longer uses and saves the new ones. */
async function refreshAssets(html) {
  const used = new Set((html.match(/\/assets\/[^"'\s)]+/g) || []).map((p) => new URL(p, self.location.origin).href));
  const cache = await caches.open(SHELL);
  const keys = await cache.keys();
  await Promise.all(keys.filter((r) => r.url.includes('/assets/') && !used.has(r.url)).map((r) => cache.delete(r)));
  await Promise.all(
    [...used].map(async (url) => {
      if (!(await cache.match(url))) {
        try {
          const res = await fetch(url);
          if (res.ok) await cache.put(url, res);
        } catch {
          /* offline: next time */
        }
      }
    }),
  );
}

async function page(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res.ok) {
      const copy = res.clone();
      copy.text().then((html) => {
        cache.put('/index.html', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
        return refreshAssets(html);
      }).catch(() => undefined);
    }
    return res;
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
  }
}

async function cacheFirst(request, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then((res) => {
      if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit || Response.error());
  return hit || fresh;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      event.respondWith(page(request));
    } else if (url.pathname.startsWith('/assets/')) {
      event.respondWith(cacheFirst(request, SHELL));
    } else if (PRECACHE.includes(url.pathname) || url.pathname.startsWith('/icons/')) {
      event.respondWith(staleWhileRevalidate(request, SHELL));
    }
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request, FONTS));
  }
  // Everything else (the NEXUS API, web results, weather, rates…) goes straight to the network.
});
