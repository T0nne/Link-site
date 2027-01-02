// Service Worker: cache do app shell, tiles do mapa e fila de posições em background.
// Versão do cache — sobe quando mudar HTML/JS/CSS.
const VERSAO = 'mapa-v3';
const SHELL = [
  '/',
  '/index.html',
  '/target.html',
  '/manifest.json',
  '/icon.svg',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSAO).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Estratégia:
// - navegação (HTML): network-first, cai pro cache se offline.
// - tiles do mapa: stale-while-revalidate (mostra o que tem em cache e atualiza em paralelo).
// - API externa (open-meteo, nominatim): network-first com fallback de cache.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // App shell / HTML
  if (req.mode === 'navigate' || SHELL.includes(url.pathname)) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(VERSAO).then((c) => c.put(req, clone));
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('/index.html')))
    );
    return;
  }

  // Tiles do mapa: cache-first com revalidação
  if (/tile\.openstreetmap\.org|arcgisonline\.com/.test(url.hostname)) {
    e.respondWith(
      caches.match(req).then((cached) => {
        const fetchPromise = fetch(req)
          .then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(VERSAO + '-tiles').then((c) => c.put(req, clone));
            }
            return res;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // Demais GETs (CDN do Leaflet, APIs): network-first com fallback
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (url.hostname.includes('unpkg.com') || url.hostname.includes('open-meteo.com'))) {
          const clone = res.clone();
          caches.open(VERSAO).then((c) => c.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

// Aviso para as abas abertas quando a rede volta
self.addEventListener('sync', (e) => {
  if (e.tag === 'flush-posicoes') {
    e.waitUntil(self.clients.matchAll().then((clients) => {
      clients.forEach((c) => c.postMessage({ type: 'flush' }));
    }));
  }
});
