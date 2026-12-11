# أسعار محدَّثة — source, rules and how to run the sync

`tools/price-sync.mjs` keeps `data/catalogue.json` prices current. It is run by
`.github/workflows/price-sync.yml` every day at 06:20 Cairo, and it can be run by hand.

## The source, and why this one

**egyptdwa.com** — the public Egyptian drug directory the catalogue was already built from
(`cat_remote.py` scraped it on 10/12/2026).

- What it gives: 29,600 drugs, each with a price, the date that price was last checked
  (`آخر تحقق`), and the previous price. A public change log at `/price-changes?days=30`
  (16 price changes in the last 30 days when this was written).
- How often it changes: in bursts after a pricing decision, not continuously.
- How the sync reads it: `https://egyptdwa.com/drugs?letter=..&page=..` — 2,832 pages,
  about 3,000 requests per full run, 6 at a time.
- Is that allowed: `robots.txt` allows `/` and disallows only `/api/`, `/admin`,
  `/account`, `/panel` and the other signed-in pages. The terms (updated 01/11/2026)
  allow short quotation with attribution and a link; they do not grant bulk reuse.
  So this is a polite periodic read of public pages, and the site credits
  egyptdwa.com with a link next to the refresh date. Anything bigger than this
  (a real feed, a contract) needs their written yes.

Why not the alternatives:

- **EDA (the regulator)** publishes no price dataset at all. Its databases page has no
  price list, and the drug search (EDDB) shows a *price status* field behind a captcha.
  Prices are set by decree — قرار رئيس الهيئة 480 لسنة 2026 (الوقائع المصرية 210 تابع هـ,
  23/09/2026), article 5: a 60% FX + 30% inflation + 10% interest formula, reviewed every
  6 months, applied only if the result is ≥10%. That is why no Egyptian source has a
  real-time price feed: prices move in waves twice a year plus ad-hoc decisions.
- **dwaprice.com** has a real API with a delta feed, but it is paid, its free sample
  endpoints were broken when checked, and it covers ~14,700 products.
- **eg-drugs** (GitHub, CC BY 4.0) is a static snapshot, last data update 30/10/2026.
- **chefaa / yodawy** are shops with their own retail prices, not market prices.

## Rules the sync follows (it never invents a price)

**Identity comes first.** A price is only attached to a row when every name for the pack agrees:
the Arabic label, the English name, the row id (`apetryl-2mg-30-tab` means 30 tablets), and the
source's own label. Where they disagree the row gets no price — «السعر غير متاح» — because the
number belongs to some other pack. The count is parsed out of each label and strengths
(`2 مجم`, `5 مل`) are never mistaken for counts.

1. A row the source still lists gets the source's price and the source's own last-checked date.
2. A row whose labels disagree about the pack loses its price (see above).
3. A row the source no longer lists keeps its last price **and its old date**, so the site shows
   that price as old, never as freshly checked.
4. A row the source lists with no price gets `price: null`, and the site says «السعر غير متاح»
   instead of showing a number.
5. A moved price is published only after its drug page is read, and only if all four guards pass:
   - the drug page's own Arabic and English names agree with the row's pack,
   - the list price and the drug page price are the same number,
   - the page's own price date (`data-price-date`) is no older than 365 days,
   - a move larger than ±60% is accepted only when the source's own change record shows the
     same move.
   Anything else keeps the price we had, or drops to `null`.
6. `data/price-overrides.json` holds the pins: prices confirmed outside egyptdwa (two or more
   independent pharmacy listings, or the manufacturer) and corrected pack labels. The sync never
   overwrites an entry there.
7. If a run matches fewer than 90% of the rows the previous run matched, it aborts and writes
   nothing — a changed page layout or a network problem can never wipe prices.
8. `data/price-history.json` gets a row only when the same item was seen at two different prices
   that passed the guards, and the date is the day this site saw it.

## The 11/12/2026 identity audit

The first sync (11/12/2026) moved 31 prices and several of them were attached to the wrong pack.
Every one of the 27,433 rows was then audited against its drug id:

| | rows |
|---|---|
| total | 27,433 |
| matched to the source by drug id | 26,976 |
| matched by name only (no id in the row) | 324 |
| Arabic and English labels disagreed about the pack | 84 |
| of those, pack settled and price kept | 21 |
| of those, no price could be tied to the pack | 63 |
| rows now showing «السعر غير متاح» | 70 |
| pins in `data/price-overrides.json` | 115 |
| rows written to `data/price-history.json` | 15 |

The 63 dropped rows and the 6 more that lost their price in the sync's own check are the honest
total of rows whose pack could not be established: they show no number rather than a guess.

## What each file is

- `data/catalogue.json` — the catalogue; `price` and `chk` (the source's last-check date)
  are what the sync rewrites.
- `data/price-sync.json` — when the last sync ran, how many rows it matched and changed.
  The site reads this for the «الأسعار متزامنة من … — آخر تحديث» line.
- `data/price-history.json` — the real change log behind the «تغيّرات الأسعار» page.
- `data/price-overrides.json` — the pins: prices verified outside egyptdwa, plus corrected
  Arabic labels for rows whose label named a different pack.
- `data/price-audit.json` — what the identity check found on the last run: match counts, and
  every row that lost its price or was corrected, with the reason.

## Run it by hand

```
node tools/price-sync.mjs            # refresh, write, commit-worthy diff
node tools/price-sync.mjs --dry      # crawl and report, write nothing
node tools/price-sync.mjs --verify=25  # compare 25 rows against their drug pages
```

Pages fetched in the last 6 hours are cached in the system temp dir, so a re-run costs
nothing and an interrupted run resumes.

## Rolling back

Every run is a plain data commit: `git revert <commit>` on the price commit puts the
previous prices and dates back. Nothing else in the site depends on the sync.
