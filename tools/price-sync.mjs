#!/usr/bin/env node
/**
 * price-sync.mjs — keep الدوا's prices current from egyptdwa.com, and refuse to publish
 * a price that cannot be tied to the exact pack in the row.
 *
 * Source: egyptdwa.com — public drug list pages (/drugs?letter=..&page=..) and drug pages
 * (/m/{id}). robots.txt allows both. The per-drug id is in each catalogue row's image
 * filename (see cat_remote.py, which built the catalogue).
 *
 * What one run does:
 *   1. reads every page of the public drug list (one card per drug: Arabic name, price, date)
 *   2. checks every row's identity: the pack count in the Arabic label, in the English
 *      name, in the row id and in the source's own label must agree
 *   3. rows that fail get NO price («السعر غير متاح») — never a number for another pack
 *   4. for a row whose price moved, reads its drug page and applies four guards:
 *        - the pack counts on the page must agree with the row
 *        - the source's own price date must be no older than STALE_DAYS
 *        - a move of more than JUMP% needs the source to have recorded the change itself
 *        - the list price and the drug page price must be the same number
 *   5. rows listed in data/price-overrides.json are prices verified outside egyptdwa
 *      (a pharmacy listing, an owner's decision); the sync never overwrites them
 *   6. records real price changes in data/price-history.json and writes data/price-sync.json
 *      plus data/price-audit.json (what the identity check found, with reasons)
 *
 * Rules — it never invents a price:
 *   - a row the source no longer lists keeps its last price AND its old date, so the site
 *     shows that price as old, never as fresh
 *   - a row whose labels disagree about the pack loses its price: we cannot tell which
 *     pack the number belongs to, and a wrong price is worse than no price
 *   - if this run matches far fewer rows than the last run did, it aborts and writes
 *     nothing; the site keeps the last good data
 *
 * Usage:
 *   node tools/price-sync.mjs              # refresh everything
 *   node tools/price-sync.mjs --dry        # same work, print what would change, write nothing
 *   node tools/price-sync.mjs --verify=25  # spot-check 25 rows against their drug pages
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const CAT = path.join(ROOT, 'data/catalogue.json');
const HIST = path.join(ROOT, 'data/price-history.json');
const SYNC = path.join(ROOT, 'data/price-sync.json');
const AUDIT = path.join(ROOT, 'data/price-audit.json');
const OVERRIDES = path.join(ROOT, 'data/price-overrides.json');
const BASE = 'https://egyptdwa.com';
const UA = 'Mozilla/5.0 (compatible; eldawa-price-sync/2.0; +https://aaboashraf2007-lgtm.github.io/eldawa/)';
const CONC = 6;
const JUMP = 60;        // a move bigger than this needs the source's own change record
const STALE_DAYS = 365; // a price the source has not checked in a year is not current

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const VERIFY = (argv.find((a) => a.startsWith('--verify=')) || '').split('=')[1];

const CACHE = process.env.PRICE_CACHE || path.join(os.tmpdir(), 'eldawa-price-cache');
fs.mkdirSync(CACHE, { recursive: true });

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 3) {
  const key = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex'));
  try {
    const st = fs.statSync(key);
    if (Date.now() - st.mtimeMs < 6 * 3600 * 1000) return fs.readFileSync(key, 'utf8');
  } catch {}
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 30000);
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
      clearTimeout(to);
      if (res.status === 200) {
        const body = await res.text();
        try { fs.writeFileSync(key, body); } catch {}
        return body;
      }
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) { await sleep(1500 * (i + 1)); continue; }
      return null;
    } catch {
      await sleep(1000 * (i + 1));
    }
  }
  return null;
}

async function pool(items, worker, conc = CONC) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(conc, items.length) }, async () => {
      while (i < items.length) { const k = i++; out[k] = await worker(items[k], k); }
    })
  );
  return out;
}

const strip = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/* ---------------------------------------------------------------- pack identity */
const AR = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const TAIL = '(?![a-z\\u0621-\\u064a])';
const SOLID = '(?:اقراص|أقراص|قراص|قرصا|قرص|tabs?|tablets?|caplets?)';
const CAP = '(?:كبسولات|كبسوله|كبسولة|كبسول|كبس|capsules?|caps?|cap)';
const AMP = '(?:امبولات|أمبولات|امبوله|امبول|أمبول|فيال|vials?|ampoules?|ampoule|amps?|amp)';
const SACH = '(?:اكياس|أكياس|كيس|sachets?)';
const PIECE = '(?:قطعه|قطعة|وحدات|units|doses?)';
const VOL = '(?:ملل|مل|ml)';
const WGT = '(?:جرام|جم|gm|gr|g)';
const STR = '(?:mg|مجم|ملجم|mcg|ميكروجرام|µg|%|iu|i\\.\\s?u\\.?|وحدة دولية|وحده دوليه)';

function cleanLabel(text) {
  let t = AR(text).toLowerCase().replace(/&amp;/g, '&');
  t = t.replace(/(\d)\.(\d{3})(?![0-9])/g, '$1$2').replace(/(\d),(\d{3})(?![0-9])/g, '$1$2');
  t = t.replace(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${STR}\\s*/\\s*(\\d+(?:[.,]\\d+)?)\\s*${VOL}${TAIL}`, 'g'), ' ');
  return t;
}
function strengths(text) {
  const t = cleanLabel(text); const out = new Set();
  for (const m of t.matchAll(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${STR}${TAIL}`, 'g'))) out.add(parseFloat(m[1].replace(',', '.')));
  return out;
}
function grab(t, rx) {
  const out = new Set();
  for (const m of t.matchAll(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*[*/]?\\s*${rx}${TAIL}`, 'g'))) out.add(parseFloat(m[1].replace(',', '.')));
  return out;
}
/** pack facts of one label; numbers that are really strengths (also seen in `other`) are ignored */
function packOf(text, other = '') {
  const t = cleanLabel(text);
  const st = new Set([...strengths(t), ...strengths(other)]);
  const keep = (s) => [...s].filter((x) => !st.has(x)).sort((a, b) => a - b);
  return {
    oral: keep(new Set([...grab(t, SOLID), ...grab(t, CAP)])),
    amp: keep(new Set([...grab(t, AMP), ...grab(t, SACH), ...grab(t, PIECE)])),
    ml: keep(grab(t, VOL)),
    g: keep(grab(t, WGT)),
  };
}
function idPack(slug) {
  let s = String(slug || '').toLowerCase();
  s = s.replace(/(?<![0-9])([0-2])-(\d)-(ml|g)(?![a-z])/g, '$1.$2 $3');
  s = s.replace(/-?\d+\s*-?mg\s*-?\s*\d+\s*-?ml/g, ' ');
  const out = { oral: new Set(), amp: new Set(), ml: new Set(), g: new Set() };
  for (const m of s.matchAll(/(\d+(?:[.,]\d+)?)\s*-?\s*(tabs?|tablets?|caplets?|caps?|capsules?|amps?|ampoules?|vials?|sachets?|ml|gms?|g)(?![a-z])/g)) {
    const n = parseFloat(m[1].replace(',', '.')); const u = m[2];
    if (/^(tab|tablet|caplet|cap|capsule)/.test(u)) out.oral.add(n);
    else if (/^(amp|ampoule|vial|sachet)/.test(u)) out.amp.add(n);
    else if (u === 'ml') out.ml.add(n);
    else if (/^g/.test(u)) out.g.add(n);
  }
  return { oral: [...out.oral].sort((a, b) => a - b), amp: [...out.amp].sort((a, b) => a - b), ml: [...out.ml].sort((a, b) => a - b), g: [...out.g].sort((a, b) => a - b) };
}
const single = (v) => (Array.isArray(v) && v.length === 1 ? v[0] : null);
/** a source with no count, or several numbers, has no opinion about the pack */
function agree(a, b) {
  for (const k of ['oral', 'amp']) {
    const x = single(a[k]); const y = single(b[k]);
    if (x !== null && y !== null && x !== y) return false;
  }
  return true;
}
/** the row's own labels, its id and the source's label must all describe the same pack */
function identityOk(row, I, card) {
  const ar = row[I.ar]; const en = row[I.en]; const id = row[I.id];
  const Pa = packOf(ar, en); const Pe = packOf(en, ar); const Pi = idPack(id);
  if (!agree(Pa, Pe) || !agree(Pa, Pi) || !agree(Pe, Pi)) return false;
  if (card) { const Pc = packOf(card.ar, ar); if (!agree(Pc, Pa) || !agree(Pc, Pe)) return false; }
  return true;
}

/* ---------------------------------------------------------------- source parsing */
const CARD = /href="\/m\/(\d+)"([\s\S]{0,2000}?)<\/a>/g;
function parseCards(html) {
  const out = [];
  if (!html) return out;
  CARD.lastIndex = 0;
  let m;
  while ((m = CARD.exec(html))) {
    const did = m[1]; const blk = m[2];
    const name = /drug-card-name[^>]*>([\s\S]*?)<\/span>/.exec(blk);
    const pr = /<b[^>]*>\s*([\d.,]+)\s*جنيه/.exec(blk);
    const dt = /تحديث\s*(\d{1,2}\/\d{1,2}\/\d{4})/.exec(blk);
    if (!name) continue;
    out.push({ did, ar: strip(name[1]), price: pr ? parseFloat(pr[1].replace(/,/g, '')) : null, upd: dt ? dt[1] : '' });
  }
  return out;
}
/** one drug page: its own Arabic/English name, price, price date, and whether it ever recorded a change */
function parseDrugPage(html) {
  if (!html) return null;
  const ar = /<th>\s*الاسم العربي\s*<\/th>\s*<td[^>]*>([\s\S]{0,160}?)<\/td>/.exec(html);
  const en = /<th>\s*الاسم الإنجليزي\s*<\/th>\s*<td[^>]*>([\s\S]{0,200}?)<\/td>/.exec(html);
  const pr = /class="fs-2 fw-bold">\s*([\d.,]+)\s*</.exec(html) || /####\s*([\d.,]+)\s*جنيهاً/.exec(html);
  const dd = /data-price-date="(\d{4})-(\d{2})-(\d{2})"/.exec(html) || /تم تحديث سعر هذا الدواء بتاريخ\s*(\d{4})-(\d{2})-(\d{2})/.exec(html);
  const chk = dd ? `${dd[3]}/${dd[2]}/${dd[1]}` : '';
  return {
    ar: ar ? strip(ar[1]) : '',
    en: en ? strip(en[1]) : '',
    price: pr ? parseFloat(pr[1].replace(/,/g, '')) : null,
    chk,
    changeRecorded: !/لم نسجّل أي تغيير/.test(html),
  };
}

function idFromImg(img) {
  const m = /-(\d+)\.(?:jpg|jpeg|png|webp)$/i.exec(String(img || ''));
  return m ? m[1] : null;
}
function dnum(s) {
  const p = String(s || '').split('/');
  return p.length === 3 ? +p[2] * 10000 + +p[1] * 100 + +p[0] : 0;
}
const daysOld = (s) => {
  const p = String(s || '').split('/');
  if (p.length !== 3) return Infinity;
  const d = new Date(+p[2], +p[1] - 1, +p[0]);
  return Math.round((Date.now() - d.getTime()) / 86400000);
};
const today = () => {
  const n = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${p(n.getDate())}/${p(n.getMonth() + 1)}/${n.getFullYear()}`;
};
function nkey(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\w\u0600-\u06FF ]/g, ' ').replace(/\s+/g, ' ').trim()
    .split(' ').sort().join(' ');
}

/* ---------------------------------------------------------------- crawl */
async function crawlCards() {
  const t0 = Date.now();
  const list = await get(BASE + '/drugs');
  if (!list) throw new Error('could not read the drug list index');
  const letters = [...new Set([...list.matchAll(/\/drugs\?letter=([^"'&]+)/g)].map((m) => m[1]))];
  log(`letters: ${letters.length}`);
  const pages = [];
  for (const L of letters) {
    const first = await get(`${BASE}/drugs?letter=${L}`);
    if (!first) continue;
    let mx = 1;
    for (const m of first.matchAll(/page=(\d+)/g)) mx = Math.max(mx, +m[1]);
    mx = Math.min(mx, 600);
    pages.push({ L, p: 1, html: first });
    for (let p = 2; p <= mx; p++) pages.push({ L, p });
  }
  log(`pages: ${pages.length} (${pages.filter((x) => !x.html).length} to fetch)`);
  const todo = pages.filter((x) => !x.html);
  let done = 0;
  await pool(todo, async (job) => {
    job.html = await get(`${BASE}/drugs?letter=${job.L}&page=${job.p}`);
    if (++done % 200 === 0) log(`  fetched ${done}/${todo.length}`);
  });
  const cards = new Map();
  for (const job of pages) for (const c of parseCards(job.html)) cards.set(c.did, c);
  const failed = pages.filter((x) => !x.html).length;
  log(`cards: ${cards.size} in ${Math.round((Date.now() - t0) / 1000)}s (${failed} pages failed)`);
  return { cards, failed, totalPages: pages.length };
}

/* ---------------------------------------------------------------- the run */
async function run({ write }) {
  const { cards } = await crawlCards();
  if (!cards.size) { log('ABORT: no cards parsed; source markup may have changed'); process.exitCode = 1; return null; }

  const cat = JSON.parse(fs.readFileSync(CAT, 'utf8'));
  const keys = cat.keys;
  const ix = (k) => keys.indexOf(k);
  const I = { id: ix('id'), ar: ix('ar'), en: ix('en'), price: ix('price'), chk: ix('chk'), img: ix('img') };

  const ov = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')) : {};
  const hist = fs.existsSync(HIST) ? JSON.parse(fs.readFileSync(HIST, 'utf8')) : { version: 1, currency: 'EGP', snapshots: [], rows: [] };
  hist.rows = hist.rows || [];
  hist.snapshots = hist.snapshots || [];
  const prev = fs.existsSync(SYNC) ? JSON.parse(fs.readFileSync(SYNC, 'utf8')) : null;

  const byName = new Map();
  for (const c of cards.values()) {
    const k = nkey(c.ar);
    if (!k) continue;
    if (byName.has(k)) byName.set(k, null); else byName.set(k, c);
  }

  const stamp = today();
  const stats = { rows: cat.rows.length, matched: 0, byId: 0, byName: 0, pinned: 0, identityFail: 0,
                  updated: 0, samePrice: 0, noPrice: 0, unmatched: 0, raised: 0, lowered: 0,
                  rejected: [], dropped: [], fixed: [] };
  const newRows = [];
  const candidates = [];

  for (const row of cat.rows) {
    const ar = row[I.ar];
    const eid = idFromImg(row[I.img]);
    const card = eid ? cards.get(eid) || null : byName.get(nkey(ar)) || null;
    if (card) { stats.matched++; if (eid && cards.get(eid) === card) stats.byId++; else stats.byName++; }
    else { stats.unmatched++; newRows.push(row); continue; }

    /* 1. a price verified outside the source wins and is never overwritten */
    const pin = ov[row[I.id]];
    if (pin) {
      stats.pinned++;
      row[I.price] = pin.price === undefined ? row[I.price] : pin.price;
      row[I.chk] = pin.chk || '';
      if (pin.ar) row[I.ar] = pin.ar;
      if (pin.en) row[I.en] = pin.en;
      newRows.push(row);
      continue;
    }

    /* 2. the row and the source must describe the same pack */
    if (!identityOk(row, I, card)) {
      stats.identityFail++;
      if (row[I.price] !== null) {
        stats.dropped.push({ id: row[I.id], ar, was: row[I.price], why: 'pack labels disagree' });
      }
      row[I.price] = null;
      row[I.chk] = '';
      newRows.push(row);
      continue;
    }

    const oldPrice = row[I.price];
    if (card.price == null || !(card.price > 0)) {
      stats.noPrice++; row[I.price] = null; row[I.chk] = ''; newRows.push(row); continue;
    }
    const fresh = Math.round(card.price * 100) / 100;
    if (typeof oldPrice === 'number' && oldPrice > 0 && Math.abs(fresh - oldPrice) <= 0.004) {
      stats.samePrice++; newRows.push(row); continue;
    }
    /* 3. a real move: it has to survive the guards on the drug page */
    candidates.push({ row, card, eid, oldPrice, fresh });
    newRows.push(row);
  }

  /* the drug page is read only for rows whose price moved — usually a few dozen a day */
  await pool(candidates, async (c) => {
    const { row, card, eid, oldPrice, fresh } = c;
    const page = eid ? parseDrugPage(await get(`${BASE}/m/${eid}`)) : null;
    const pct = Math.round(((fresh - oldPrice) / oldPrice) * 1000) / 10;
    const reject = (why) => {
      stats.rejected.push({ id: row[I.id], ar: row[I.ar], from: oldPrice, to: fresh, why });
      /* keep the old number with its old date: it stays visible as an old price */
    };
    if (!page) return reject('no drug page');
    if (page.price != null && Math.abs(page.price - card.price) > 0.004) return reject(`list ${card.price} vs page ${page.price}`);
    const Pc = packOf(page.ar, page.en); const Pr = packOf(row[I.ar], row[I.en]);
    if (!agree(Pc, Pr)) return reject('drug page describes another pack');
    if (daysOld(page.chk) > STALE_DAYS) return reject(`source last checked ${page.chk || 'never'}`);
    if (Math.abs(pct) > JUMP && !page.changeRecorded) return reject(`move ${pct}% with no change recorded at the source`);
    /* survived: publish it */
    stats.updated++;
    if (fresh > oldPrice) stats.raised++; else stats.lowered++;
    hist.rows.push([row[I.id], stamp, oldPrice, fresh, pct, fresh > oldPrice ? 'u' : 'd']);
    row[I.price] = fresh;
    row[I.chk] = page.chk || card.upd || stamp;
  }, 4);

  const withPrice = newRows.filter((r) => typeof r[I.price] === 'number').length;
  const nulls = newRows.length - withPrice;
  log(`rows ${stats.rows} | matched ${stats.matched} (id ${stats.byId}, name ${stats.byName}) | pinned ${stats.pinned} | identity fail ${stats.identityFail}`);
  log(`price changed ${stats.updated} (up ${stats.raised}, down ${stats.lowered}) | same ${stats.samePrice} | no price ${nulls} | unmatched ${stats.unmatched}`);
  for (const r of stats.rejected.slice(0, 20)) log(`  kept old: ${r.ar} ${r.from} (source ${r.to}) — ${r.why}`);
  for (const d of stats.dropped.slice(0, 20)) log(`  no price: ${d.ar} (was ${d.was}) — ${d.why}`);

  const floor = prev && prev.matched ? Math.floor(prev.matched * 0.9) : 1000;
  if (stats.matched < floor) {
    log(`ABORT: matched ${stats.matched}, below the floor ${floor} (last run ${prev ? prev.matched : 'n/a'}). Nothing written.`);
    return { ...stats, aborted: true };
  }
  if (!write) { log('dry run: nothing written'); return stats; }

  cat.rows = newRows;
  fs.writeFileSync(CAT, JSON.stringify(cat), 'utf8');

  hist.currency = 'EGP';
  hist.observed_from = hist.observed_from || stamp;
  hist.snapshots.push({ date: stamp, count: stats.matched, changes: stats.updated });
  if (hist.snapshots.length > 400) hist.snapshots = hist.snapshots.slice(-400);
  hist.rows.sort((a, b) => dnum(b[1]) - dnum(a[1]));
  if (hist.rows.length > 5000) hist.rows = hist.rows.slice(0, 5000);
  fs.writeFileSync(HIST, JSON.stringify(hist), 'utf8');

  const meta = {
    source: 'egyptdwa.com', source_url: BASE + '/drugs',
    method: 'public drug list pages + drug pages for rows whose price moved',
    refreshed_at: stamp, refreshed_iso: new Date().toISOString(),
    rows: stats.rows, matched: stats.matched, updated: stats.updated, unchanged: stats.samePrice,
    unmatched: stats.unmatched, no_price: nulls, pinned: stats.pinned,
    identity_fail: stats.identityFail, rejected: stats.rejected.length,
    attribution_ar: 'بيانات الأسعار من إيجيبت دواء', attribution_en: 'Prices from egyptdwa.com',
  };
  fs.writeFileSync(SYNC, JSON.stringify(meta, null, 1), 'utf8');

  const audit = {
    audited_at: stamp, source: 'egyptdwa.com', rows: stats.rows,
    pass_by_id: stats.byId, pass_by_name: stats.byName,
    pinned: stats.pinned, identity_fail: stats.identityFail,
    dropped_now: stats.dropped.length, rejected_now: stats.rejected.length,
    dropped: stats.dropped, rejected: stats.rejected,
  };
  fs.writeFileSync(AUDIT, JSON.stringify(audit, null, 1), 'utf8');
  log(`wrote catalogue.json, price-history.json (${hist.rows.length} rows), price-sync.json, price-audit.json`);
  return stats;
}

async function verifySample(n) {
  const cat = JSON.parse(fs.readFileSync(CAT, 'utf8'));
  const keys = cat.keys;
  const ix = (k) => keys.indexOf(k);
  const rows = cat.rows.filter((r) => idFromImg(r[ix('img')]));
  const pick = [];
  const step = Math.max(1, Math.floor(rows.length / n));
  for (let i = 0; i < rows.length && pick.length < n; i += step) pick.push(rows[i]);
  let ok = 0; const bad = [];
  for (const r of pick) {
    const page = parseDrugPage(await get(`${BASE}/m/${idFromImg(r[ix('img')])}`));
    const p = r[ix('price')];
    if (page && page.price != null && Math.abs(page.price - p) < 0.005) ok++;
    else bad.push(`${r[ix('ar')]}: catalogue ${p} vs page ${page ? page.price : 'n/a'} (${page ? page.chk : '-'})`);
  }
  log(`verify: ${ok}/${pick.length} rows match their drug page exactly`);
  for (const b of bad) log('  MISMATCH ' + b);
}

(async () => {
  if (VERIFY) { await verifySample(+VERIFY); return; }
  const stats = await run({ write: !DRY });
  if (stats && stats.aborted) process.exitCode = 1;
})();
