/* Snapshot of the catalogue prices, and a real price-change log.
   Run: node tools/price-snapshot.mjs
   - first run records the baseline and adds the first snapshot (no changes yet)
   - later runs diff against the baseline, append only changes that really
     happened between two observations, then move the baseline forward.
   Nothing here invents a past price: a change row exists only when the same
   item was observed at two different prices. */
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;
const DATA = ROOT + 'data.js';
const BASE = ROOT + 'data/price-baseline.json';
const HIST = ROOT + 'data/price-history.json';

const ctx = {console};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(DATA, 'utf8'), ctx, {filename: 'data.js'});
const MEDS = ctx.MEDS || [];
if (!MEDS.length) { console.error('no MEDS in data.js'); process.exit(1); }

const now = new Date();
const today = String(now.getDate()).padStart(2, '0') + '/' + String(now.getMonth() + 1).padStart(2, '0') + '/' + now.getFullYear();
const prices = {};
for (const m of MEDS) if (m && m.id && typeof m.price === 'number') prices[m.id] = Math.round(m.price * 100) / 100;

let hist = {version: 1, currency: 'EGP', observed_from: today, snapshots: [], rows: []};
if (fs.existsSync(HIST)) hist = JSON.parse(fs.readFileSync(HIST, 'utf8'));
hist.snapshots = hist.snapshots || [];
hist.rows = hist.rows || [];

const last = hist.snapshots[hist.snapshots.length - 1];
if (last && last.date === today) { console.log('already observed today (' + today + '), nothing to do'); process.exit(0); }

if (!fs.existsSync(BASE)) {
  fs.writeFileSync(BASE, JSON.stringify({date: today, prices}, null, 0));
  hist.observed_from = hist.observed_from || today;
  hist.snapshots.push({date: today, count: Object.keys(prices).length, changes: 0});
  fs.writeFileSync(HIST, JSON.stringify(hist, null, 1));
  console.log('baseline created: ' + Object.keys(prices).length + ' items on ' + today);
  process.exit(0);
}

const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const bp = base.prices || {};
let changes = 0;
for (const id of Object.keys(prices)) {
  const o = bp[id];
  if (typeof o !== 'number' || o === prices[id]) continue;
  const pct = o ? Math.round(((prices[id] - o) / o) * 1000) / 10 : 0;
  hist.rows.push([id, today, o, prices[id], pct, prices[id] > o ? 'u' : 'd']);
  changes++;
}
hist.snapshots.push({date: today, count: Object.keys(prices).length, changes});
fs.writeFileSync(HIST, JSON.stringify(hist, null, 1));
fs.writeFileSync(BASE, JSON.stringify({date: today, prices}, null, 0));
console.log('observed ' + Object.keys(prices).length + ' items on ' + today + ', ' + changes + ' real price changes since ' + base.date);
