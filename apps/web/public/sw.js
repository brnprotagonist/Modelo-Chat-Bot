/* global self, URL */
/* Service worker do painel (#464). Sem cache: só o aviso no celular e o clique. */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function readPayload(event) {
  try {
    const data = event.data ? event.data.json() : {};
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

self.addEventListener('push', (event) => {
  const payload = readPayload(event);
  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'Pulso';
  const body = typeof payload.body === 'string' && payload.body ? payload.body : undefined;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: typeof payload.tag === 'string' ? payload.tag : undefined,
      data: { url: typeof payload.url === 'string' && payload.url ? payload.url : '/' },
      icon: '/icon-192.png',
      badge: '/pulso-mark.svg',
      renotify: true,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  // Sob /painel o escopo é /painel/: um destino '/#hoje' do servidor vira
  // '/painel/#hoje'. Na raiz o escopo é '/' e nada muda.
  const scopePath = new URL(self.registration.scope).pathname;
  const rawUrl = typeof data.url === 'string' && data.url ? data.url : '/';
  const target = new URL(
    rawUrl.startsWith('/') && scopePath !== '/' ? scopePath.replace(/\/$/, '') + rawUrl : rawUrl,
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        if ('navigate' in client) await client.navigate(target);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
