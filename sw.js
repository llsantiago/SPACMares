/* SPAC Service Worker — Offline-ready PWA with fresh daily CPTEC data */
var CACHE_NAME = 'spac-mares-v44';

var CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './icons/apple-touch-icon.png',
  './icons/badge-96.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './css/styles.css',
  './css/carbon.css',
  './data/mares.js',
  './data/meteo_2026.js',
  './js/tideEngine.js',
  './js/monitoringEngine.js',
  './js/shareEngine.js',
  './js/analyticsEngine.js',
  './js/chartRenderer.js',
  './js/exportManager.js',
  './js/app.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(
        CORE_ASSETS.map(function (url) {
          var req = new Request(url, { cache: 'reload' });
          return fetch(req).then(function (res) {
            if (res && res.ok) {
              return cache.put(url, res);
            }
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== CACHE_NAME) {
            return caches.delete(k);
          }
          return Promise.resolve();
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);

  // Cache Google Fonts stylesheets and woff2 files for 100% offline PWA typography
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached && url.hostname === 'fonts.gstatic.com') return cached;
        var net = fetch(req).then(function (netRes) {
          if (netRes && (netRes.ok || netRes.type === 'opaque')) {
            var clone = netRes.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put(req, clone); });
          }
          return netRes;
        }).catch(function () { return cached; });
        return cached || net;
      })
    );
    return;
  }

  // External APIs (BrasilAPI CPTEC, map tiles): let network handle directly
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first for HTML navigations and daily-updated meteo_2026.js
  var isHtml = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  var isDailyData = url.pathname.endsWith('/meteo_2026.js') || url.pathname.endsWith('/meteo_2026.json');

  if (isHtml || isDailyData) {
    event.respondWith(
      fetch(req).then(function (netRes) {
        if (netRes && netRes.ok) {
          var clone = netRes.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, clone);
          });
        }
        return netRes;
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          return cached || (isHtml ? caches.match('./index.html') : Response.error());
        });
      })
    );
    return;
  }

  // Stale-while-revalidate for static assets (CSS, JS engines, tides, icons)
  event.respondWith(
    caches.match(req).then(function (cached) {
      var networkFetch = fetch(req).then(function (netRes) {
        if (netRes && netRes.ok) {
          var clone = netRes.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, clone);
          });
        }
        return netRes;
      }).catch(function () {
        return cached;
      });
      return cached || networkFetch;
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var targetUrl = (event.notification && event.notification.data && event.notification.data.url) || './#extremes';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var c = clientList[i];
        if ('focus' in c) {
          c.navigate(targetUrl).catch(function () {});
          return c.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
