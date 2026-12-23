/*
 * Service worker DOXAL RTM — permet à l'application de s'ouvrir même sans réseau.
 *
 * Stratégie volontairement simple et prudente :
 *  - Jamais touché aux requêtes autres que GET (toutes les écritures vers Supabase passent par
 *    POST/PATCH/etc. et ne sont donc jamais interceptées ici).
 *  - Jamais touché aux appels vers Supabase (API REST, Auth, Realtime) : seules l'app elle-même
 *    (même origine) et quelques bibliothèques CDN connues sont mises en cache.
 *  - Pour l'ouverture de l'application (navigation) : on essaie toujours le réseau en premier, pour
 *    que les mises à jour de l'appli arrivent immédiatement quand il y a du réseau ; on ne sert la
 *    copie locale que si le réseau échoue (vraiment hors ligne).
 *  - Pour les autres fichiers (manifest, bibliothèques JS externes) : on sert la copie locale tout
 *    de suite si elle existe (rapide), tout en la rafraîchissant en arrière-plan.
 */
const SW_CACHE = 'doxal-rtm-shell-v1';
const APP_SHELL = ['./', './index.html', './manifest.json'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SW_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => { /* pas grave si un fichier manque au premier démarrage, le cache se remplira au fil de l'usage */ })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== SW_CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

function isKnownLibraryHost(hostname) {
  return hostname === 'cdnjs.cloudflare.com'
    || hostname === 'fonts.googleapis.com'
    || hostname === 'fonts.gstatic.com';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  const isOwnOrigin = url.origin === self.location.origin;
  const isNavigation = req.mode === 'navigate';

  if (isNavigation && isOwnOrigin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SW_CACHE).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./')))
    );
    return;
  }

  if (isOwnOrigin || isKnownLibraryHost(url.hostname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(SW_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
  // Tout le reste (Supabase et autres domaines non listés) : laissé totalement intact.
});
