/* الدوا — طبقة البيانات الحيّة
   =====================
   المسؤولية: مخزون الصيدليات (الصيدلي بيدوس → المريض بيشوف) وبلاغات «مش موجود».
   وضعان:
     firebase : Firestore حقيقي، أي موبايل في الدنيا بيشوف نفس البيانات لحظيًا.
     local    : بدون سيرفر (localStorage) — نفس الواجهة، بيانات على الجهاز بس.

   شكل البيانات في Firestore (القواعد في firestore.rules هي اللي بتحميها):
     stock/{phId}__{medId}      { phId, medId, s:'in'|'out', ts, ownerUid }  ← قراءة عامة، كتابة لصاحب الصيدلية
     stock_qty/{phId}__{medId}  { phId, medId, q, ts, ownerUid }             ← صاحب الصيدلية بس
     reports/{autoId}           { medId, area, phId, ts, uid? }              ← لوحة النقص، قراءة عامة
     pharmacies/{phId}          { phId, name, area, ownerUid, claimedAt }    ← صاحبها بس
     claims/{phId}              { phId, claimedAt }                          ← أسماء الصيدليات المتاخدة

   مفيش كود سري ولا هاش: الصيدلي بيتعرف بحسابه (Firebase Auth)، والقواعد بتقارن
   ownerUid بالحساب اللي بيكتب. */
(function () {
  var cfg = window.ELDAWA_CONFIG || {};
  var EMU = !!cfg.emu;
  var MODE = cfg.projectId ? 'firebase' : 'local';
  var C_STOCK = 'stock', C_QTY = 'stock_qty', C_REPORTS = 'reports', C_SEARCHES = 'searches';
  var SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  var LKEY = 'eldawa_live_v1';

  var db = null;
  var statusCbs = [];
  var st = { mode: MODE, state: 'connecting', msg: '' };

  function setStatus(state, msg) {
    st.state = state; st.msg = msg || '';
    statusCbs.forEach(function (cb) { try { cb(st); } catch (e) {} });
  }
  function uid() {
    try { return (window.EldawaAuth && window.EldawaAuth.uid()) || ''; } catch (e) { return ''; }
  }
  function errCode(e) { return e && (e.code || e.name) || 'unknown'; }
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
        var app;
        try { app = firebase.app('eldawa'); } catch (e) { app = firebase.initializeApp(appCfg, 'eldawa'); }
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

    /* تسجيل حالة دوا: s = 'in' | 'out'. الكمية بتروح لمستند مقفول على صاحب الصيدلية. */
    setStock: function (o) {
      var docId = o.phId + '__' + o.medId;
      var ts = Date.now();
      var q = Math.max(0, Math.min(9999, Math.round(o.q || 0)));
      if (MODE === 'local') {
        var cur = lread(); cur.stock = cur.stock || {};
        cur.stock[docId] = { phId: o.phId, medId: o.medId, s: o.s, q: q, ts: ts };
        lwrite(cur);
        return Promise.resolve(cur.stock[docId]);
      }
      var u = uid();
      if (!u) return Promise.reject({ code: 'auth' });
      var batch = db.batch();
      batch.set(db.collection(C_STOCK).doc(docId), { phId: o.phId, medId: o.medId, s: o.s, ts: ts, ownerUid: u });
      batch.set(db.collection(C_QTY).doc(docId), { phId: o.phId, medId: o.medId, q: q, ts: ts, ownerUid: u });
      return batch.commit().then(function () { return { phId: o.phId, medId: o.medId, s: o.s, q: q, ts: ts }; });
    },

    /* مخزون دوا معيّن في كل الصيدليات — بيتحدّث لحظيًا (قراءة عامة) */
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
      }, function () { cb(null); });
    },

    /* كل اللي سجّلته صيدليتي أنا — بالحساب، مش بالكود. القواعد بتمنع أي صيدلية تانية. */
    watchStockForPharmacy: function (phId, cb) {
      var u = uid();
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
      if (!u) { cb([]); return function () {}; }
      var qty = {};
      var off1 = db.collection(C_QTY).where('ownerUid', '==', u).onSnapshot(function (snap) {
        qty = {};
        snap.forEach(function (d) { var v = d.data(); if (v && v.medId) qty[v.phId + '__' + v.medId] = v.q; });
        push();
      }, function () {});
      var rows = [];
      function push() {
        var list = rows.map(function (r) {
          var o = { phId: r.phId, medId: r.medId, s: r.s, ts: r.ts };
          var qv = qty[r.phId + '__' + r.medId];
          if (typeof qv === 'number') o.q = qv;
          return o;
        });
        list.sort(function (a, b) { return b.ts - a.ts; });
        cb(list);
      }
      var off2 = db.collection(C_STOCK).where('ownerUid', '==', u).onSnapshot(function (snap) {
        rows = [];
        snap.forEach(function (d) { rows.push(d.data()); });
        push();
      }, function () { cb(null); });
      return function () { try { off1(); } catch (e) {} try { off2(); } catch (e) {} };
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
      }, function () { cb(null); });
    },

    /* عدّاد البحث: بنزوّد رقم واحد للدوا اللي اتفتح، من غير أي بيانات عن اللي بيدوّر.
       مش بنستنى الرد (fire-and-forget) عشان مايتأخرش فتح صفحة الدوا. */
    bumpSearch: function (medId) {
      if (!medId) return;
      if (MODE === 'local') {
        var cur = lread(); cur.searches = cur.searches || {};
        cur.searches[medId] = (cur.searches[medId] || 0) + 1; lwrite(cur); return;
      }
      try {
        db.collection(C_SEARCHES).doc(String(medId)).set(
          { count: firebase.firestore.FieldValue.increment(1) }, { merge: true }
        ).catch(function () {});
      } catch (e) {}
    },

    /* أكتر N دوا اتفتحوا. بيرجع [] لو العدّاد لسه فاضي — الواجهة بتقول الحقيقة وقتها. */
    topSearches: function (n) {
      if (MODE === 'local') {
        var s2 = lread().searches || {};
        var arr = Object.keys(s2).map(function (k) { return { medId: k, count: s2[k] }; });
        arr.sort(function (a, b) { return b.count - a.count; });
        return Promise.resolve(arr.slice(0, n || 10));
      }
      return db.collection(C_SEARCHES).orderBy('count', 'desc').limit(n || 10).get()
        .then(function (snap) {
          var out = [];
          snap.forEach(function (d) { var v = d.data() || {}; out.push({ medId: d.id, count: +v.count || 0 }); });
          return out;
        }, function () { return []; });
    },

    /* ---------- دليل الصيدليات اللي سجّلت نفسها (phdir) ----------
       قراءة عامة: المريض محتاج اسم الصيدلية ومركزها ورقمها عشان يشوفها في القايمة.
       الملف ده مافيهوش أي حاجة خاصة — لا مالك ولا مخزون ولا كمية. */
    watchDirectory: function (cb) {
      if (MODE === 'local') {
        var run = function () { cb((lread().phdir || []).slice()); };
        watchers.push(run); run();
        return function () { var i = watchers.indexOf(run); if (i > -1) watchers.splice(i, 1); };
      }
      if (!db) { cb([]); return function () {}; }
      return db.collection('phdir').onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data() || {}; v.phId = v.phId || d.id; list.push(v); });
        cb(list);
      }, function () { cb([]); });
    },

    /* ---------- لوحة مالك الموقع (الأدمن) ----------
       القرار مش هنا: isAdmin() في firestore.rules هو اللي بيرد. الصفحة بتسأل بس.
       ترتيب السؤال: مستند الأدمن بتاعك انت (بعد ما تنشر القواعد الجديدة)، ولو القواعد
       القديمة لسه بتقفل admins بالكامل بنجرّب قايمة الصيدليات — وهي مقفولة على صاحب
       الصيدلية أو الأدمن، فنجاحها معناه إنك أدمن. */
    adminGate: function () {
      if (MODE !== 'firebase' || !db) return Promise.resolve({ admin: false, why: 'offline' });
      var u = uid();
      if (!u) return Promise.resolve({ admin: false, why: 'signed-out' });
      function probe() {
        return db.collection('pharmacies').limit(1).get().then(function () {
          return { admin: true, why: 'list' };
        }, function () { return { admin: false, why: 'denied' }; });
      }
      return db.collection('admins').doc(u).get().then(function (d) {
        if (d && d.exists) return { admin: true, why: 'doc' };
        return probe();
      }, function () { return probe(); });
    },

    /* كل الصيدليات المسجّلة (الاسم والمالك والساعة) — للأدمن بس، والقواعد هي الحارس */
    watchAllPharmacies: function (cb) {
      if (MODE !== 'firebase' || !db) { cb([]); return function () {}; }
      return db.collection('pharmacies').onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data() || {}; v.phId = v.phId || d.id; list.push(v); });
        list.sort(function (a, b) { return (b.claimedAt || 0) - (a.claimedAt || 0); });
        cb(list);
      }, function () { cb(null); });
    },

    /* كل اللي اتاخد من الصيدليات (claims) — أسماء وميعاد، من غير صاحب */
    watchAllClaims: function (cb) {
      if (MODE !== 'firebase' || !db) { cb([]); return function () {}; }
      return db.collection('claims').onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data() || {}; v.phId = v.phId || d.id; list.push(v); });
        cb(list);
      }, function () { cb([]); });
    },

    /* بيانات صاحب صيدلية (اسم وإيميل) — للأدمن بس، والقواعد هي اللي بتسمح */
    adminUser: function (uid) {
      if (MODE !== 'firebase' || !db || !uid) return Promise.resolve(null);
      return db.collection('users').doc(String(uid)).get().then(function (d) {
        return d && d.exists ? d.data() : null;
      }, function () { return null; });
    },

    /* كل بلاغات المرضى مع معرّف المستند — الأدمن بيشيل بلاغ من هنا */
    watchReportsAdmin: function (cb) {
      if (MODE !== 'firebase' || !db) { cb([]); return function () {}; }
      return db.collection(C_REPORTS).orderBy('ts', 'desc').limit(400).onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data() || {}; v._id = d.id; list.push(v); });
        cb(list);
      }, function () { cb(null); });
    },

    /* شيل بلاغ — للأدمن بس (القواعد: allow update, delete: if isAdmin()) */
    deleteReport: function (id) {
      if (MODE !== 'firebase' || !db) return Promise.reject({ code: 'offline' });
      if (!id) return Promise.reject({ code: 'no-id' });
      return db.collection(C_REPORTS).doc(String(id)).delete();
    },

    /* المريض بيبلّغ إن الدوا مش موجود. لو داخل بحساب، البلاغ بيتربط بحسابه. */
    /* حجز عند الصيدلية: المريض بيكتب اسم الدوا ورقمه، والصيدلي بيشوفه في لوحته.
       لو السيرفر رفض (rules) بنرجّع الخطأ زي ما هو — مفيش نجاح وهمي. */
    reserve: function (o) {
      var rec = { medId: o.medId, medName: o.medName || '', phId: o.phId, uid: uid(),
                  name: String(o.name || '').slice(0, 60), phone: String(o.phone || '').slice(0, 20),
                  ts: Date.now(), status: 'pending' };
      if (MODE !== 'firebase' || !db) return Promise.reject({ code: 'offline' });
      return db.collection('reservations').add(rec).then(function () { return rec; });
    },
    watchReservationsForPharmacy: function (phId, cb) {
      if (MODE !== 'firebase' || !db) return function () {};
      return db.collection('reservations').where('phId', '==', phId).onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data() || {}; v.id = d.id; list.push(v); });
        list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
        cb(list);
      }, function () { cb([]); });
    },
    /* تقييم الزائر للصيدلية: مستند واحد لكل (صيدلية، حساب) — التقييم التاني بيعدّل نفسه.
       القواعد على السيرفر هي اللي بتفرض ده، والكتابة بترجع خطأ حقيقي لو السيرفر رفض. */
    ratePharmacy: function (o) {
      if (MODE !== 'firebase' || !db) return Promise.reject({ code: 'offline' });
      var u = uid();
      if (!u) return Promise.reject({ code: 'auth' });
      var phId = String(o && o.phId || ''), score = parseInt(o && o.score, 10);
      if (!phId) return Promise.reject({ code: 'no-ph' });
      if (!(score >= 1 && score <= 5)) return Promise.reject({ code: 'bad-score' });
      var ts = Date.now();
      var rec = { phId: phId, uid: u, score: score, ts: ts, updatedAt: ts };
      return db.collection('pharmacy_ratings').doc(phId + '__' + u).set(rec).then(function () { return rec; });
    },
    watchPharmacyRatings: function (phId, cb) {
      if (MODE !== 'firebase' || !db) { cb(null); return function () {}; }
      return db.collection('pharmacy_ratings').where('phId', '==', String(phId)).onSnapshot(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data() || {}; v.id = d.id; list.push(v); });
        cb(list);
      }, function () { cb(null); });
    },
    addReport: function (o) {
      var rec = { medId: o.medId, area: o.area, phId: o.phId || '', ts: Date.now() };
      var u = uid();
      if (u) rec.uid = u;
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
