/* الدوا — خدمة العمل من غير نت
   بتخزّن ملفات الموقع ومحرك القراءة (OCR) على الموبايل أول مرة، وبعد كدا بيشتغل أوفلاين.
   لو حدّثت أي ملف، غيّر رقم النسخة تحت (v1 -> v2) عشان المتصفح ينزّل النسخة الجديدة. */
var CACHE = 'eldawa-v87';
var FLAT = [];
var ASSETS = [
  './fonts/plex-arabic-400.woff2',
  './fonts/plex-arabic-500.woff2',
  './fonts/plex-arabic-600.woff2',
  './fonts/plex-arabic-700.woff2',
  './fonts/plex-latin-400.woff2',
  './fonts/plex-latin-500.woff2',
  './fonts/plex-latin-600.woff2',
  './fonts/plex-latin-700.woff2',

  './',
  './index.html',
  './pharmacy.html',
  './data.js',
  './data.js?v=20261210c',
  './data/CDLA-Permissive-2.0.txt',
  './data/catalogue.json',
  './data/rx.json',
  './data/barcodes.json',
  './data/pharmacies-phones.json',
  './eldawa-config.js',
  './eldawa-backend.js',
  './eldawa-auth.js',
  './eldawa-ocr.js',
  './art/abx.jpg',
  './art/allergy.jpg',
  './art/blood.jpg',
  './art/bp.jpg',
  './art/cold.jpg',
  './art/cough.jpg',
  './art/dm.jpg',
  './art/gi.jpg',
  './art/lipid.jpg',
  './art/nasal.jpg',
  './art/other.jpg',
  './art/paed.jpg',
  './art/pain.jpg',
  './art/resp.jpg',
  './art/throat.jpg',
  './art/topical.jpg',
  './art/vit.jpg',
  './tesseract.min.js',
  './worker.min.js',
  './tesseract-core-simd-lstm.wasm.js',
  './eng.traineddata.gz',
  './ara.traineddata.gz',
  './manifest.webmanifest',
  './logo.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* بنجرّب كل ملف لوحده: المسارات بتختلف بين نسخة فيها مجلد ocr ونسخة مسطّحة */
      return Promise.all(ASSETS.concat(FLAT).map(function (u) {
        return c.add(u).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== location.origin) return;

  /* صفحات HTML: من الشبكة الأول (عشان التحديثات)، ولو مفيش نت من الكاش */
  if (req.mode === 'navigate' || /\.html?$/.test(url.pathname) || /\/$/.test(url.pathname)) {
    e.respondWith(
      fetch(req).then(function (r) {
        if (r && r.ok) { var copy = r.clone(); e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(req, copy); })); }
        return r;
      }).catch(function () {
        return caches.match(req).then(function (m) { return m || caches.match('./index.html'); });
      })
    );
    return;
  }

  /* الباقي: من الكاش الأول */
  e.respondWith(
    caches.match(req).then(function (m) {
      if (m) return m;
      return fetch(req).then(function (r) {
        if (r && r.ok) { var copy = r.clone(); e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(req, copy); })); }
        return r;
      });
    })
  );
});
