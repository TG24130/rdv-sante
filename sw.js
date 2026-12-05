/*
 * Service worker : permet à l'application de fonctionner sans Internet.
 *
 * Au premier lancement, tous les fichiers de l'appli sont copiés sur le
 * téléphone. Ensuite, l'appli s'ouvre toujours depuis cette copie (rapide,
 * même hors connexion) ; si Internet est disponible, la copie est mise à
 * jour en arrière-plan et la nouvelle version s'affiche au lancement suivant.
 *
 * Les données (rendez-vous, contacts, ordonnances) ne passent jamais par ici :
 * elles restent dans IndexedDB, sur le téléphone.
 *
 * À chaque nouvelle version publiée, augmenter VERSION.
 */
var VERSION = 'rdv-sante-v2';
var FICHIERS = [
  './',
  'index.html',
  'css/app.css',
  'js/db.js',
  'js/app.js',
  'manifest.webmanifest',
  'fonts/atkinson-400.woff2',
  'fonts/atkinson-700.woff2',
  'icons/icone-192.png',
  'icons/icone-512.png',
  'icons/icone-maskable-512.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (cache) { return cache.addAll(FICHIERS); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (noms) {
    return Promise.all(noms.filter(function (n) { return n !== VERSION; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // Toute ouverture de page de l'appli → index.html
  var cle = req.mode === 'navigate' ? 'index.html' : req;
  e.respondWith(caches.open(VERSION).then(function (cache) {
    return cache.match(cle, { ignoreSearch: true }).then(function (copie) {
      var reseau = fetch(req).then(function (rep) {
        if (rep && rep.ok) cache.put(cle, rep.clone());
        return rep;
      }).catch(function () { return copie; });
      if (copie) { e.waitUntil(reseau); return copie; }
      return reseau;
    });
  }));
});
