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

1. A row the source still lists gets the source's price and the source's own
   last-checked date.
2. A row the source no longer lists keeps its last price **and its old date**, so the
   site shows that price as old, never as freshly checked.
3. A row the source lists with no price gets `price: null`, and the site says
   «السعر غير متاح» instead of showing a number.
4. If a run matches fewer than 90% of the rows the previous run matched, it aborts and
   writes nothing — a changed page layout or a network problem can never wipe prices.
5. `data/price-history.json` gets a row only when the same item was seen at two
   different prices, and the date is the day this site saw it.

## What each file is

- `data/catalogue.json` — the catalogue; `price` and `chk` (the source's last-check date)
  are what the sync rewrites.
- `data/price-sync.json` — when the last sync ran, how many rows it matched and changed.
  The site reads this for the «الأسعار متزامنة من … — آخر تحديث» line.
- `data/price-history.json` — the real change log behind the «تغيّرات الأسعار» page.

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
