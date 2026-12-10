/* الدوا — الحسابات
   ==================
   حساب عميل : إيميل + باسورد، والمركز اللي اختاره بيتحفظ في حسابه على السيرفر.
   حساب صيدلي: مربوط بصيدلية واحدة بس.

   الحماية الحقيقية مش هنا — هنا الواجهة بس. الحماية في firestore.rules:
   أي صيدلي يقدر يقرا ويكتب صيدليته هو بس، ومحدش (ولا حتى لو عدّل الجافاسكريبت
   في المتصفح) يقدر يقرا أو يعدّل بيانات صيدلية تانية.

   الملف بيشتغل مع Firebase Auth + Firestore (compat SDK، نفس نسخة eldawa-backend.js). */
(function () {
  var cfg = window.ELDAWA_CONFIG || {};
  var MODE = cfg.projectId ? 'firebase' : 'local';
  var SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  var app = null, auth = null, db = null;
  var user = null, profile = null;
  var listeners = [], claimsCache = null;
  var st = { mode: MODE, state: MODE === 'local' ? 'local' : 'idle', error: '' };

  function notify() {
    listeners.forEach(function (cb) { try { cb(API.state()); } catch (e) {} });
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('sdk-failed')); };
      document.head.appendChild(s);
    });
  }
  /* تحميل الـ SDK مرة واحدة بس: بنستنى eldawa-backend.js يخلص (هو اللي بيعمل
     initializeApp ويحمّل firestore)، وبعدها بنكمّل auth لو لسه مش محمّل. */
  function ensureSdk() {
    var pre = (window.EldawaBackend && window.EldawaBackend.ready) ? window.EldawaBackend.ready : Promise.resolve();
    return pre.catch(function () {}).then(function () {
      if (window.firebase) return;
      return loadScript(SDK + 'firebase-app-compat.js');
    }).then(function () {
      var chain = Promise.resolve();
      if (!(window.firebase && window.firebase.auth)) chain = chain.then(function () { return loadScript(SDK + 'firebase-auth-compat.js'); });
      if (!(window.firebase && window.firebase.firestore)) chain = chain.then(function () { return loadScript(SDK + 'firebase-firestore-compat.js'); });
      return chain;
    });
  }
  function init() {
    var existing = null;
    try { existing = firebase.app('eldawa'); } catch (e) {}
    app = existing || firebase.initializeApp({
      apiKey: cfg.apiKey, authDomain: cfg.authDomain, projectId: cfg.projectId, appId: cfg.appId
    }, 'eldawa');
    auth = app.auth();
    db = app.firestore();
    if (cfg.emu) {
      try { auth.useEmulator('http://127.0.0.1:9099'); } catch (e) {}
      try { db.useEmulator('127.0.0.1', 8181); } catch (e) {}
    }
    st.state = 'online';
  }
  function loadProfile() {
    if (!user) { profile = null; return Promise.resolve(null); }
    return db.collection('users').doc(user.uid).get().then(function (d) {
      profile = d.exists ? d.data() : null;
      return profile;
    }, function () { profile = null; return null; });
  }

  /* ---------- جوجل ----------
     الصيدلي يقدر يدخل بحساب جوجل بدل الباسورد. أول مرة بنديله ملف صيدلي
     من غير صيدلية، وبعدها بيختار صيدليته. الحساب اللي عنده صيدلية بيرجع لها
     على طول. الحماية زي ما هي في firestore.rules. */
  var googleEnsure = null;
  function hasGoogle(u) {
    var pd = (u && u.providerData) || [];
    for (var i = 0; i < pd.length; i++) { if (pd[i].providerId === 'google.com') return true; }
    return false;
  }
  function ensureProfileFromGoogle(u, role) {
    if (!u) return Promise.resolve(null);
    if (googleEnsure) return googleEnsure;
    googleEnsure = db.collection('users').doc(u.uid).get().then(function (d) {
      if (d.exists) return null;
      /* من غير دور معروف (دخول من غير اختيار) بنسيب الملف فاضي ونسأله هو مين */
      if (role !== 'customer' && role !== 'pharmacist') return null;
      return db.collection('users').doc(u.uid).set({
        role: role,
        email: String(u.email || ''),
        name: String(u.displayName || '').slice(0, 60),
        area: '',
        pharmacyId: null,
        createdAt: Date.now()
      });
    }).catch(function () { googleEnsure = null; return null; });
    return googleEnsure;
  }

  var API = {
    mode: MODE,
    ready: null,
    state: function () {
      return { mode: st.mode, state: st.state, error: st.error, user: user ? { uid: user.uid, email: user.email } : null, profile: profile };
    },
    onChange: function (cb) {
      listeners.push(cb);
      try { cb(API.state()); } catch (e) {}
      return function () { var i = listeners.indexOf(cb); if (i > -1) listeners.splice(i, 1); };
    },
    signedIn: function () { return !!user; },
    uid: function () { return user ? user.uid : ''; },
    email: function () { return user ? (user.email || '') : ''; },
    role: function () { return profile ? profile.role : ''; },
    isPharmacist: function () { return !!(profile && profile.role === 'pharmacist'); },
    isCustomer: function () { return !!(profile && profile.role === 'customer'); },
    pharmacyId: function () { return profile ? (profile.pharmacyId || '') : ''; },
    area: function () { return profile ? (profile.area || '') : ''; },
    name: function () { return profile ? (profile.name || '') : ''; },

    /* ---------- دخول وخروج ---------- */
    signIn: function (email, pass) {
      if (MODE !== 'firebase') return Promise.reject({ code: 'offline' });
      if (!auth) return API.ready.then(function () { return API.signIn(email, pass); });
      return auth.signInWithEmailAndPassword(String(email || '').trim(), String(pass || '')).then(function (c) {
        user = c.user;
        return loadProfile().then(function () { notify(); return API.state(); });
      });
    },
    /* دخول/تسجيل بحساب جوجل — للصيادلة. نفس الحساب بيرجع لنفس الصيدلية. */
    signInGoogle: function (opts) {
      var role = (opts && opts.role) || '';
      if (MODE !== 'firebase') return Promise.reject({ code: 'offline' });
      if (!auth) return API.ready.then(function () { return API.signInGoogle(opts); });
      var provider = new firebase.auth.GoogleAuthProvider();
      try { provider.setCustomParameters({ prompt: 'select_account' }); } catch (e) {}
      return auth.signInWithPopup(provider).then(function (cred) {
        user = cred.user; claimsCache = null; googleEnsure = null;
        return ensureProfileFromGoogle(cred.user, role).then(loadProfile).then(function () {
          notify(); return API.state();
        });
      }, function (e) {
        var c = e && e.code;
        /* النافذة اتمنعت أو المتصفح مش بيدعمها — بنكمّل بالتحويل بدلها */
        if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment') {
          try { sessionStorage.setItem('eldawa_grole', role); } catch (e2) {}
          return auth.signInWithRedirect(provider).then(function () { return API.state(); });
        }
        throw e;
      });
    },
    signUp: function (o) {
      if (MODE !== 'firebase') return Promise.reject({ code: 'offline' });
      if (!auth) return API.ready.then(function () { return API.signUp(o); });
      o = o || {};
      var role = o.role === 'pharmacist' ? 'pharmacist' : 'customer';
      return auth.createUserWithEmailAndPassword(String(o.email || '').trim(), String(o.pass || '')).then(function (cred) {
        var uid = cred.user.uid;
        var rec = {
          role: role,
          email: String(o.email || '').trim(),
          name: String(o.name || '').slice(0, 60),
          area: String(o.area || '').slice(0, 60),
          pharmacyId: (role === 'pharmacist' && o.phId) ? String(o.phId) : null,
          createdAt: Date.now()
        };
        var batch = db.batch();
        batch.set(db.collection('users').doc(uid), rec);
        if (rec.pharmacyId) {
          batch.set(db.collection('pharmacies').doc(rec.pharmacyId), {
            phId: rec.pharmacyId, name: String(o.phName || '').slice(0, 120),
            area: String(o.phArea || '').slice(0, 60), ownerUid: uid, claimedAt: Date.now()
          });
          batch.set(db.collection('claims').doc(rec.pharmacyId), { phId: rec.pharmacyId, claimedAt: Date.now() });
        }
        return batch.commit().then(function () {
          user = cred.user; claimsCache = null;
          return loadProfile().then(function () { notify(); return API.state(); });
        }).catch(function (e) {
          /* مفيش حساب من غير ملف — لو الصيدلية اتاخدت قبل كدا، بنمسح الحساب اللي لسه اتولد */
          return cred.user.delete().catch(function () {}).then(function () {
            throw (e && e.code === 'permission-denied') ? { code: 'pharmacy-taken' } : e;
          });
        });
      });
    },
    /* حساب جوجل جديد من غير ملف: بنسأله عميل ولا صيدلي، وبعدها بنعمل الملف */
    setRole: function (role) {
      if (MODE !== 'firebase' || !user) return Promise.reject({ code: 'auth' });
      if (role !== 'customer' && role !== 'pharmacist') return Promise.reject({ code: 'bad-role' });
      googleEnsure = null;
      return db.collection('users').doc(user.uid).set({
        role: role,
        email: String(user.email || ''),
        name: String(user.displayName || '').slice(0, 60),
        area: '',
        pharmacyId: null,
        createdAt: Date.now()
      }).then(loadProfile).then(function () { notify(); return API.state(); });
    },
    signOut: function () {
      if (MODE !== 'firebase') return Promise.resolve();
      if (!auth) return API.ready.then(function () { return API.signOut(); });
      return auth.signOut().then(function () {
        user = null; profile = null; claimsCache = null; googleEnsure = null; notify();
      });
    },
    resetPassword: function (email) {
      if (MODE !== 'firebase') return Promise.reject({ code: 'offline' });
      if (!auth) return API.ready.then(function () { return API.resetPassword(email); });
      return auth.sendPasswordResetEmail(String(email || '').trim());
    },

    /* ---------- الصيدلية ---------- */
    /* اللي اتاخد من الصيدليات — أسماء بس، من غير صاحب ولا بيانات */
    takenPharmacies: function () {
      if (MODE !== 'firebase') return Promise.resolve({});
      if (claimsCache) return Promise.resolve(claimsCache);
      return db.collection('claims').get().then(function (snap) {
        var map = {};
        snap.forEach(function (d) { map[d.id] = true; });
        claimsCache = map;
        return map;
      }, function () { return {}; });
    },
    claimPharmacy: function (o) {
      if (MODE !== 'firebase') return Promise.reject({ code: 'offline' });
      if (!auth || !user) return API.ready.then(function () { return API.claimPharmacy(o); });
      var uid = user.uid;
      var batch = db.batch();
      batch.set(db.collection('pharmacies').doc(String(o.phId)), {
        phId: String(o.phId), name: String(o.phName || '').slice(0, 120),
        area: String(o.phArea || '').slice(0, 60), ownerUid: uid, claimedAt: Date.now()
      });
      batch.set(db.collection('claims').doc(String(o.phId)), { phId: String(o.phId), claimedAt: Date.now() });
      batch.update(db.collection('users').doc(uid), { pharmacyId: String(o.phId), updatedAt: Date.now() });
      return batch.commit().then(function () {
        claimsCache = null;
        return loadProfile().then(function () { notify(); return API.state(); });
      }).catch(function (e) {
        throw (e && e.code === 'permission-denied') ? { code: 'pharmacy-taken' } : e;
      });
    },
    /* ---------- تسجيل صيدلية جديدة من غير تدخّل من صاحب الموقع ----------
       الصيدلي اللي صيدليته مش في الدليل بيسجّلها بنفسه: بنعمل مستند الصيدلية،
       ومستند «اتاخدت» (claims)، وملف الدليل العام (phdir) — كلهم في دفعة واحدة
       مع ربط حسابه، عشان القواعد تشوف النتيجة بـ getAfter وماترفضش العملية.
       نفس شكل claimPharmacy بالحرف + street و phone (بحدود على الطول في القواعد). */
    registerPharmacy: function (o) {
      if (MODE !== 'firebase') return Promise.reject({ code: 'offline' });
      if (!auth || !user) return API.ready.then(function () { return API.registerPharmacy(o); });
      if (!profile || profile.role !== 'pharmacist') return Promise.reject({ code: 'not-pharmacist' });
      if (profile.pharmacyId) return Promise.reject({ code: 'has-pharmacy' });
      o = o || {};
      var name = String(o.name || '').trim().slice(0, 120);
      var area = String(o.area || '').trim().slice(0, 60);
      var street = String(o.street || '').trim().slice(0, 120);
      var phone = String(o.phone || '').trim().slice(0, 20);
      if (!name || !area) return Promise.reject({ code: 'missing' });
      var uid = user.uid, ts = Date.now();
      /* معرّف جديد بادئته slf عشان مايتلخبطش مع أرقام دليل الصيدليات (yp…)،
         ومفيش تكرار: أي كتابة على مستند موجود بتبقى update والقواعد بترفضها. */
      var phId = 'slf' + ts.toString(36) + Math.random().toString(36).slice(2, 6);
      var batch = db.batch();
      batch.set(db.collection('pharmacies').doc(phId), {
        phId: phId, name: name, area: area, street: street, phone: phone,
        ownerUid: uid, claimedAt: ts
      });
      batch.set(db.collection('claims').doc(phId), { phId: phId, claimedAt: ts });
      /* النسخة العامة للدليل: الاسم والمركز والشارع والرقم بس — مفيش مالك ولا مخزون */
      batch.set(db.collection('phdir').doc(phId), {
        phId: phId, name: name, area: area, street: street, phone: phone, ts: ts
      });
      batch.update(db.collection('users').doc(uid), { pharmacyId: phId, updatedAt: ts });
      return batch.commit().then(function () {
        claimsCache = null;
        return loadProfile().then(function () { notify(); return API.state(); });
      }).catch(function (e) {
        /* permission-denied هنا معناه: القواعد لسه قديمة (مفيش street/phone)،
           أو الحساب عنده صيدلية أصلاً. الواجهة بتقولها بصراحة. */
        throw (e && e.code === 'permission-denied') ? { code: 'pharmacy-refused' } : e;
      });
    },
    myPharmacy: function () {
      var phId = API.pharmacyId();
      if (MODE !== 'firebase' || !phId) return Promise.resolve(null);
      return db.collection('pharmacies').doc(phId).get().then(function (d) {
        return d.exists ? d.data() : null;
      }, function () { return null; });
    },
    saveArea: function (area) {
      if (MODE !== 'firebase' || !user || !profile || profile.role !== 'customer') return Promise.resolve();
      var a = String(area || '').slice(0, 60);
      profile.area = a;
      return db.collection('users').doc(user.uid).update({ area: a, updatedAt: Date.now() }).catch(function () {});
    },
    refresh: function () { return loadProfile().then(function () { notify(); }); }
  };

  API.ready = (MODE === 'local')
    ? Promise.resolve(API)
    : ensureSdk().then(function () {
        init();
        return new Promise(function (res) {
          auth.onAuthStateChanged(function (u) {
            user = u || null;
            profile = null;
            /* رجوع من تحويل جوجل: الحساب ممكن يكون جديد من غير ملف */
            var gr = '';
            try { gr = sessionStorage.getItem('eldawa_grole') || ''; sessionStorage.removeItem('eldawa_grole'); } catch (e) {}
            var pre = (user && hasGoogle(user)) ? ensureProfileFromGoogle(user, gr) : Promise.resolve(null);
            pre.then(loadProfile).then(function () { notify(); res(API); }, function () { notify(); res(API); });
          });
        });
      }).catch(function (e) {
        st.state = 'error'; st.error = 'init-failed:' + String((e && (e.code || e.message)) || e);
        notify();
        return API;
      });

  window.EldawaAuth = API;
})();
