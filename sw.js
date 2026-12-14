// Service worker بسيط: يحاول الشبكة أولاً ويرجع للنسخة المخزنة عند انقطاع الإنترنت
const V = 'twistino-5';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.svg', './favicon-32.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => (k.startsWith('kafid-lite-') || k.startsWith('twistino-')) && k !== V).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return; // لا نخزّن بيانات Supabase
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) // دايماً يسأل السيرفر عن آخر نسخة
      .then(r => {
        const copy = r.clone();
        if (r.ok || r.type === 'opaque') caches.open(V).then(c => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request).then(m => m || caches.match('./index.html')))
  );
});
