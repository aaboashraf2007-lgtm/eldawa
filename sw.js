/* الدوا — خدمة العمل من غير نت
   ==========================
   أول زيارة بقت خفيفة: بنخزّن «الهيكل» بس — الصفحات، والجافاسكريبت، وdata.js، والخطوط،
   والأيقونات. يعني حوالي ١.٥ ميجا بدل ٢١ ميجا كانوا بيتنزّلوا كلهم قبل أول شاشة.

   الملفات التقيلة (الكتالوج ٩.٤ ميجا، الباركود ٢.٨ ميجا، محرك قراءة العلبة ٦.٥ ميجا)
   مش بتتنزّل هنا خالص. بتتخزن أول مرة المستخدم يستخدمها فعلاً (cache-first من بعد كدا)،
   فالتطبيق بيشتغل من غير نت بعد ما كل حاجة تتستخدم مرة.

   وفي حاجة اختيارية: الصفحة بتبعت {type:'prefetch-ocr'} لما تكون الشبكة كويسة (مش موفّر
   بيانات)، والسيرفس وركر بيجهّز ملفات القراءة في الخلفية بهدوء — ملف ورا ملف، ومش بيلمس
   حاجة متخزنة.

   لو حدّثت أي ملف، غيّر رقم النسخة تحت (v93 -> v94) عشان المتصفح ينزّل النسخة الجديدة. */
var CACHE = 'eldawa-v201';

/* الهيكل اللي بيتخزن في الـ install — صغير وثابت */
var SHELL = [
  './index.html',
  './pharmacy.html',
  './admin.html',
  './eldawa-config.js',
  './eldawa-backend.js',
  './eldawa-auth.js',
  './eldawa-ocr.js',
  './data.js',
  './fonts/plex-arabic-400.woff2',
  './fonts/plex-arabic-500.woff2',
  './fonts/plex-arabic-600.woff2',
  './fonts/plex-arabic-700.woff2',
  './fonts/plex-latin-400.woff2',
  './fonts/plex-latin-500.woff2',
  './fonts/plex-latin-600.woff2',
  './fonts/plex-latin-700.woff2',
  './manifest.webmanifest',
  './logo.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png'
];

/* ملفات قراءة العلبة — بتتنزّل أول ما حد يصوّر علبة، أو في الخلفية لو الشبكة كويسة */
var OCR = [
  './tesseract.min.js',
  './worker.min.js',
  './tesseract-core-simd-lstm.wasm.js',
  './eng.traineddata.gz',
  './ara.traineddata.gz'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* كل ملف لوحده: لو واحد مش موجود على السيرفر، الباقي بيكمّل عادي */
      return Promise.all(SHELL.map(function (u) {
        return c.add(u).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      /* الكاش القديم (بما فيه الـ٢١ ميجا اللي كان بيتنزّل زمان) بيتشال هنا */
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* ---------- التخزين وقت الاستخدام ---------- */
function cacheFirst(req, key) {
  key = key || req;
  return caches.open(CACHE).then(function (c) {
    return c.match(key).then(function (m) {
      if (m) return m;
      return fetch(req).then(function (r) {
        if (r && r.ok) {
          var copy = r.clone();
          c.put(key, copy).catch(function () {});
        }
        return r;
      });
    });
  }).catch(function () { return fetch(req); });
}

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

  /* data.js: نسخة واحدة في الكاش مهما اختلف ?v= اللي في الصفحة.
     (عشان الملف مايتنزّلش مرتين، والتحديث بيجي مع رقم نسخة الكاش فوق.) */
  if (/\/data\.js$/.test(url.pathname)) {
    e.respondWith(cacheFirst(req, './data.js'));
    return;
  }

  /* الأسعار (الكتالوج وسجل التغييرات وبيانات آخر تحديث): من الشبكة الأول عشان
     السعر يبقى محدَّث، وبإعادة تحقق (304) لو الملف ما اتغيرش فمش بيتنزّل تاني.
     لو مفيش نت، بنخدم النسخة المتخزنة زي الأول. */
  if (/\/data\/(catalogue\.json|price-history\.json|price-sync\.json)$/.test(url.pathname)) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' }).then(function (r) {
        if (r && r.ok) { var copy = r.clone(); e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(req, copy); })); }
        return r;
      }).catch(function () {
        return caches.match(req).then(function (m) { return m || fetch(req); });
      })
    );
    return;
  }

  /* الباقي (الباركود، محرك القراءة، الصور): من الكاش الأول،
     وأول مرة بيتنزّل ويتخزن. ده اللي بيخلّي التطبيق يشتغل من غير نت بعد الاستخدام الأول. */
  e.respondWith(cacheFirst(req));
});

/* ---------- تجهيز الملفات التقيلة بهدوء (اختياري) ---------- */
var prefetching = false;
function prefetchOne(c, u) {
  return c.match(u).then(function (m) {
    if (m) return;
    return fetch(u, { cache: 'no-store' }).then(function (r) {
      if (r && r.ok) return c.put(u, r.clone());
    }).catch(function () {});
  }).catch(function () {});
}
function prefetch(list) {
  if (prefetching) return;
  prefetching = true;
  caches.open(CACHE).then(function (c) {
    return list.reduce(function (p, u) {
      return p.then(function () { return prefetchOne(c, u); });
    }, Promise.resolve());
  }).catch(function () {}).then(function () { prefetching = false; });
}

self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type === 'prefetch-ocr') prefetch(OCR);
});
