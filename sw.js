// Service worker: permette di aprire l'app anche senza connessione.
// Cambia VERSION quando pubblichi una nuova versione dei file.
const VERSION = 'insieme-v13';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/store.js',
  './js/sync.js',
  './js/spesa.js',
  './js/menu.js',
  './js/oggi.js',
  './js/casa.js',
  './js/soldi.js',
  './js/money.js',
  './js/backup.js',
  './js/risparmio.js',
  './js/push.js',
  './js/photos.js',
  './js/scorte.js',
  './js/dates.js',
  './js/settings.js',
  './js/categories.js',
  './js/ui.js',
  './js/config.js',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // 'reload': scarica sempre i file nuovi, non quelli tenuti in memoria dal browser
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // File dell'app: prima la rete (così gli aggiornamenti arrivano subito), poi la copia salvata.
  if (url.origin === self.location.origin) {
    // 'no-cache': chiede sempre al sito se c'è una versione nuova (così gli aggiornamenti arrivano subito)
    const fresh = req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache' }) : fetch(req, { cache: 'no-cache' });
    event.respondWith(
      fresh
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
    );
    return;
  }

  // Libreria di sincronizzazione dal CDN: versione fissa, quindi va bene la copia salvata.
  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
  // Le chiamate a Supabase passano direttamente.
});

// ---------------------------------------------------------------- avvisi

self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(d.title || 'Insieme', {
        body: d.body || '',
        icon: 'icons/icon-192.png',
        badge: 'icons/icon-192.png',
        tag: d.tag,
        data: { url: d.url || './' },
      });
      try {
        await self.navigator.setAppBadge?.();
      } catch {
        /* il pallino sull'icona è facoltativo */
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || './', self.registration.scope).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) {
        w.postMessage({ type: 'open', url });
        if ('focus' in w) return w.focus();
      }
      return self.clients.openWindow(url);
    })(),
  );
});
