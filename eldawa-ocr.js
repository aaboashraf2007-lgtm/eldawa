/* الدوا — قارئ علبة الدوا (OCR + مطابقة ضبابية)
   ==========================================
   بيشتغل جوّه المتصفح بالكامل: مفيش سيرفر، مفيش مفتاح API، ومفيش نت بعد أول تحميل.
   - tesseract.js (wasm) بيقرا النص اللاتيني من صورة العلبة.
   - مطابقة ضبابية (Levenshtein) على أسماء ٢٩٢٥ دوا + المواد العلمية في data.js.
   - بيرجّع أحسن ٣ مرشّحين + النص اللي اتقري، والقرار النهائي للمستخدم (شاشة تأكيد).
*/
window.EldawaOCR = (function () {
  /* المسار بيتغيّر تلقائيًا: مجلد ocr/ لو موجود، وإلا جنب الملف نفسه */
  var BASE = 'ocr/';
  var VER = '?v=4';
  var LIB = BASE + 'tesseract.min.js' + VER;
  var workerP = null, libP = null, IDX = null;
  /* إعدادات القراءة — بتتظبط من صفحة القياس، والتطبيق بيستخدم الافتراضي */
  var OPTS = { psm: '11', whitelist: '', sharpen: true, minSide: 1400, passes: ['11','6'] };
  function configure(o) {
    var k; for (k in (o || {})) OPTS[k] = o[k];
    if (workerP) { workerP.then(function (w) { try { w.terminate(); } catch (e) {} }).catch(function () {}); workerP = null; }
    return OPTS;
  }

  /* ---------- تحميل المكتبة عند أول استخدام ---------- */
  function loadLib() {
    if (window.Tesseract) return Promise.resolve();
    if (libP) return libP;
    libP = new Promise(function (res, rej) {
      function attempt(src, isRetry) {
        var s = document.createElement('script');
        s.src = src; s.async = true;
        s.onload = function () { res(); };
        s.onerror = function () {
          if (!isRetry) { BASE = ''; LIB = 'tesseract.min.js' + VER; attempt(LIB, true); return; }
          libP = null; rej(new Error('lib'));
        };
        document.head.appendChild(s);
      }
      attempt(LIB, false);
    });
    return libP;
  }

  function getWorker(onProgress) {
    if (workerP) return workerP;
    workerP = loadLib().then(function () {
      return Tesseract.createWorker('eng', 1, {
        workerPath: BASE + 'worker.min.js' + VER,
        corePath: BASE + 'tesseract-core-simd-lstm.wasm.js' + VER,
        langPath: BASE || './',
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

  /* ---------- تجهيز الصورة: تصغير/تكبير + رمادي + شد التباين ---------- */
  function prepImage(file, maxSide) {
    maxSide = maxSide || OPTS.minSide;
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.width, h = img.height, long = Math.max(w, h);
        var sc = long > maxSide ? maxSide / long : (long < maxSide ? Math.min(4, maxSide / long) : 1);
        var cw = Math.round(w * sc), ch = Math.round(h * sc);
        var c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        var ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        var d = ctx.getImageData(0, 0, cw, ch), p = d.data, i, g;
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
          for (var y = 1; y < ch - 1; y++) {
            for (var x = 1; x < cw - 1; x++) {
              var o = y * cw + x;
              var val = 5 * src[o] - src[o - 1] - src[o + 1] - src[o - cw] - src[o + cw];
              var q = (y * cw + x) * 4;
              val = val < 0 ? 0 : (val > 255 ? 255 : val);
              p[q] = p[q + 1] = p[q + 2] = val;
            }
          }
        }
        ctx.putImageData(d, 0, 0);
        var data = c.toDataURL('image/jpeg', 0.92);
        URL.revokeObjectURL(url);
        res(data);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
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
    pharco:1, eva:1, mina:1, sigma:1, medical:1, pharma:1, pharmaceuticals:1, industries:1, co:1 };
  var MIN = 4;

  function tokens(s) {
    return String(s || '').toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter(function (t) { return t.length >= MIN; });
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
    var brand = {}, sub = {}, ids = {};
    MEDS.forEach(function (m) {
      var card = [m.b, m.sub, m.str, m.pack].join('|');
      ids[card] = m;
      var bt = tokens(m.en);
      bt.forEach(function (t, i) {
        if (STOP[t]) return;
        if (i > 0 && t.length < 6) return;
        (brand[t] = brand[t] || {})[card] = (i === 0 ? 2 : 1);
      });
      tokens(m.sub).forEach(function (t) {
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
    /* فهرس القطع: العلبة بتتقرا ناقصة كتير (SULTA بدل SULTAN) فبنطابق جزء الكلمة */
    var part = {};
    Object.keys(brand).forEach(function (t) {
      if (t.length < 5) return;
      for (var L = 4; L <= Math.min(6, t.length); L++) {
        for (var i = 0; i + L <= t.length; i++) {
          var sub2 = t.substr(i, L);
          var slot = part[sub2] = part[sub2] || {};
          var tt = slot[t] = slot[t] || {};
          Object.keys(brand[t]).forEach(function (card) { tt[card] = brand[t][card]; });
        }
      }
    });
    IDX = { brand: brand, sub: sub, ids: ids, brandB: bucket(brand), subB: bucket(sub), part: part };
    return IDX;
  }

  /* ---------- المطابقة ---------- */
  function match(text, limit) {
    var ix = buildIndex();
    var toks = tokens(text);
    var scores = {};      /* card -> {s, why} */
    var seen = {};
    toks.forEach(function (w) {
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
      /* مطابقة جزئية: أي جزء من الكلمة اللي اتقرت يطابق جزء من اسم تجاري */
      if (w.length >= 4) {
        var tried = {};
        for (var Lp = 4; Lp <= Math.min(6, w.length); Lp++) {
          for (var ip = 0; ip + Lp <= w.length; ip++) {
            var piece = w.substr(ip, Lp);
            if (tried[piece]) continue;
            tried[piece] = 1;
            var slot = ix.part[piece];
            if (!slot) continue;
            Object.keys(slot).forEach(function (dt) {
              var cov = piece.length / dt.length;
              if (cov < 0.6) return;
              var sc0 = 0.45 * cov;
              Object.keys(slot[dt]).forEach(function (card) {
                var rec = scores[card];
                if (!rec) rec = scores[card] = { best: 0, n: 0, why: dt, kind: 'part' };
                if (sc0 > rec.best) { rec.best = sc0; rec.why = dt; rec.kind = 'part'; }
                rec.n++;
              });
            });
          }
        }
      }
      cands.sort(function (a, b) { return a.d - b.d || b.t.length - a.t.length; });
      cands.slice(0, 6).forEach(function (c) {
        var dict = c.kind === 'brand' ? ix.brand : ix.sub;
        var base = (c.d === 0 ? 1 : (c.d === 1 ? 0.82 : 0.66)) * (c.kind === 'brand' ? 1 : 0.9);
        Object.keys(dict[c.t]).forEach(function (card) {
          var wgt = dict[c.t][card];
          var sc = base * (c.kind === 'brand' ? (wgt > 1 ? 1 : 0.94) : 1);
          var rec = scores[card];
          if (!rec) rec = scores[card] = { best: 0, n: 0, why: c.t, kind: c.kind };
          if (sc > rec.best) { rec.best = sc; rec.why = c.t; rec.kind = c.kind; }
          rec.n++;
        });
      });
    });
    /* الدوا اللي اتطابق عليه أكتر من كلمة (اسم + مادة) بياخد دفعة صغيرة */
    var out = Object.keys(scores).map(function (card) {
      var r = scores[card];
      /* كل كلمة زيادة بتطابق نفس الدوا بتزوّد الثقة شوية (اسم + مادة أحسن من اسم لوحده) */
      var s = Math.min(1, r.best * (1 + 0.14 * Math.min(3, r.n - 1)));
      return { m: ix.ids[card], s: s, why: r.why, kind: r.kind, card: card };
    });
    out.sort(function (a, b) { return b.s - a.s; });
    /* نفس الدوا بتركيزات مختلفة: نخلي الأقوى بس لكل اسم تجاري */
    var seenName = {}, uniq = [];
    out.forEach(function (x) {
      if (!x.m) return;
      var k = x.m.b + '|' + x.m.str;
      if (seenName[k]) return;
      seenName[k] = 1;
      uniq.push(x);
    });
    return { raw: text, tokens: toks, top: uniq.slice(0, limit || 3) };
  }

  /* ---------- الواجهة ---------- */
  function scan(file, onProgress) {
    return prepImage(file).then(function (dataUrl) {
      return getWorker(onProgress).then(function (w) {
        var passes = (OPTS.passes && OPTS.passes.length) ? OPTS.passes : [OPTS.psm];
        var texts = [], chain = Promise.resolve();
        passes.forEach(function (psm) {
          chain = chain.then(function () {
            return w.setParameters({ tessedit_pageseg_mode: psm }).then(function () {
              return w.recognize(dataUrl);
            });
          }).then(function (r) {
            texts.push((r && r.data && r.data.text) || '');
          });
        });
        return chain.then(function () {
          var text = texts.join('\n');
          var res = match(text, 3);
          res.image = dataUrl;
          res.confident = !!(res.top[0] && res.top[0].s >= 0.74);
          return res;
        });
      });
    });
  }

  return { scan: scan, match: match, prep: prepImage, loadLib: loadLib, configure: configure, opts: function () { return OPTS; } };
})();
