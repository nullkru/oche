// Oche Service Worker: hält die App offline verfügbar.
// Die App-Dateien kommen zuerst aus dem Netz (damit Updates sofort da sind) und sonst aus dem Cache.
// /api/* wird nie gecacht; Spielresultate ohne Netz puffert die App selbst und reicht sie später nach.
const CACHE = 'oche-v14';
const SHELL = ['/', '/config.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
  '/audio/gameon.mp3', '/audio/gameshot.mp3', '/audio/100.mp3', '/audio/120.mp3', '/audio/140.mp3', '/audio/180.mp3'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.startsWith('/api/') || url.pathname === '/tv' || url.pathname === '/tv.html' || url.pathname === '/cam' || url.pathname === '/cam.html' || url.pathname === '/cam.webmanifest' || url.pathname.startsWith('/lib/') || url.pathname.startsWith('/video/')) return; // TV- und Kamera-Seite: nie statt der App cachen
    const key = req.mode === 'navigate' ? '/' : req;
    // cache:'no-cache' = immer beim Server nachfragen, nie eine alte Kopie aus dem Browser-Cache nehmen
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then(r => r || caches.match('/'))));
  } else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    // Schriften: aus dem Cache, im Hintergrund auffrischen
    e.respondWith(caches.open(CACHE).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
  }
});
