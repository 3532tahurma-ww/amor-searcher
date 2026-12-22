/*
 * Amor Searcher (web) - Service worker
 * GitHub Pages'te sunucu olmadığı için api/ ve pool/ isteklerini backend.js burada yanıtlar.
 * Uygulama dosyaları kurulumda önbelleğe alınır, arka planda güncellenir (stale-while-revalidate).
 * Yeni sürüm yayınlarken VERSION'ı artır, eski önbellek silinir.
 */
importScripts('backend.js');

const PREFIX = 'amor-searcher-web-';
const VERSION = PREFIX + 'v1';
const CORE = ['./', './index.html', './style.css', './phenotypes.js', './app.js', './manifest.json', './icon.svg'];
const SCOPE = new URL('./', self.location).pathname;

self.addEventListener('install', e => {
  const fresh = CORE.map(u => new Request(u, { cache: 'reload' }));
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // github.io altındaki tüm projeler aynı önbellek alanını paylaşır: sadece kendi önbelleklerimizi sil
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(SCOPE)) return;
  const path = url.pathname.slice(SCOPE.length);

  if (path.startsWith('api/') || path.startsWith('pool/')) {
    e.respondWith(handleApi(req, path, p => e.waitUntil(p)));
    return;
  }
  if (req.method !== 'GET') return;

  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(async res => {
      if (res.ok) await cache.put(req, res.clone());
      return res;
    }).catch(() => hit || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error()));
    if (hit) e.waitUntil(net);
    return hit || net;
  }));
});
