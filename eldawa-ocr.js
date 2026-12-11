/* الدوا — قارئ علبة الدوا (OCR + مطابقة ضبابية)
   ==========================================
   بيشتغل جوّه المتصفح بالكامل: مفيش سيرفر، مفيش مفتاح API، ومفيش نت بعد أول تحميل.
   - tesseract.js (wasm) بيقرا النص اللاتيني من صورة العلبة، على مرتين: الصورة كلها + شريط الاسم اللي فوق.
   - مطابقة على أسماء ٢٩٢٥ دوا + المواد العلمية في data.js.
   - القاعدة الأساسية: الاسم التجاري بس هو اللي بيفوز. المادة العلمية أو كلمة عامة ما ينفعش تكون هي الإجابة.
     لو مفيش اسم تجاري واضح، القارئ بيرفض (refuse) بدل ما يخمّن دوا غلط.
*/
window.EldawaOCR = (function () {
  var LIB = 'tesseract.min.js';
  var workerP = null, libP = null, IDX = null;
  var cancelled = false, cancelCb = null;
  /* إعدادات القراءة — بتتظبط من صفحة القياس، والتطبيق بيستخدم الافتراضي */
  var OPTS = { psm: '11', stripPsm: '6', whitelist: '', sharpen: true, minSide: 1400, strip: 0.45, arabic: true, arPsm: '11', arBlockPsm: '6', arMinChars: 8, full2: true };
  function configure(o) {
    var k; for (k in (o || {})) OPTS[k] = o[k];
    if (workerP) { workerP.then(function (w) { try { w.terminate(); } catch (e) {} }).catch(function () {}); workerP = null; }
    if (arWorkerP) { arWorkerP.then(function (w) { try { w.terminate(); } catch (e) {} }).catch(function () {}); arWorkerP = null; }
    return OPTS;
  }

  /* ---------- تحميل المكتبة عند أول استخدام ---------- */
  function loadLib() {
    if (window.Tesseract) return Promise.resolve();
    if (libP) return libP;
    libP = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = LIB; s.async = true;
      s.onload = function () { res(); };
      s.onerror = function () { libP = null; rej(new Error('lib')); };
      document.head.appendChild(s);
    });
    return libP;
  }

  /* إلغاء القراءة: بنقفل الوركرز (مش بنسيبهم نص-شغالين) وبنرجّع الوعد فوراً،
     وأي خطوة جاية في السلسلة بتلاقي cancelled وتقف. أول قراءة بعد كده بتبدأ من الأول. */
  function cancel() {
    cancelled = true;
    var cb = cancelCb; cancelCb = null;
    [workerP, arWorkerP].forEach(function (p) {
      if (p) p.then(function (w) { try { w.terminate(); } catch (e) {} }).catch(function () {});
    });
    workerP = null; arWorkerP = null;
    if (cb) { try { cb(); } catch (e) {} }
  }

  var arWorkerP = null;
  function getArWorker(onProgress) {
    if (cancelled) return Promise.reject(new Error('cancel'));
    if (arWorkerP) return arWorkerP;
    arWorkerP = loadLib().then(function () {
      return Tesseract.createWorker('ara+eng', 1, {
        workerPath: 'worker.min.js',
        corePath: 'tesseract-core-simd-lstm.wasm.js',
        langPath: './',
        logger: function (m) { if (onProgress) onProgress(m); },
        errorHandler: function () {}
      });
    }).then(function (w) {
      return w.setParameters({ tessedit_pageseg_mode: OPTS.arPsm || '11', preserve_interword_spaces: '1' })
        .then(function () { return w; });
    }).catch(function (e) { arWorkerP = null; console.error('ARWORKER ' + ((e && e.message) || e)); throw e; });
    return arWorkerP;
  }

  function getWorker(onProgress) {
    if (cancelled) return Promise.reject(new Error('cancel'));
    if (workerP) return workerP;
    workerP = loadLib().then(function () {
      if (cancelled) throw new Error('cancel');
      return Tesseract.createWorker('eng', 1, {
        workerPath: 'worker.min.js',
        corePath: 'tesseract-core-simd-lstm.wasm.js',
        langPath: './',
        logger: function (m) { if (onProgress) onProgress(m); },
        errorHandler: function () {}
      });
    }).then(function (w) {
      var params = {
        tessedit_pageseg_mode: OPTS.psm,
        preserve_interword_spaces: '1'
      };
      if (OPTS.whitelist) params.tessedit_char_whitelist = OPTS.whitelist;
      return w.setParameters(params).then(function () { return w; });
    }).catch(function (e) { workerP = null; throw e; });
    return workerP;
  }

  /* ---------- تجهيز الصورة: قص الحواف + تصغير/تكبير + رمادي + شد التباين + شريط الاسم ---------- */
  function prepAll(file, maxSide) {
    maxSide = maxSide || OPTS.minSide;
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w0 = img.width, h0 = img.height, i, x, y, g;
        /* (١) قص الحواف الفاضية: العلبة عادةً في نص الصورة والباقي أرضية/فراغ */
        var pw = Math.max(1, Math.min(w0, 400)), ph = Math.max(1, Math.round(h0 * pw / w0));
        var probe = document.createElement('canvas');
        probe.width = pw; probe.height = ph;
        var pctx = probe.getContext('2d');
        pctx.drawImage(img, 0, 0, pw, ph);
        var pd = pctx.getImageData(0, 0, pw, ph).data;
        function pg(k) { return (pd[k] * 0.299 + pd[k + 1] * 0.587 + pd[k + 2] * 0.114) | 0; }
        var edge = [];
        for (x = 0; x < pw; x += 2) { edge.push(pg((0 * pw + x) * 4)); edge.push(pg(((ph - 1) * pw + x) * 4)); }
        for (y = 0; y < ph; y += 2) { edge.push(pg((y * pw) * 4)); edge.push(pg((y * pw + pw - 1) * 4)); }
        edge.sort(function (a, b) { return a - b; });
        var bgv = edge[edge.length >> 1];
        var minx = pw, miny = ph, maxx = -1, maxy = -1;
        for (y = 0; y < ph; y++) {
          for (x = 0; x < pw; x++) {
            if (Math.abs(pg((y * pw + x) * 4) - bgv) > 26) {
              if (x < minx) minx = x; if (x > maxx) maxx = x;
              if (y < miny) miny = y; if (y > maxy) maxy = y;
            }
          }
        }
        var sx = 0, sy = 0, sw = w0, sh = h0;
        if (maxx > minx + 4 && maxy > miny + 4) {
          var k = w0 / pw, pad = 0.02 * Math.max(maxx - minx, maxy - miny);
          sx = Math.max(0, (minx - pad) * k); sy = Math.max(0, (miny - pad) * k);
          sw = Math.min(w0 - sx, (maxx - minx + 2 * pad) * k);
          sh = Math.min(h0 - sy, (maxy - miny + 2 * pad) * k);
        }
        /* (٢) الحجم + رمادي + تباين لطيف + sharpen */
        var long = Math.max(sw, sh);
        var sc = long > maxSide ? maxSide / long : (long < maxSide ? Math.min(4, maxSide / long) : 1);
        var cw = Math.max(1, Math.round(sw * sc)), ch = Math.max(1, Math.round(sh * sc));
        var c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        var ctx = c.getContext('2d');
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
        var d = ctx.getImageData(0, 0, cw, ch), p = d.data;
        var lo = 255, hi = 0;
        for (i = 0; i < p.length; i += 4) {
          g = (p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114) | 0;
          p[i] = p[i + 1] = p[i + 2] = g;
          if (g < lo) lo = g; if (g > hi) hi = g;
        }
        /* شد تباين لطيف (مش كامل، عشان ما نحرقش النص الفاتح) */
        var lo2 = lo + (hi - lo) * 0.06, hi2 = hi - (hi - lo) * 0.06;
        var rng = Math.max(1, hi2 - lo2);
        for (i = 0; i < p.length; i += 4) {
          var v = ((p[i] - lo2) * 255 / rng) | 0;
          p[i] = p[i + 1] = p[i + 2] = v < 0 ? 0 : (v > 255 ? 255 : v);
        }
        if (OPTS.sharpen) {
          var src = new Uint8ClampedArray(cw * ch);
          for (i = 0; i < p.length; i += 4) src[i >> 2] = p[i];
          for (y = 1; y < ch - 1; y++) {
            for (x = 1; x < cw - 1; x++) {
              var o = y * cw + x;
              var val = 5 * src[o] - src[o - 1] - src[o + 1] - src[o - cw] - src[o + cw];
              var q = (y * cw + x) * 4;
              val = val < 0 ? 0 : (val > 255 ? 255 : val);
              p[q] = p[q + 1] = p[q + 2] = val;
            }
          }
        }
        ctx.putImageData(d, 0, 0);
        var full = c.toDataURL('image/jpeg', 0.92);
        /* (٣) شريط علوي مكبّر (اسم الدوا بيبقى فوق عادةً) — قراءة تانية */
        var strip = null;
        try {
          var th = Math.max(1, Math.round(ch * (OPTS.strip || 0.45)));
          var up = Math.min(2, 2200 / cw);
          var s2 = document.createElement('canvas');
          s2.width = Math.round(cw * up); s2.height = Math.round(th * up);
          var c2 = s2.getContext('2d');
          c2.imageSmoothingEnabled = true;
          c2.drawImage(c, 0, 0, cw, th, 0, 0, s2.width, s2.height);
          strip = s2.toDataURL('image/jpeg', 0.92);
        } catch (e) {}
        /* (٤) العلبة كلها مكبّرة ٢× — للقراءة العربية، عشان العربي على العلبة بيبقى صغير */
        var full2 = null;
        try {
          var up2 = Math.max(1, Math.min(2, 2600 / Math.max(cw, ch)));
          var s3 = document.createElement('canvas');
          s3.width = Math.round(cw * up2); s3.height = Math.round(ch * up2);
          var c3 = s3.getContext('2d');
          c3.imageSmoothingEnabled = true;
          c3.drawImage(c, 0, 0, cw, ch, 0, 0, s3.width, s3.height);
          full2 = s3.toDataURL('image/jpeg', 0.92);
        } catch (e) {}
        /* (٥) الصورة كلها من غير قص — خطة احتياطية لو القص اختار المكان الغلط */
        var frame = null;
        try {
          var fsc = Math.min(1, maxSide / Math.max(w0, h0));
          var cf = document.createElement('canvas');
          cf.width = Math.max(1, Math.round(w0 * fsc)); cf.height = Math.max(1, Math.round(h0 * fsc));
          cf.getContext('2d').drawImage(img, 0, 0, cf.width, cf.height);
          frame = cf.toDataURL('image/jpeg', 0.92);
        } catch (e) {}
        URL.revokeObjectURL(url);
        res({ full: full, strip: strip, full2: full2, frame: frame });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
  }
  function prepImage(file, maxSide) {
    return prepAll(file, maxSide).then(function (o) { return o.full; });
  }

  /* ---------- فهرس المطابقة ---------- */
  var STOP = { mg:1, ml:1, gm:1, iu:1, tab:1, tabs:1, tablet:1, tablets:1, cap:1, caps:1, capsule:1, capsules:1,
    syrup:1, susp:1, suspension:1, supp:1, suppositories:1, gel:1, cream:1, oint:1, ointment:1, eff:1,
    plus:1, and:1, with:1, the:1, for:1, day:1, night:1, new:1, max:1, oral:1, film:1, coated:1,
    inj:1, injection:1, drops:1, drop:1, sachets:1, sachet:1, pack:1, bottle:1, mouth:1, wash:1,
    solution:1, granules:1, powder:1, spray:1, nasal:1, eye:1, ear:1, forte:1, retard:1, sr:1, xr:1,
    extended:1, release:1, pediatric:1, paediatric:1, adult:1, children:1, kids:1, sugar:1, free:1,
    contains:1, each:1, every:1, uses:1, used:1, indications:1, dosage:1, store:1, keep:1, out:1,
    reach:1, child:1, expiry:1, batch:1, lot:1, made:1, egypt:1, eipico:1, amoun:1, memphis:1, nile:1,
    pharco:1, eva:1, mina:1, sigma:1, medical:1, pharma:1, pharmaceuticals:1, industries:1, co:1,
    drowsy:1, common:1, pain:1, fever:1, relief:1,
    growth:1, formula:1, immunity:1, immune:1, supplement:1, supplements:1, dietary:1, bone:1, bones:1,
    iron:1, zinc:1, calcium:1, vitamin:1, vitamins:1, probiotic:1, probiotics:1, collagen:1, energy:1,
    sleep:1, hair:1, skin:1, nails:1, weight:1, muscle:1, defense:1, defence:1, complex:1, senior:1,
    junior:1, women:1, men:1, infants:1, toddler:1, nutrition:1, nutritional:1, health:1, healthy:1,
    sterile:1, solvent:1, water:1, irrigation:1, saline:1, sodium:1, chloride:1, dextrose:1,
    distilled:1, normal:1, vial:1, vials:1, ampoule:1, ampoules:1, injections:1, infusion:1,
    intravenous:1, intramuscular:1, reconstituted:1, diluent:1, grade:1, ph:1 };
  var MIN = 5;

  /* توكنز الاسم التجاري: نفصل الأرقام عن الحروف الأول (7tablets -> 7 tablets) عشان الأرقام ما تعملش أسماء وهمية */
  function enTokens(s) {
    return String(s || '').toLowerCase()
      .replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter(function (t) { return t.length >= MIN; });
  }
  function tokens(s) {
    return String(s || '').toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter(function (t) { return t.length >= MIN; });
  }
  /* ---------- عربي ---------- */
  var AR_STOP = { 'اقراص':1,'قرص':1,'شراب':1,'كبسول':1,'كبسوله':1,'كبسولات':1,'مجم':1,'معلق':1,'لبوس':1,'مرهم':1,
    'دوليه':1,'وحده':1,'وحدات':1,'دولى':1,'ملي':1,'مللي':1,'ميكروجرام':1,'ميكرو':1,'جرام':1,'كيلو':1,'ساعه':1,'يوم':1,
    'ايام':1,'مره':1,'مرات':1,'مرتين':1,'قبل':1,'بعد':1,'مع':1,'على':1,'الى':1,'او':1,'ثم':1,'لكل':1,'كل':1,'نوع':1,
    'انواع':1,'عبوه':1,'عبوات':1,'علبه':1,'علب':1,'زجاجه':1,'زجاجات':1,'امبولات':1,'اكياس':1,'ساشيه':1,'تحتوي':1,
    'يحتوي':1,'يستخدم':1,'تستخدم':1,'الاستخدام':1,'طريقه':1,'طريقة':1,'حفظ':1,'تحت':1,'حرارة':1,'الغرفة':1,'بعيدا':1,
    'عن':1,'متناول':1,'بدون':1,'وصفه':1,'طبيب':1,'صيدلي':1,'استعمال':1,'الاستعمال':1,'ماده':1,'المواد':1,'علميه':1,
    'بخاخ':1,'فيال':1,'امبول':1,'نقط':1,'نقطه':1,'للبرد':1,'البرد':1,'الزكام':1,'الرشح':1,'مسكن':1,'خافض':1,
    'حراره':1,'علاج':1,'لعلاج':1,'ضغط':1,'الدم':1,'المرتفع':1,'التهاب':1,'للسعال':1,'السعال':1,'حساسيه':1,
    'فيتامين':1,'مضاد':1,'حيوي':1,'للاطفال':1,'الاطفال':1,'كبار':1,'جرعه':1,'تركيز':1,'الاسم':1,'تجاري':1,
    'مصنع':1,'شركه':1,'ادويه':1,'دواء':1,'الدواء':1,'مصر':1,'جمهوريه':1,'العربيه':1,'متحده':1 };
  function arNorm(s) {
    return String(s || '')
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0626/g, '\u064A')
      .replace(/(\d)([^\x00-\x7F])/g, '$1 $2')
      .replace(/([^\x00-\x7F])(\d)/g, '$1 $2')
      .replace(/[^\u0621-\u064A0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase().replace(/^\s+|\s+$/g, '');
  }
  function arTokens(s) {
    var t = arNorm(s);
    if (!t) return [];
    return t.split(' ').filter(function (w) { return w.length >= 5; });
  }

  function nums(s) {
    var out = {}, m, re = /(\d+(?:[.,]\d+)?)/g, t = String(s || '').toLowerCase();
    while ((m = re.exec(t))) {
      var v = m[1].replace(',', '.').replace(/^0+(?=\d)/, '');
      if (v.length <= 4) out[v] = 1;
    }
    return out;
  }

  function lev(a, b, max) {
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > max) return max + 1;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= lb; j++) prev[j] = j;
    for (i = 1; i <= la; i++) {
      cur[0] = i;
      var best = cur[0];
      for (j = 1; j <= lb; j++) {
        var cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < best) best = cur[j];
      }
      if (best > max) return max + 1;
      prev = cur.slice();
    }
    return prev[lb];
  }

  function buildIndex() {
    if (IDX) return IDX;
    var brand = {}, sub = {}, ids = {}, ingred = {}, firstN = {}, bneed = {};
    /* الكلمة اللي بتظهر أكتر كـ"مادة علمية" منها كاسم دوا، ما تكونش اسم تجاري
       (nifuroxazide, amoxicillin, ibuprofen...). لكن اسم زي voltaren بيظهر كاسم دوا كتير، فبيفضل اسم. */
    MEDS.forEach(function (m) {
      enTokens(m.sub).forEach(function (t) { if (!STOP[t]) ingred[t] = (ingred[t] || 0) + 1; });
      var f = enTokens(m.en)[0];
      if (f) firstN[f] = (firstN[f] || 0) + 1;
    });
    Object.keys(ingred).forEach(function (t) {
      if (ingred[t] >= 2 && ingred[t] > (firstN[t] || 0)) ingred[t] = 1; else delete ingred[t];
    });
    MEDS.forEach(function (m) {
      var card = [m.b, m.sub, m.str, m.pack].join('|');
      ids[card] = m;
      var bt = enTokens(m.en);
      bt.forEach(function (t, i) {
        if (STOP[t]) return;
        /* الاسم التجاري = أول كلمة في اسم الدوا، وبشرط ما تكونش مادة علمية */
        var tier1 = (i === 0 && !ingred[t]);
        if (!tier1 && t.length < 6) return;
        (brand[t] = brand[t] || {})[card] = (tier1 ? 2 : 1);
        /* كام كلمة «اسم تجاري» للسجل ده — بنستخدمها كمرجع للدليل وقت المطابقة */
        bneed[card] = (bneed[card] || 0) + 1;
      });
      enTokens(m.sub).forEach(function (t) {
        if (STOP[t]) return;
        (sub[t] = sub[t] || {})[card] = 1;
      });
    });
    /* طول التوكن -> قائمة التوكنات، لتقليل المقارنات */
    function bucket(dict) {
      var b = {};
      Object.keys(dict).forEach(function (t) { (b[t.length] = b[t.length] || []).push(t); });
      return b;
    }
    /* فهرس القطع: العلبة بتتقرا ناقصة كتير (RUFEN بدل BRUFEN) فبنطابق جزء الكلمة */
    var part = {};
    Object.keys(brand).forEach(function (t) {
      if (t.length < 5) return;
      for (var L = 4; L <= Math.min(6, t.length); L++) {
        for (var i = 0; i + L <= t.length; i++) {
          var sub2 = t.substr(i, L);
          var slot = part[sub2] = part[sub2] || {};
          var tt = slot[t] = tt || {};
          Object.keys(brand[t]).forEach(function (card) { tt[card] = brand[t][card]; });
        }
      }
    });
    /* فهرس عربي: اسم الدوا العربي (أول كلمة) + المادة العلمية العربية */
    var arBrand = {}, arSub = {}, arIngred = {}, arFirst = {};
    MEDS.forEach(function (m) {
      arTokens(m.sa).forEach(function (t) { if (!AR_STOP[t]) arIngred[t] = (arIngred[t] || 0) + 1; });
      var f = arTokens(m.b)[0];
      if (f) arFirst[f] = (arFirst[f] || 0) + 1;
    });
    Object.keys(arIngred).forEach(function (t) {
      if (arIngred[t] >= 2 && arIngred[t] > (arFirst[t] || 0)) arIngred[t] = 1; else delete arIngred[t];
    });
    MEDS.forEach(function (m) {
      var card = [m.b, m.sub, m.str, m.pack].join('|');
      arTokens(m.b).forEach(function (t, i) {
        if (AR_STOP[t]) return;
        var tier1 = (i === 0 && !arIngred[t]);
        if (!tier1 && t.length < 4) return;
        (arBrand[t] = arBrand[t] || {})[card] = (tier1 ? 2 : 1);
      });
      arTokens(m.sa).forEach(function (t) {
        if (AR_STOP[t]) return;
        (arSub[t] = arSub[t] || {})[card] = 1;
      });
    });
    IDX = { brand: brand, sub: sub, ids: ids, brandB: bucket(brand), subB: bucket(sub), part: part,
            bneed: bneed, arBrand: arBrand, arSub: arSub, arBrandB: bucket(arBrand), arSubB: bucket(arSub) };
    return IDX;
  }

  /* ---------- المطابقة ---------- */
  /* الترتيب: الاسم التجاري الأول، وبعده درجته، وبعده طول الاسم، وبعده قوة/عدد العبوة، وبعده عدد الكلمات المطابقة */
  var SUB_CAP = 0.55;      /* المادة العلمية ما تسبقش اسم تجاري، وما تكونش إجابة */
  var PART_CAP = 0.5;      /* قطعة من الاسم (RUFEN) — تتقبل كاسم بس بدرجة واطية */

  /* ---------- نفس الدوا مكرر في الكتالوج ---------- */
  /* الكتالوج فيه سجلات مكررة لنفس الصنف (نفس الاسم الإنجليزي والتركيز والشكل) بس بسعر
     وتاريخ فحص مختلفين — زي بنادول ادفانس ٤٦ جنيه (٣٠/٠٩) و٣١ جنيه (٠٤/١١).
     بنعرض سجل واحد بس: أرخص سعر، ولو الاتنين من غير سعر، الأحدث فحصاً. */
  function chkKey(s) {
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || '').trim());
    return m ? (+m[3]) * 10000 + (+m[2]) * 100 + (+m[1]) : 0;
  }
  function prodKey(m) {
    var en = String(m.en || '').toLowerCase().replace(/\s+/g, ' ').trim();
    var ar = String(m.b || '').replace(/\s+/g, ' ').trim();   /* b = الاسم العربي */
    var name = en || ar;
    /* سجلات من غير أي اسم (٣٠٤٢ سجل في الكتالوج) ما تتجمعش مع بعض — كل واحد لوحده */
    if (!name) return 'id:' + m.id;
    return [name, String(m.str || '').trim(), String(m.form || '').trim()].join('|');
  }
  function betterRec(a, b) {          /* b أحسن من a؟ (a هو الأول في الترتيب) */
    var pa = +a.price || 0, pb = +b.price || 0;
    if (pa > 0 && pb > 0 && pa !== pb) return pb < pa;
    if (pa <= 0 && pb > 0) return true;
    if (pa > 0 && pb <= 0) return false;
    return chkKey(b.chk) > chkKey(a.chk);
  }

  function match(text, limit) {
    var ix = buildIndex();
    var toks = tokens(text);
    var imgNums = nums(text);
    var cards = {};
    function slot(card) {
      var r = cards[card];
      if (!r) r = cards[card] = { b: 0, blen: 0, bn: 0, bwhy: '', bex: false, sub: 0, part: 0, partWhy: '', bw: {}, sw: {}, chars: 0, pos: undefined };
      return r;
    }
    var seen = {};
    toks.forEach(function (w, wi) {
      if (seen[w]) return;
      seen[w] = 1;
      var maxd = w.length >= 9 ? 2 : (w.length >= 7 ? 1 : 0);
      var cands = [];
      [ix.brandB, ix.subB].forEach(function (buck, bi) {
        var dict = bi === 0 ? ix.brand : ix.sub;
        for (var L = w.length - maxd; L <= w.length + maxd; L++) {
          var list = buck[L];
          if (!list) continue;
          for (var i = 0; i < list.length; i++) {
            var t = list[i];
            var d = (t === w) ? 0 : lev(w, t, maxd);
            if (d <= maxd) cands.push({ t: t, d: d, kind: bi === 0 ? 'brand' : 'sub' });
          }
        }
      });
      /* مطابقة جزئية: قطعة من الكلمة اللي اتقرت تطابق اسم تجاري — بتحل الحروف الضايعة في الأول/الآخر */
      if (w.length >= 4) {
        var tried = {};
        for (var Lp = 4; Lp <= Math.min(6, w.length); Lp++) {
          for (var ip = 0; ip + Lp <= w.length; ip++) {
            var piece = w.substr(ip, Lp);
            if (tried[piece]) continue;
            tried[piece] = 1;
            var slotp = ix.part[piece];
            if (!slotp) continue;
            Object.keys(slotp).forEach(function (dt) {
              var cov = piece.length / dt.length;
              if (cov < 0.8) return;
              /* الاسم ينفع بس لو القطعة أول الاسم أو آخره (حرف ضايع من الحد) */
              if (dt.indexOf(piece) !== 0 && dt.slice(-piece.length) !== piece) return;
              if (piece.length < 5) return;
              /* الكلمة اللي اتقرت هي نفسها الاسم التجاري ناقص حرف أو اتنين من الحد
                 («dvance» بدل «advance» — الكاميرا بتاكل أول حرف كتير). دي مش قطعة
                 عابرة في نص، دي الاسم نفسه، فبتتحسب اسم تجاري بدرجة حرف غلط (0.82)
                 بدل ما تتقفل على سقف القطع (0.55) وتختفي من النتايج. */
              if (piece === w && cov >= 0.8) {
                var wt1 = slotp[dt];
                Object.keys(wt1).forEach(function (card) {
                  var rec1 = slot(card);
                  if (wt1[card] > 1) {
                    if (0.82 > rec1.b) { rec1.b = 0.82; rec1.bwhy = dt; }
                    rec1.bw[w] = 1;
                    if (dt.length > rec1.chars) rec1.chars = dt.length;
                    if (rec1.pos === undefined || wi < rec1.pos) rec1.pos = wi;
                  } else {
                    /* كلمة تانية من الاسم (ADVANCE في Panadol Advance): مش الاسم الأول،
                       بس طابقت اسم الدوا — دليل مش كلمة عابرة. */
                    rec1.sw[w] = 1;
                    if (0.82 * 0.9 > rec1.sub) rec1.sub = 0.82 * 0.9;
                  }
                });
                return;
              }
              var sc0 = PART_CAP * cov;
              Object.keys(slotp[dt]).forEach(function (card) {
                var rec = slot(card);
                if (sc0 > rec.part) { rec.part = sc0; rec.partWhy = dt; }
              });
            });
          }
        }
      }
      cands.sort(function (a, b) { return a.d - b.d || b.t.length - a.t.length; });
      cands.slice(0, 6).forEach(function (c) {
        var dict = c.kind === 'brand' ? ix.brand : ix.sub;
        var base = (c.d === 0 ? 1 : (c.d === 1 ? 0.82 : 0.66));
        Object.keys(dict[c.t]).forEach(function (card) {
          var rec = slot(card);
          var wgt = dict[c.t][card];
          /* الدرجة الأولى للاسم التجاري بس (أول كلمة ومش مادة علمية). مفيش boost */
          if (c.kind === 'brand' && wgt > 1) {
            if (c.d === 0) rec.bex = true;
            if (base > rec.b) { rec.b = base; rec.bwhy = c.t; }
            rec.bw[w] = 1; rec.bn++;
            if (c.t.length > rec.chars) rec.chars = c.t.length;
            if (rec.pos === undefined || wi < rec.pos) rec.pos = wi;
          } else {
            rec.sw[w] = 1;
            if (base * 0.9 > rec.sub) rec.sub = base * 0.9;
          }
        });
      });
    });
    /* ---------- كلمات عربية (نفس القواعد: الاسم التجاري بس هو اللي يفوز) ---------- */
    var seenA = {};
    arTokens(text).forEach(function (w, wi) {
      if (seenA[w]) return;
      seenA[w] = 1;
      var maxd = w.length >= 8 ? 2 : (w.length >= 5 ? 1 : 0);
      var cands = [];
      [ix.arBrandB, ix.arSubB].forEach(function (buck, bi) {
        var dict = bi === 0 ? ix.arBrand : ix.arSub;
        for (var L = w.length - maxd; L <= w.length + maxd; L++) {
          var list = buck[L];
          if (!list) continue;
          for (var i = 0; i < list.length; i++) {
            var t = list[i];
            var d = (t === w) ? 0 : lev(w, t, maxd);
            if (d <= maxd) cands.push({ t: t, d: d, kind: bi === 0 ? 'brand' : 'sub' });
          }
        }
      });
      cands.sort(function (a, b) { return a.d - b.d || b.t.length - a.t.length; });
      cands.slice(0, 6).forEach(function (c) {
        var dict = c.kind === 'brand' ? ix.arBrand : ix.arSub;
        var base = (c.d === 0 ? 1 : (c.d === 1 ? 0.82 : 0.66));
        /* الاسم العربي لازم يتقرا صح: حرف واحد غلط مسموح بس في اسم طويل */
        if (c.kind === 'brand' && c.d > 0 && !(c.d === 1 && c.t.length >= 7)) base = 0.5;
        Object.keys(dict[c.t]).forEach(function (card) {
          var rec = slot(card);
          var wgt = dict[c.t][card];
          if (c.kind === 'brand' && wgt > 1) {
            if (c.d === 0) rec.bex = true;
            if (base > rec.b) { rec.b = base; rec.bwhy = c.t; }
            rec.bw[w] = 1; rec.bn++;
            if (c.t.length > rec.chars) rec.chars = c.t.length;
            if (rec.pos === undefined || wi < rec.pos) rec.pos = wi;
          } else {
            rec.sw[w] = 1;
            if (base * 0.9 > rec.sub) rec.sub = base * 0.9;
          }
        });
      });
    });

    var out = [];
    Object.keys(cards).forEach(function (card) {
      var r = cards[card], m = ix.ids[card];
      if (!m) return;
      var variant = 0, cn = nums(m.en + ' ' + (m.str || '') + ' ' + (m.pack || '')), k;
      for (k in cn) { if (imgNums[k]) variant++; }
      var brand = r.b;
      /* الدليل: كلمة اسم تجاري واحدة ممكن تكون كلمة عابرة في نص مش دوا
         (Magic على علبة كوكاكولا). evid=2 يعني دليل حقيقي:
         كلمتين من الاسم، أو كلمة + رقم/تركيز من العلبة، أو الاسم + المادة العلمية.
         evid=1 يعني كلمة واحدة وخلاص — دي مش كفاية تبقى «تطابق»، بترجع احتمالات بس. */
      var need = (ix.bneed && ix.bneed[card]) || 1;
      /* كلمات مختلفة من الصورة طابقت الاسم (مش كلمة واحدة طابقت حاجتين) */
      var bwords = Object.keys(r.bw || {}).length;
      /* مطابقة المادة العلمية تبقى دليل بس لو جاية من كلمة تانية غير كلمة الاسم
         (سجلات كتير المادة العلمية فيها نفس اسم المنتج، فمش دليل) */
      var subOther = false;
      Object.keys(r.sw || {}).forEach(function (w) { if (!r.bw[w]) subOther = true; });
      var evid = 0;
      if (r.b > 0) evid = (bwords >= 2 || variant >= 1 || subOther) ? 2 : 1;
      var s0 = brand > 0 ? Math.min(1, brand) : Math.min(SUB_CAP, Math.max(r.sub, r.part));
      out.push({
        m: m, card: card, need: need, evid: evid,
        conf: (r.b > 0 && evid >= 2 && !!r.bex && s0 >= 0.74),
        brand: brand, brandOnly: r.b,
        s: s0,
        eligible: r.b > 0,
        why: r.b > 0 ? r.bwhy : (r.part > 0 ? r.partWhy : ''),
        kind: r.b > 0 ? 'brand' : (r.part > 0 ? 'part' : 'sub'),
        blen: r.b > 0 ? r.blen : 0, bn: bwords, exact: !!r.bex, variant: Math.min(variant, 3),
        chars: r.chars || 0, pos: (r.pos === undefined ? 999 : r.pos)
      });
    });
    out.sort(function (a, b) {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      /* كلمة واحدة من الاسم (حتى لو مطابقة تمامًا) مش أقوى من كلمتين من اسم الدوا اللي على العلبة.
         «Panadol dvance» كانت بتطلع بنادول اكسترا/جوينت/ساينس قبل بنادول ادفانس،
         لأن «panadol» لوحدها بتدي 1.00 و«dvance» بتدي 0.82. الدليل (كلمتين) بيسبق الدرجة. */
      if (b.s >= 0.74 && a.s >= 0.74 && (b.evid >= 2 ? 1 : 0) !== (a.evid >= 2 ? 1 : 0)) return b.evid >= 2 ? 1 : -1;
      if (b.bn !== a.bn) return b.bn - a.bn;
      if (b.s !== a.s) return b.s - a.s;
      /* تعادل في الدرجة: الأدلة الأكتر بتفوز — عدد الكلمات المختلفة اللي طابقت الاسم،
         وبعدها الاسم اللي ظهر أول في الصورة، وبعدها اللي اتطابق من اسمه حروف أكتر.
         مش الترتيب الأبجدي. */
      if (a.pos !== b.pos) return a.pos - b.pos;
      if (b.chars !== a.chars) return b.chars - a.chars;
      /* نفس الاسم: قوة/عدد العبوة اللي في الصورة هي اللي تفرّق بين التركيزات */
      if (b.variant !== a.variant) return b.variant - a.variant;
      return a.card < b.card ? -1 : 1;
    });
    /* نفس الصنف مكرر في الكتالوج: سجل واحد بس، أرخص سعر (أو الأحدث فحصاً) هو اللي بيتعرض.
       مكان السجل ودرجة مطابقته بيفضلوا من أول ظهور، عشان الترتيب ما يتغيّرش. */
    var seenName = {}, uniq = [];
    out.forEach(function (x) {
      var k = prodKey(x.m);
      var prev = seenName[k];
      if (prev) {
        if (betterRec(prev.m, x.m)) prev.m = x.m;
        if (x.evid > prev.evid) { prev.evid = x.evid; prev.conf = prev.conf || x.conf; }
        return;
      }
      seenName[k] = x;
      uniq.push(x);
    });
    var top = uniq.slice(0, limit || 3);
    /* اسمين تجاريين مختلفين بنفس الدليل بالظبط = مفيش إجابة، بنرفض بدل ما نختار بالأبجدية.
       ونفس الاسم بتركيز وشكل واحد بس شركة مصنعة مختلفة (سيفوتاكس فيه أكتر من شركة) = مش واثقين. */
    var UNITW = {mg:1,g:1,gm:1,gr:1,ml:1,l:1,iu:1,mcg:1,tab:1,tabs:1,tablet:1,tablets:1,cap:1,caps:1,capsule:1,capsules:1,
      susp:1,suspension:1,syrup:1,syr:1,vial:1,vials:1,amp:1,ampoule:1,ampoules:1,oint:1,ointment:1,cream:1,gel:1,emulgel:1,
      drops:1,drop:1,supp:1,supps:1,sachet:1,sachets:1,pwd:1,powder:1,oral:1,iv:1,im:1,fc:1,xr:1,sr:1,mr:1,ds:1,forte:1,
      bottle:1,pack:1,strip:1,strips:1,ea:1,each:1,
      'مجم':1,'جم':1,'مل':1,'قرص':1,'اقراص':1,'كبسول':1,'كبسوله':1,'كبسولات':1,'شراب':1,'فيال':1,'امبول':1,'مرهم':1,'كريم':1,
      'جل':1,'نقط':1,'لبوس':1,'اكياس':1,'معلق':1,'بودره':1,'فموي':1,'عضل':1,'وريد':1,'وريدي':1};
    function arNorm(t) {
      return String(t || '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[\u0640\u064B-\u0652]/g, '');
    }
    /* بصمة الشركة/النسخة: اللي فاضل من الاسم الإنجليزي بعد شيل البراند والجرعة والوحدة،
       وبعد شيل أي كلمة ظهرت فعلًا في الصورة (لو الكلمة مقروءة يبقى الصف مش متبهدل بصف تاني). */
    var imgToks = {};
    toks.forEach(function (w) { imgToks[w] = 1; });
    function makerSig(m, why) {
      var seen = {}, w = String(why || '').toLowerCase();
      String((m && m.en) || '').toLowerCase().split(/[^0-9a-z%]+/).forEach(function (t) {
        if (!t || t.length < 2) return;
        if (/\d/.test(t)) return;
        if (UNITW[t]) return;
        if (t === w) return;
        if (imgToks[t]) return;   /* الكلمة دي اتقرات من العلبة، فهي دليل مش لبس */
        seen[t] = 1;
      });
      return Object.keys(seen).sort().join('+');
    }
    function samePack(a, b) {
      var fa = arNorm(String((a.m && a.m.str) || '')).replace(/\s+/g, ' ').trim();
      var fb = arNorm(String((b.m && b.m.str) || '')).replace(/\s+/g, ' ').trim();
      if (fa !== fb) return false;
      var ga = arNorm(String((a.m && a.m.form) || '')).replace(/\s+/g, ' ').trim();
      var gb = arNorm(String((b.m && b.m.form) || '')).replace(/\s+/g, ' ').trim();
      return ga === gb;
    }
    var ambiguous = false, tie = false;
    if (top.length > 1 && top[0].eligible && top[1].eligible) {
      var A0 = top[0], B0 = top[1];
      if (String(A0.why || '') !== String(B0.why || '')) {
        if (A0.s === B0.s && (A0.evid >= 2 ? 1 : 0) === (B0.evid >= 2 ? 1 : 0) &&
            A0.bn === B0.bn && A0.pos === B0.pos && A0.chars === B0.chars) ambiguous = true;
      } else if (A0.s === B0.s && samePack(A0, B0) && makerSig(A0.m, A0.why) !== makerSig(B0.m, B0.why)) {
        tie = true;   /* نفس الاسم والتركيز والشكل، شركة مختلفة: مينفعش نأكد */
      }
    }
    /* الواجهة بتقرا conf لكل مرشح، فلازم قرار التعادل/الغموض يوصلها كمان */
    if ((ambiguous || tie) && top.length) top.forEach(function (x) { x.conf = false; });
    return {
      raw: text, tokens: toks, top: top,
      ambiguous: ambiguous, tie: tie,
      refuse: !(top[0] && top[0].eligible) || ambiguous
    };
  }

  /* ---------- الواجهة ---------- */
  function scan(file, onProgress) {
    cancelled = false;
    var job = prepAll(file).then(function (imgs) {
      if (cancelled) throw new Error('cancel');
      return getWorker(onProgress).then(function (w) {
        var jobs = [{ img: imgs.full, psm: OPTS.psm }];
        if (imgs.strip) jobs.push({ img: imgs.strip, psm: OPTS.stripPsm || '6' });
        /* لو القص التلقائي اختار المنطقة الغلط (خلفية بيضا وملصق سعر على جنب) النص بيطلع قليل،
           فبنعيد القراءة على الصورة كلها من غير قص. */
        if (imgs.frame && OPTS.retryFrame !== false) jobs.push({ img: imgs.frame, psm: OPTS.psm, retry: true });
        var texts = [], chain = Promise.resolve();
        jobs.forEach(function (j) {
          chain = chain.then(function () {
            return w.setParameters({ tessedit_pageseg_mode: j.psm }).then(function () {
              return w.recognize(j.img);
            });
          }).then(function (r) {
            var tx = (r && r.data && r.data.text) || '';
            if (j.retry) {
              var haveLetters = (texts.join(' ').match(/[A-Za-z\u0621-\u064A]/g) || []).length;
              if (haveLetters >= 14) return;   /* القص نجح، مش محتاجين الصورة كلها */
            }
            texts.push(tx);
          });
        });
        var arChain = Promise.resolve();
        if (OPTS.arabic !== false) {
          /* العربي: العلبة كلها مكبّرة ٢×، بموديل ara+eng، بمرحلتين (sparse + block)، وبناخد اتحاد الكلمتين */
          var arImgs = [];
          if (imgs.full2) arImgs.push({ img: imgs.full2, psm: OPTS.arPsm || '11' });
          if (imgs.strip) arImgs.push({ img: imgs.strip, psm: OPTS.arBlockPsm || '6' });
          arImgs.forEach(function (aj) {
            arChain = arChain.then(function () {
              return getArWorker(onProgress).then(function (aw) {
                return aw.setParameters({ tessedit_pageseg_mode: aj.psm, preserve_interword_spaces: '1' }).then(function () {
                  return aw.recognize(aj.img);
                });
              }).then(function (r) {
                var m = String((r && r.data && r.data.text) || '');
                var runs = (m.match(/[\u0621-\u064A][\u0621-\u064A0-9 ]{2,}/g) || []);
                var arOnly = runs.join(' ');
                var arCount = (arOnly.match(/[\u0621-\u064A]/g) || []).length;
                /* بناخد العربي بس، وبشرط إن الموديل قرا عربي فعلاً — اللاتيني في المخرجات هنا تشويش */
                if (arCount >= (OPTS.arMinChars || 8)) texts.push(arOnly);
                window.ARSTAT = { chars: arCount, text: arOnly.slice(0, 400) };
              }).catch(function (e) { console.error('ARPASS ' + ((e && e.message) || e)); });
            });
          });
        }
        return arChain.then(function () { return chain; }).then(function () {
          if (cancelled) throw new Error('cancel');
          var text = texts.join('\n');
          var res = match(text, 3);
          res.image = imgs.full;
          res.confident = !!(res.top[0] && res.top[0].conf) && !res.ambiguous && !res.tie && !res.refuse;
          return res;
        });
      });
    });
    /* وعد بيلغي: دوس إلغاء → بيرجع فوراً بدل ما يستنى الوركر يخلص */
    return new Promise(function (res, rej) {
      cancelCb = function () { rej(new Error('cancel')); };
      job.then(function (v) { if (cancelCb) { cancelCb = null; res(v); } },
               function (e) { if (cancelCb) { cancelCb = null; rej(e); } });
    });
  }

  return { scan: scan, cancel: cancel, match: match, prep: prepImage, prepAll: prepAll, loadLib: loadLib, configure: configure, opts: function () { return OPTS; } };
})();
