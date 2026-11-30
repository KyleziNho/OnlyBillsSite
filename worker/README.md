# Link previews for bill links (Cloudflare Worker)

Shared bill links (`https://onlybills.app/split/?id=<table>`) show the venue in iMessage,
WhatsApp and Slack: **"Roti King Battersea · Tap what you had"** with the venue photo.

## Per-person links (link-only requests, app 2.2)

The app's Request pill sends each person their own link,
`https://onlybills.app/split/?id=<table>&p=<gid>` (plus `&r=<n>` after the host edits the
bill, so iMessage builds a fresh preview). For those:

| Link | Title | Description |
|---|---|---|
| `&p=` names a guest | `<Venue> · Your share £4.38` (no venue: `Your share £4.38`) | `See what you had and pay <Host>. No app needed.` |
| assigned table (`status: "assigned"`), no or unknown `p` | `<Venue> · Find your share` | `Find your name and pay your share. No app needed.` |
| live QR table | `<Venue> · Tap what you had` (unchanged) | unchanged |

- The share is worked out by the guest page's own engine (`split-app/src/lib/bill.js`
  `liveTotals`, `format.js` `formatMoney`), imported by `src/meta.js` and bundled by
  wrangler, so the preview and the page agree to the penny. Changing those files changes
  the worker on its next deploy.
- With `p` the Firestore lookup also reads `currency`, `items`, `charges` and `guests`
  (`fromRest()` turns the REST document into the page's shape) and **skips the edge cache**
  (a share changes when the host edits). Plain links read `storeName`, `restaurantPhotoUrl`,
  `status`, `locked` and stay cached for 5 minutes under `v2/<id>`.
- `og:url` keeps `p` and `r` and drops everything else.
- An unknown `p`, or the host's own id, previews as the table.

## Languages (app 2.4): previews in the host's language

The app ships English, Українська (`uk`), Polski (`pl`), Deutsch (`de`), Français (`fr`),
Bahasa Melayu (`ms`), Bahasa Indonesia (`id`), 简体中文 (`zh-Hans`) and Singlish
(`en-x-singlish`). Every link it makes for a table carries the host's app language as `&l=`,
and the table doc has `lang` (app repo `docs/LOCALIZATION.md`, "Host → guest"). The preview
is written in the **host's** language: the link's `l`, else the doc's `lang`, else English.
Codes are read like the app's `AppLanguage.shipped` ("uk-UA" → uk, any Chinese → zh-Hans,
an unknown `-x-` overlay → English); anything we don't ship falls through.

| Language | Per-person title | Live table title |
|---|---|---|
| en | `Dishoom · Your share £12.32` | `Dishoom · Tap what you had` |
| uk | `Dishoom · Твоя частка: 12,32 £` | `Dishoom · Познач своє` |
| pl | `Dishoom · Twoja część: 12,32 zł` | `Dishoom · Zaznacz swoje` |
| de | `Dishoom · Dein Anteil: 12,32 €` | `Dishoom · Tippe an, was du hattest` |
| fr | `Dishoom · Ta part : 12,32 €` | `Dishoom · Touche ce que tu as pris` |
| ms | `Dishoom · Bahagian anda RM 12.32` | `Dishoom · Ketik pesanan anda` |
| id | `Dishoom · Bagianmu Rp 13` | `Dishoom · Ketuk yang kamu pesan` |
| zh-Hans | `Dishoom · 你应付 S$12.32` | `Dishoom · 选出你点的` |
| en-x-singlish | `Dishoom · Your share S$12.32` | `Dishoom · Chope what you had` |

(Each in a currency a host there would use; descriptions and the assigned-table state are
translated too, see `test/meta.test.mjs` `LANGUAGE_CASES`.)

- **Strings:** `src/i18n.json`, keyed by the English, built by `npm run i18n [-- <app repo>]`
  (`scripts/i18n.mjs`; default app repo `~/Desktop/Projects/Apps/OnlyBills/SplitSwift`).
  Strings the app's String Catalogs have (the Clip's first, then the app's; Singlish from
  `Singlish.json`) are copied from them, listed in `CATALOG` in the script; the rest are in
  `l10n/preview-strings.json`, written per the app's glossaries (`Tools/l10n/glossary/`):
  names never inflected (after a colon, as the subject, or after a preposition that leaves
  them alone), no gendered forms, no dashes. The script fails if a hand-written string turns
  up in a catalog (move it to `CATALOG`) or a placeholder doesn't match. A string missing
  in a language is the English. No preview string has a count, so there are no plurals yet.
- **Money** (`src/money.js`): the app's rule (`AppLanguage.locale(base:currency:)`,
  `Money.currencyString`) for a reader whose country the preview can't know, so the
  language's home region stands in for the phone's: uk-UA, pl-PL, de-DE, fr-FR, ms-MY, id-ID,
  zh-Hans-CN; Singlish en-SG. A currency with one home region where the language is written
  takes that region's style (CHF → de-CH "CHF 1’250.00", SGD → zh-SG / ms-SG, MYR, IDR "Rp 192.912",
  CNY); GBP/EUR/PLN/UAH keep their own sign ("12,95 £"); a shared "$" borrowed from the
  currency's home is told apart ("S$12.95" in Chinese, Malay and Singlish). Amounts are
  rounded by the page's engine first. **English is unchanged** (the page's `formatMoney`).
  The guest page ports the same rule (`split-app/src/lib/money.js`); keep them in step.
- **Head:** besides the title and descriptions, a non-English preview sets `<html lang>`
  (`uk`, `zh-Hans`, `en-SG` …) and adds `og:locale` (`uk_UA`, `zh_CN` …). English previews
  leave both alone, as before. The image alt is the venue name (never translated).
- **Lookup and cache:** a link without `l` also reads the doc's `lang` field; with `l` it
  doesn't. The edge cache key is `v3/<id>/<l or ->` (was `v2/<id>`). `og:url` keeps `l`.
- **Old links and old tables** (no `l`, no `lang`) preview exactly as before in English.

## What it changes (and what it doesn't)

- Runs only on `onlybills.app/split*`. Everything else (the privacy page, the App Clip's
  `.well-known/apple-app-site-association`) never touches it.
- For a bill link it reads two fields of the table from Firestore (`storeName`,
  `restaurantPhotoUrl`, public reads like the page itself) and rewrites **only** the preview
  tags in `<head>`: `<title>`, `og:title`, `og:description`, `og:image` (+ alt),
  `twitter:*`, and adds `og:url`. The page body, scripts and styles stream through unchanged, so splitting on
  the website works exactly as before.
- Fails open: no id, a `?demo=` link, an unknown table, Firestore slow (>1.5 s) or down, or
  any error → GitHub Pages' page, untouched. Lookups are cached for 5 minutes.
- Only photos from the app's own Firebase Storage bucket are used; no photo keeps the app
  icon. Venue names lose Google SEO tails (`Rajaji | Indian Restaurant In …` → `Rajaji`).

Checked locally (`npm run dev`, live onlybills.app behind it): the head is rewritten for a
real table with and without a photo; demo / unknown / no-id pages are byte-identical to
GitHub Pages; rewritten pages have identical bodies and bundles; the bill renders and works.

## og:url (for WhatsApp)

WhatsApp only builds a rich preview when the page has a non-empty `og:url` (Meta's link
preview docs; it also wants the image under 600 KB, at least 300 px wide, no wider than 4:1).
Whenever the worker rewrites a bill page's tags it adds

    <meta property="og:url" content="https://onlybills.app/split/?id=<id>" />

built by `canonicalUrl()` in `src/meta.js`: the table's own link with every other parameter
dropped and the id escaped. **Never put a fixed `og:url` in `split/index.html` or
`split-app/index.html`**: apps key their preview cache on it, so every table would share one
preview. A test fails if the page ever gains one. Pages the worker leaves alone (demo, unknown
table, Firestore slow) still have no `og:url`, so WhatsApp may show a plain link for those.

Because `og:url` drops extra parameters (everything but `p` and `r`), the `&x=1` re-test
trick below may not refresh a WhatsApp preview; test WhatsApp with a table it hasn't seen.
Don't use `&p=` as a cache-buster any more: it now means a person.

### Deploying this change (the worker isn't deployed from git)

From `worker/` on the branch that has this change:

1. `npm test` (all pass).
2. `npx wrangler@4.20.0 whoami`; if it isn't your account, `npx wrangler@4.20.0 login`.
3. `npx wrangler@4.20.0 deploy` (same as `npm run deploy`). It replaces the live
   `onlybills-link-previews` worker on the route `onlybills.app/split*`.
4. Check a real table, with a throwaway parameter to skip any cache:
   `curl -s 'https://onlybills.app/split/?id=<real id>&x=1' | grep -o '<meta property="og:[a-z:]*" content="[^"]*"'`
   should show `og:url` = `https://onlybills.app/split/?id=<real id>` (no `&x=1`), plus the
   venue title. `curl -s 'https://onlybills.app/split/?demo=2' | grep -c og:url` should print 0.
   For a request doc from app 2.2, `curl -s 'https://onlybills.app/split/?id=<id>&p=<gid>' | grep -o '<meta property="og:title" content="[^"]*"'`
   should show `<Venue> · Your share £x` matching the page, and `og:url` should keep `&p=`.
   Languages: `curl -s 'https://onlybills.app/split/?id=<id>&l=uk&x=2' | grep -o -E '<html[^>]*>|<meta property="og:(title|locale)" content="[^"]*"'`
   should show `<html lang="uk">`, a Ukrainian title and `og:locale` `uk_UA`; the same link
   without `&l=` and with `&l=en` should look as before.
5. Send a fresh table link in WhatsApp (and iMessage) and check the preview.

Roll back: `npx wrangler@4.20.0 rollback` (or Cloudflare dashboard → Workers →
`onlybills-link-previews` → Deployments → roll back to the previous version).

## Deploy (one-off, about 15 minutes)

1. **Cloudflare account** (free plan) → *Add a site* → `onlybills.app`.
2. **DNS**: recreate the GitHub Pages records exactly, all **Proxied** (orange cloud):
   - `A @ 185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `CNAME www → kylezinho.github.io` (if you use www)
   - plus anything else at the current DNS host (email MX/TXT, verification records).
3. **SSL/TLS** → mode **Full**. Keep "Enforce HTTPS" on in GitHub Pages settings.
4. At Porkbun (your registrar), switch the nameservers to the two Cloudflare gives you. Wait for
   Cloudflare to say the site is active. onlybills.app should look exactly the same.
5. From this folder: `npx wrangler@4.20.0 login`, then `npm run deploy`. The route
   `onlybills.app/split*` is in `wrangler.toml`.
6. Test: paste a real bill link into Messages. iMessage caches previews per URL, so add a
   throwaway parameter when re-testing (`…&x=1`; not `&p=`, which names a person).

Undo: Cloudflare dashboard → Workers → `onlybills-link-previews` → delete the route (or the
worker). The site keeps working from GitHub Pages either way.

Notes:
- **GitHub Pages certificate**: behind Cloudflare's proxy GitHub can't always renew its
  certificate. With SSL mode **Full** (not *Full (strict)*) that doesn't break the site.
- **Google Places photos**: many venue photos come from Places, whose terms restrict storing
  and re-serving them and expect attribution. Tables already store a copy; previews make it
  public. Options: use only the host's own photos, or a branded image with the venue name.

## Tests

`npm test` (Node 20, no dependencies to install): the preview rules in `src/meta.js` (which
links, ids, trusted photos, names, fallbacks, the og:url, per-person shares, assigned tables,
`fromRest`), every state in every language (from `l` and from the doc's `lang`), the money
rule (`src/money.js`), `src/i18n.json` complete, and that `split/index.html` has no static `og:url`. Check the bundle (the split-app imports) with
`npx wrangler@4.20.0 deploy --dry-run --outdir /tmp/ob-worker`.
