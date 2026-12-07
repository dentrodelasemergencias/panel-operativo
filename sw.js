// Service worker de las apps (unidades y autoridades): abre la app aunque falle la cobertura.
// Solo guarda los archivos de la propia app; nunca los datos ni las llamadas a Supabase.
const VERSION = 'apps-v4';
const ARCHIVOS = ['./movil.html', './movil.js', './autoridad.html', './autoridad.js', './autoridad.webmanifest', './datos.js', './config.js', './estilos.css', './manifest.webmanifest',
  './vendor/leaflet/leaflet.js', './vendor/leaflet/leaflet.css', './vendor/supabase.js',
  './fuentes/montserrat-latin-400-normal.woff2', './fuentes/montserrat-latin-600-normal.woff2', './fuentes/montserrat-latin-700-normal.woff2',
  './marca/DDE_app_192.png', './marca/DDE_logo_360.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;  // datos y mapas: siempre a la red
  // Red primero (para tener siempre la última versión) y copia guardada si no hay cobertura
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then((x) => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
