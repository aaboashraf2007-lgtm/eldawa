#!/usr/bin/env node
/**
 * price-sync.mjs — keep الدوا's prices current from the source the catalogue was built from.
 *
 * Source: egyptdwa.com — public drug directory pages (/drugs?letter=..&page=..).
 * robots.txt allows / and disallows only /api/, /admin, /account, /panel and similar,
 * so the public list is fair game; the per-drug id in each catalogue row's image
 * filename is egyptdwa's /m/{id} (see cat_remote.py, which built the catalogue).
 *
 * What one run does:
 *   1. reads every page of the public drug list
 *   2. builds id -> {price, date the source last checked that price}
 *   3. matches each catalogue row (by drug id, then by Arabic name) and rewrites
 *      its price and its date
 *   4. records only real price changes in data/price-history.json
 *   5. writes data/price-sync.json: when this ran, how many rows it verified
 *
 * Rules — it never invents a price:
 *   - a row the source no longer lists keeps its last price AND its old date, so the
 *     site shows that price as old, never as fresh
 *   - a row the source lists with no price gets price:null, and the site says
 *     «السعر غير متاح» instead of showing a number
 *   - if this run matches far fewer rows than the last run did (source changed shape,
 *     network trouble), it aborts and writes nothing; the site keeps the last good data
 *
 * Usage:
 *   node tools/price-sync.mjs            # refresh everything
 *   node tools/price-sync.mjs --dry      # same crawl, print what would change, write nothing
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
const BASE = 'https://egyptdwa.com';
const UA = 'Mozilla/5.0 (compatible; eldawa-price-sync/1.0; +https://aaboashraf2007-lgtm.github.io/eldawa/)';
const CONC = 6;

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const VERIFY = (argv.find((a) => a.startsWith('--verify=')) || '').split('=')[1];

const CACHE = process.env.PRICE_CACHE || path.join(os.tmpdir(), 'eldawa-price-cache');
fs.mkdirSync(CACHE, { recursive: true });

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 3) {
  /* a page fetched today is reused, so an interrupted crawl resumes where it stopped
     and a re-run costs nothing; the cache lives in tmp and never reaches the repo */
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
      while (i < items.length) {
        const k = i++;
        out[k] = await worker(items[k], k);
      }
    })
  );
  return out;
}

const strip = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/* Arabic name -> comparable key: no diacritics, unified letters, tokens sorted. */
function nkey(s) {
  let t = String(s || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\w\u0600-\u06FF ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.split(' ').sort().join(' ');
}

const CARD = /href="\/m\/(\d+)"([\s\S]{0,2000}?)<\/a>/g;
function parseCards(html) {
  const out = [];
  if (!html) return out;
  CARD.lastIndex = 0;
  let m;
  while ((m = CARD.exec(html))) {
    const did = m[1];
    const blk = m[2];
    const name = /drug-card-name[^>]*>([\s\S]*?)<\/span>/.exec(blk);
    const pr = /<b[^>]*>\s*([\d.,]+)\s*جنيه/.exec(blk);
    const dt = /تحديث\s*(\d{1,2}\/\d{1,2}\/\d{4})/.exec(blk);
    if (!name) continue;
    out.push({
      did,
      ar: strip(name[1]),
      price: pr ? parseFloat(pr[1].replace(/,/g, '')) : null,
      upd: dt ? dt[1] : '',
    });
  }
  return out;
}

/* One drug page: price + the source's own "last checked" date. */
function parseDrugPage(html) {
  if (!html) return null;
  const pr = /class="fs-2 fw-bold">\s*([\d.,]+)\s*</.exec(html);
  const dd = /data-price-date="(\d{4})-(\d{2})-(\d{2})"/.exec(html);
  const price = pr ? parseFloat(pr[1].replace(/,/g, '')) : null;
  let upd = '';
  if (dd) upd = `${dd[3]}/${dd[2]}/${dd[1]}`;
  return { price, upd };
}

function idFromImg(img) {
  const m = /-(\d+)\.(?:jpg|jpeg|png|webp)$/i.exec(String(img || ''));
  return m ? m[1] : null;
}

function dnum(s) {
  const p = String(s || '').split('/');
  return p.length === 3 ? +p[2] * 10000 + +p[1] * 100 + +p[0] : 0;
}
const today = () => {
  const n = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${p(n.getDate())}/${p(n.getMonth() + 1)}/${n.getFullYear()}`;
};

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
    if (++done % 100 === 0) log(`  fetched ${done}/${todo.length}`);
  });

  const cards = new Map();
  for (const job of pages) for (const c of parseCards(job.html)) cards.set(c.did, c);
  const failed = pages.filter((x) => !x.html).length;
  log(`cards: ${cards.size} in ${Math.round((Date.now() - t0) / 1000)}s (${failed} pages failed)`);
  return { cards, failed, totalPages: pages.length };
}

function applyToCatalogue(cards, { write }) {
  const cat = JSON.parse(fs.readFileSync(CAT, 'utf8'));
  const keys = cat.keys;
  const ix = (k) => keys.indexOf(k);
  const I = { id: ix('id'), ar: ix('ar'), price: ix('price'), chk: ix('chk'), img: ix('img') };

  /* name -> card, but only when unambiguous */
  const byName = new Map();
  for (const c of cards.values()) {
    const k = nkey(c.ar);
    if (!k) continue;
    if (byName.has(k)) byName.set(k, null);
    else byName.set(k, c);
  }

  const hist = fs.existsSync(HIST) ? JSON.parse(fs.readFileSync(HIST, 'utf8')) : { version: 1, currency: 'EGP', snapshots: [], rows: [] };
  hist.rows = hist.rows || [];
  hist.snapshots = hist.snapshots || [];

  const prev = fs.existsSync(SYNC) ? JSON.parse(fs.readFileSync(SYNC, 'utf8')) : null;
  const stats = { rows: cat.rows.length, matched: 0, byId: 0, byName: 0, idMismatch: 0, updated: 0, samePrice: 0, noPrice: 0, unmatched: 0, raised: 0, lowered: 0 };
  const samples = [];
  const unmatchedList = [];
  const newRows = [];
  const stamp = today();

  for (const row of cat.rows) {
    const ar = row[I.ar];
    const eid = idFromImg(row[I.img]);
    let card = null;
    let how = '';
    if (eid && cards.has(eid)) {
      const c = cards.get(eid);
      if (nkey(c.ar) === nkey(ar)) { card = c; how = 'id'; }
      else { stats.idMismatch++; }
    }
    if (!card) {
      const c = byName.get(nkey(ar));
      if (c) { card = c; how = 'name'; }
    }
    if (!card) {
      /* keep the row exactly as it is: its price and its date stay, so the site shows
         that price as old rather than pretending it was refreshed today */
      stats.unmatched++;
      if (unmatchedList.length < 20) unmatchedList.push(`${ar} [${eid || 'no id'}]`);
      newRows.push(row);
      continue;
    }
    stats.matched++;
    if (how === 'id') stats.byId++; else stats.byName++;

    const oldPrice = row[I.price];
    if (card.price != null && card.price > 0) {
      const fresh = Math.round(card.price * 100) / 100;
      if (typeof oldPrice === 'number' && oldPrice > 0 && Math.abs(fresh - oldPrice) > 0.004) {
        stats.updated++;
        if (fresh > oldPrice) stats.raised++; else stats.lowered++;
        const pct = Math.round(((fresh - oldPrice) / oldPrice) * 1000) / 10;
        /* the date is the day this site saw the change; the source's own date for the
           new price is kept per row in catalogue.chk */
        hist.rows.push([row[I.id], stamp, oldPrice, fresh, pct, fresh > oldPrice ? 'u' : 'd']);
        if (samples.length < 12) samples.push(`${ar}: ${oldPrice} -> ${fresh} (${card.upd || '?'})`);
      } else stats.samePrice++;
      row[I.price] = fresh;
      row[I.chk] = card.upd || row[I.chk];
    } else {
      /* the source lists this drug with no price: say so, do not keep a number that looks current */
      stats.noPrice++;
      row[I.price] = null;
      row[I.chk] = '';
    }
    newRows.push(row);
  }

  log(`rows ${stats.rows} | matched ${stats.matched} (id ${stats.byId}, name ${stats.byName}) | id-name mismatches ${stats.idMismatch}`);
  log(`price changed ${stats.updated} (up ${stats.raised}, down ${stats.lowered}) | same ${stats.samePrice} | no price ${stats.noPrice} | unmatched ${stats.unmatched}`);
  for (const s of samples) log('  ' + s);
  if (unmatchedList.length) log('unmatched (kept their last price and date): ' + unmatchedList.join(' | '));

  /* safety: never wipe good data because the source changed shape */
  const floor = prev && prev.matched ? Math.floor(prev.matched * 0.9) : 1000;
  if (stats.matched < floor) {
    log(`ABORT: matched ${stats.matched} rows, below the floor of ${floor} from the last run (${prev ? prev.matched : 'n/a'}). Nothing written.`);
    return { ...stats, aborted: true };
  }

  if (!write) { log('dry run: nothing written'); return stats; }

  cat.rows = newRows;
  fs.writeFileSync(CAT, JSON.stringify(cat), 'utf8');

  hist.currency = 'EGP';
  hist.observed_from = hist.observed_from || stamp;
  hist.snapshots.push({ date: stamp, count: stats.matched, changes: stats.updated });
  if (hist.snapshots.length > 400) hist.snapshots = hist.snapshots.slice(-400);
  /* newest first: the site reads rows[0] as the most recent change */
  hist.rows.sort((a, b) => dnum(b[1]) - dnum(a[1]));
  if (hist.rows.length > 5000) hist.rows = hist.rows.slice(0, 5000);
  fs.writeFileSync(HIST, JSON.stringify(hist), 'utf8');

  const meta = {
    source: 'egyptdwa.com',
    source_url: BASE + '/drugs',
    method: 'public drug list pages, one read per page',
    refreshed_at: stamp,
    refreshed_iso: new Date().toISOString(),
    rows: stats.rows,
    matched: stats.matched,
    updated: stats.updated,
    unchanged: stats.samePrice,
    unmatched: stats.unmatched,
    no_price: stats.noPrice,
    attribution_ar: 'بيانات الأسعار من إيجيبت دواء',
    attribution_en: 'Prices from egyptdwa.com',
  };
  fs.writeFileSync(SYNC, JSON.stringify(meta, null, 1), 'utf8');
  log(`wrote catalogue.json, price-history.json (${hist.rows.length} change rows), price-sync.json`);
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
  let ok = 0, bad = [];
  for (const r of pick) {
    const eid = idFromImg(r[ix('img')]);
    const page = parseDrugPage(await get(`${BASE}/m/${eid}`));
    const p = r[ix('price')];
    if (page && page.price != null && Math.abs(page.price - p) < 0.005) ok++;
    else bad.push(`${r[ix('ar')]}: catalogue ${p} vs page ${page ? page.price : 'n/a'} (${page ? page.upd : '-'})`);
  }
  log(`verify: ${ok}/${pick.length} rows match their drug page exactly`);
  for (const b of bad) log('  MISMATCH ' + b);
}

(async () => {
  if (VERIFY) { await verifySample(+VERIFY); return; }
  const { cards } = await crawlCards();
  if (!cards.size) { log('ABORT: no cards parsed; source markup may have changed'); process.exitCode = 1; return; }
  const stats = applyToCatalogue(cards, { write: !DRY });
  if (stats.aborted) process.exitCode = 1;
})();
