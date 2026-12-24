const prefix = 'bloom-offline-';
const cacheName = prefix + '__BLOOM_VERSION__';
const assets = __BLOOM_ASSETS__;
const pages = ['/index.html', '/privacy.html', '/install.html'];

function navigationResponse(response) {
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await Promise.all([
      cache.addAll(assets.filter((path) => !pages.includes(path))),
      ...pages.map(async (path) => {
        const response = await fetch(path === '/index.html' ? '/' : path, { cache: 'reload' });
        if (!response.ok) throw new Error('Could not cache ' + path);
        // Use stable keys and strip the redirect flag before storing Pages HTML.
        await cache.put(path, navigationResponse(response));
      }),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const previous = (await caches.keys()).filter((name) => name.startsWith(prefix) && name !== cacheName);
    // Open tabs can continue using the last set of hashed assets until their next navigation.
    await Promise.all(previous.slice(0, -1).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Use the generic notification if the payload is unavailable. */ }
  const tag = payload?.kind === 'bloom-reminder' && /^[a-f0-9]{64}$/.test(payload.tag)
    ? 'bloom-reminder-' + payload.tag : 'bloom-reminder';
  event.waitUntil(self.registration.showNotification('Bloom reminder', {
    body: 'Open Bloom to see your reminder.',
    tag,
    icon: '/icons/bloom-192.png',
    renotify: false,
  }));
});

self.addEventListener('notificationclick', (event) => {
  if (event.notification.tag !== 'bloom-test' && !event.notification.tag.startsWith('bloom-reminder')) return;
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window' });
    if (windows.length) await windows[0].focus();
    else await self.clients.openWindow('/');
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/(calendar|alarms|downloads)\//.test(url.pathname)) return;
  if (request.mode === 'navigate') {
    const path = ['/privacy', '/install'].includes(url.pathname) ? url.pathname + '.html' : url.pathname;
    const pagePath = pages.includes(path) ? path : '/index.html';
    event.respondWith((async () => {
      // Keep the installed shell for offline use while the online release updates.
      try {
        const response = await fetch(request, { cache: 'no-cache', signal: AbortSignal.timeout(2500) });
        if (response.ok) return response;
      } catch { /* Fall back to the installed shell. */ }
      const cache = await caches.open(cacheName);
      return (await cache.match(pagePath)) ?? Response.error();
    })());
  } else if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then((cache) => cache.match(url.pathname)).then((asset) => asset ?? fetch(request)));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      for (const name of await caches.keys()) {
        if (!name.startsWith(prefix) || name === cacheName) continue;
        const previous = await caches.open(name);
        const asset = await previous.match(url.pathname);
        if (asset) return asset;
      }
      return fetch(request);
    })());
  }
});
