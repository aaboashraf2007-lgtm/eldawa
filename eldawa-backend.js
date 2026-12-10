/* الدوا — طبقة البيانات الحيّة
   =====================
   المسؤولية: مخزون الصيدليات (الصيدلي بيدوس → المريض بيشوف) وبلاغات «مش موجود».
   وضعان:
     firebase : Firestore حقيقي، أي موبايل في الدنيا بيشوف نفس البيانات لحظيًا.
     local    : بدون سيرفر (localStorage + BroadcastChannel) — نفس الواجهة، بيانات على الجهاز بس.

   شكل البيانات في Firestore:
     eldawa_stock/{phId}__{medId}  { phId, medId, s:'in'|'out', q:عدد, ts:ملي ثانية, h:هاش كود الصيدلية }
     eldawa_pharmacy/{phId}        { name, area, at }            ← عام: الصيدلية اتاخدت ولا لأ
     eldawa_secret/{phId}          { h, at }                     ← مقفول: بيقراه السيرفر بس (قواعد Firestore)
     eldawa_reports/{autoId}       { medId, area, phId, ts, dev } ← بلاغ مريض
*/
(function () {
  var cfg = window.ELDAWA_CONFIG || {};
  var EMU = !!cfg.emu;
  var MODE = cfg.projectId ? 'firebase' : 'local';
  var C_STOCK = 'eldawa_stock', C_REPORTS = 'eldawa_reports',
      C_SECRET = 'eldawa_secret', C_META = 'eldawa_pharmacy', C_CHECK = 'eldawa_check';
  var SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  var LKEY = 'eldawa_live_v1';

  var db = null;
  var statusCbs = [];
  var st = { mode: MODE, state: 'connecting', msg: '' };

  function setStatus(state, msg) {
    st.state = state; st.msg = msg || '';
    statusCbs.forEach(function (cb) { try { cb(st); } catch (e) {} });
  }

  /* ---------- أدوات ---------- */
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (x) {
      return ('0' + x.toString(16)).slice(-2);
    }).join('');
  }
  /* هاش الكود: مش بنخزّن الكود نفسه في أي مكان، ولا بنبعته — الهاش بس */
  function hashPin(pin, phId) {
    var s = String(pin) + '|eldawa|' + phId;
    if (window.crypto && crypto.subtle && crypto.subtle.digest) {
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(hex);
    }
    /* احتياطي لو المتصفح قديم (http مش localhost) */
    var h1 = 0x811c9dc5, h2 = 0x1000193;
    for (var i = 0; i < s.length; i++) {
      h1 = (h1 ^ s.charCodeAt(i)) * 16777619 >>> 0;
      h2 = (h2 + s.charCodeAt(i) * (i + 7)) >>> 0;
    }
    var out = '';
    for (var k = 0; k < 4; k++) {
      h1 = (h1 * 16777619 + h2) >>> 0; h2 = (h2 * 2654435761 + h1) >>> 0;
      out += ('0000000' + h1.toString(16)).slice(-8);
    }
    return Promise.resolve(out);
  }
  function errCode(e) {
    if (!e) return 'unknown';
    return e.code || e.name || 'unknown';
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('sdk-failed')); };
      document.head.appendChild(s);
    });
  }

  /* ---------- وضع Firebase ---------- */
  function initFirebase() {
    function boot() {
      try {
        var appCfg = EMU
          ? { apiKey: 'emu', projectId: 'demo-eldawa', appId: 'emu' }
          : { apiKey: cfg.apiKey, authDomain: cfg.authDomain, projectId: cfg.projectId, appId: cfg.appId };
        var app = firebase.initializeApp(appCfg, 'eldawa');
        db = app.firestore();
        if (EMU) db.useEmulator('127.0.0.1', 8181);
        setStatus('online', EMU ? 'محاكي محلي' : 'متصل بـ Firebase');
        return Promise.resolve();
      } catch (e) {
        setStatus('error', 'فشل الاتصال');
        return Promise.reject(e);
      }
    }
    if (window.firebase && window.firebase.firestore) return boot();
    return loadScript(SDK + 'firebase-app-compat.js')
      .then(function () { return loadScript(SDK + 'firebase-firestore-compat.js'); })
      .then(boot)
      .catch(function (e) {
        setStatus('offline', 'مفيش نت — بنشتغل محلي');
        throw e;
      });
  }

  /* ---------- وضع محلي ---------- */
  function lread() {
    try { return JSON.parse(localStorage.getItem(LKEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function lwrite(o) {
    try { localStorage.setItem(LKEY, JSON.stringify(o)); } catch (e) {}
    lnotify();
  }
  var bc = null;
  try { if (window.BroadcastChannel) bc = new BroadcastChannel('eldawa_live'); } catch (e) {}
  var watchers = [];
  function lnotify() {
    if (bc) { try { bc.postMessage({ t: Date.now() }); } catch (e) {} }
    watchers.forEach(function (w) { try { w(); } catch (e) {} });
  }
  if (bc) bc.onmessage = function () { watchers.forEach(function (w) { try { w(); } catch (e) {} }); };
  if (window.addEventListener) window.addEventListener('storage', function (e) {
    if (e.key === LKEY) watchers.forEach(function (w) { try { w(); } catch (e) {} });
  });

  function localStockMap(medId) {
    var all = lread().stock || {}, out = {};
    Object.keys(all).forEach(function (k) {
      var v = all[k];
      if (v && v.medId === medId) out[v.phId] = v;
    });
    return out;
  }

  /* ---------- الواجهة ---------- */
  var API = {
    ready: null,
    mode: MODE,
    status: function () { return st; },
    onStatus: function (cb) { statusCbs.push(cb); cb(st); },
    hashPin: hashPin,

    /* هل الصيدلية دي اتاخدت قبل كدا؟ */
    pharmacyClaimed: function (phId) {
      if (MODE === 'local') return Promise.resolve(!!((lread().meta || {})[phId]));
      return db.collection(C_META).doc(phId).get().then(function (d) { return d.exists; });
    },

    /* أول مرة: الصيدلية بتحجز كودها. بعد كدا الكود ده هو اللي بيسمح بالكتابة. */
    claimPharmacy: function (phId, name, area, h) {
      if (MODE === 'local') {
        var o = lread(); o.secret = o.secret || {}; o.meta = o.meta || {};
        if (o.secret[phId]) return Promise.reject({ code: 'already-claimed' });
        o.secret[phId] = h; o.meta[phId] = { name: name, area: area, at: Date.now() };
        lwrite(o);
        return Promise.resolve(true);
      }
      var batch = db.batch();
      batch.set(db.collection(C_SECRET).doc(phId), { h: h, at: Date.now() });
      batch.set(db.collection(C_META).doc(phId), { name: name, area: area, at: Date.now() });
      return batch.commit().then(function () { return true; });
    },

    /* تأكيد كود الصيدلية: بنكتب مستند صغير، والقواعد بترفضه لو الهاش مش مطابق.
       مفيش أي حاجة بتتكتب في المخزون هنا. */
    checkCode: function (phId, h) {
      if (MODE === 'local') {
        var cur = lread();
        if (cur.secret && cur.secret[phId] && cur.secret[phId] !== h) return Promise.reject({ code: 'permission-denied' });
        cur.check = cur.check || {}; cur.check[phId] = Date.now();
        lwrite(cur);
        return Promise.resolve(true);
      }
      return db.collection(C_CHECK).doc(phId).set({ h: h, at: Date.now() }).then(function () { return true; });
    },

    /* تسجيل حالة دوا: s = 'in' | 'out' */
    setStock: function (o) {
      var docId = o.phId + '__' + o.medId;
      var rec = {
        phId: o.phId, medId: o.medId, s: o.s,
        q: Math.max(0, Math.min(9999, Math.round(o.q || 0))),
        ts: Date.now(), h: o.h
      };
      if (MODE === 'local') {
        var cur = lread(); cur.stock = cur.stock || {}; cur.secret = cur.secret || {};
        if (cur.secret[o.phId] && cur.secret[o.phId] !== o.h) return Promise.reject({ code: 'permission-denied' });
        cur.stock[docId] = rec;
        lwrite(cur);
        return Promise.resolve(rec);
      }
      return db.collection(C_STOCK).doc(docId).set(rec).then(function () { return rec; });
    },

    /* مخزون دوا معيّن في كل الصيدليات — بيتحدّث لحظيًا */
    watchStockForMed: function (medId, cb) {
      if (MODE === 'local') {
        var run = function () { cb(localStockMap(medId)); };
        watchers.push(run); run();
        return function () { var i = watchers.indexOf(run); if (i > -1) watchers.splice(i, 1); };
      }
      return db.collection(C_STOCK).where('medId', '==', medId).onSnapshot(function (snap) {
        var map = {};
        snap.forEach(function (d) { var v = d.data(); if (v && v.phId) map[v.phId] = v; });
        cb(map);
      }, function (e) { cb(null); });
    },

    /* كل اللي سجّلته صيدلية واحدة */
    watchStockForPharmacy: function (phId, cb) {
      if (MODE === 'local') {
        var run = function () {
          var all = lread().stock || {}, list = [];
          Object.keys(all).forEach(function (k) { if (all[k].phId === phId) list.push(all[k]); });
          list.sort(function (a, b) { return b.ts - a.ts; });
          cb(list);
        };
        watchers.push(run); run();
        return function () { var i = watchers.indexOf(run); if (i > -1) watchers.splice(i, 1); };
      }
      return db.collection(C_STOCK).where('phId', '==', phId).onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { list.push(d.data()); });
        list.sort(function (a, b) { return b.ts - a.ts; });
        cb(list);
      }, function (e) { cb(null); });
    },

    /* بلاغات المرضى في مركز معيّن (شاشة الصيدلي) */
    watchReportsForArea: function (area, cb) {
      if (MODE === 'local') {
        var run = function () {
          var list = (lread().reports || []).filter(function (r) { return r.area === area; });
          list.sort(function (a, b) { return b.ts - a.ts; });
          cb(list.slice(0, 200));
        };
        watchers.push(run); run();
        return function () { var i = watchers.indexOf(run); if (i > -1) watchers.splice(i, 1); };
      }
      return db.collection(C_REPORTS).where('area', '==', area).onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { list.push(d.data()); });
        list.sort(function (a, b) { return b.ts - a.ts; });
        cb(list.slice(0, 200));
      }, function () { cb([]); });
    },

    /* آخر البلاغات في المحافظة كلها (خريطة النقص) */
    watchRecentReports: function (cb) {
      if (MODE === 'local') {
        var run = function () {
          var list = (lread().reports || []).slice();
          list.sort(function (a, b) { return b.ts - a.ts; });
          cb(list.slice(0, 400));
        };
        watchers.push(run); run();
        return function () { var i = watchers.indexOf(run); if (i > -1) watchers.splice(i, 1); };
      }
      return db.collection(C_REPORTS).orderBy('ts', 'desc').limit(400).onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { list.push(d.data()); });
        cb(list);
      }, function (e) { cb(null); });
    },

    /* المريض بيبلّغ إن الدوا مش موجود */
    addReport: function (o) {
      var rec = { medId: o.medId, area: o.area, phId: o.phId || '', ts: Date.now(), dev: o.dev || '' };
      if (MODE === 'local') {
        var cur = lread(); cur.reports = cur.reports || []; cur.reports.push(rec); lwrite(cur);
        return Promise.resolve(rec);
      }
      return db.collection(C_REPORTS).add(rec).then(function () { return rec; });
    }
  };

  API.ready = MODE === 'firebase'
    ? initFirebase().catch(function () { API.mode = MODE = 'local'; setStatus('local', 'محلي'); })
    : (function () { setStatus('local', 'وضع محلي — من غير سيرفر'); return Promise.resolve(); })();

  window.EldawaBackend = API;
})();
