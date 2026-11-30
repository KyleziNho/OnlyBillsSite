import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isBillPage, tableId, personId, revision, firestoreUrl, fromRest, trustedPhoto, cleanVenue, previewFor, canonicalUrl,
  languageParam,
} from '../src/meta.js';
import { resolveLanguage, t, LANGUAGES } from '../src/i18n.js';
import { formatPreviewMoney, moneyLocale } from '../src/money.js';
import STRINGS from '../src/i18n.json' with { type: 'json' };

const u = (s) => new URL(s, 'https://onlybills.app');
const doc = (storeName, restaurantPhotoUrl) => ({ fields: {
  ...(storeName !== undefined ? { storeName: { stringValue: storeName } } : {}),
  ...(restaurantPhotoUrl !== undefined ? { restaurantPhotoUrl: { stringValue: restaurantPhotoUrl } } : {}),
} });
const photo = 'https://firebasestorage.googleapis.com/v0/b/onlybills-b8dac.firebasestorage.app/o/receipts%2Fabc%2Frestaurant.jpg?alt=media&token=x';

test('only the bill page is touched', () => {
  assert.ok(isBillPage(u('/split/?id=abc123')));
  assert.ok(isBillPage(u('/split?id=abc123')));
  assert.ok(isBillPage(u('/split/index.html?id=abc123')));
  assert.ok(!isBillPage(u('/split/assets/index.js')));
  assert.ok(!isBillPage(u('/')));
  assert.ok(!isBillPage(u('/split.html?id=abc123')));
});

test('table ids: real ones only, never demos', () => {
  assert.equal(tableId(u('/split/?id=Ab3_x-9QrT')), 'Ab3_x-9QrT');
  assert.equal(tableId(u('/split/?demo=2&state=claiming')), null);
  assert.equal(tableId(u('/split/?id=abc123&demo=1')), null);
  assert.equal(tableId(u('/split/')), null);
  assert.equal(tableId(u('/split/?id=../../x')), null);
  assert.equal(tableId(u('/split/?id=abc')), null);
});

const masked = (s) => new URL(s).searchParams.getAll('mask.fieldPaths');

test('firestore lookup asks for the preview fields only', () => {
  const s = firestoreUrl('Ab3_x-9QrT', { projectId: 'p', apiKey: 'k' });
  assert.match(s, /\/projects\/p\/databases\/\(default\)\/documents\/sharedReceipts\/Ab3_x-9QrT\?/);
  assert.deepEqual(masked(s), ['storeName', 'restaurantPhotoUrl', 'status', 'locked']);
});

test('firestore lookup for a per-person link adds what the share needs', () => {
  const s = firestoreUrl('Ab3_x-9QrT', { projectId: 'p', apiKey: 'k', person: 'gst_a1b2c3d4' });
  assert.deepEqual(masked(s), ['storeName', 'restaurantPhotoUrl', 'status', 'locked', 'currency', 'items', 'charges', 'guests']);
});

test('photos: only our own Firebase Storage', () => {
  assert.equal(trustedPhoto(photo), photo);
  assert.equal(trustedPhoto('http://firebasestorage.googleapis.com/x'), null);
  assert.equal(trustedPhoto('https://evil.example/x.jpg'), null);
  assert.equal(trustedPhoto(42), null);
});

test('venue names are tidied', () => {
  assert.equal(cleanVenue('  Saffron\n House '), 'Saffron House');
  assert.equal(cleanVenue('Rajaji Curry House | Indian Restaurant In Washington DC | Indian Curry'), 'Rajaji Curry House');
  assert.equal(cleanVenue('Receipt'), null);
  assert.equal(cleanVenue(''), null);
  assert.equal(cleanVenue('x'.repeat(80)).length, 60);
});

test('preview: venue + photo', () => {
  assert.deepEqual(previewFor(doc('Saffron House', photo)), {
    title: 'Saffron House · Tap what you had',
    description: 'Tap what you had and pay your share. No app needed.',
    image: photo, imageAlt: 'Saffron House',
  });
});

test('preview: venue, no photo keeps the page image', () => {
  const p = previewFor(doc('Dishoom'));
  assert.equal(p.title, 'Dishoom · Tap what you had');
  assert.equal(p.image, null);
});

test('preview: nothing useful leaves the page alone', () => {
  assert.equal(previewFor(doc('Receipt')), null);
  assert.equal(previewFor({}), null);
  assert.equal(previewFor(null), null);
});

test('og:url is the table link with only the id kept', () => {
  const url = u('/split/index.html?id=Ab3_x-9QrT&p=2&x=1&utm_source=x');
  assert.equal(canonicalUrl(tableId(url), personId(url), revision(url)), 'https://onlybills.app/split/?id=Ab3_x-9QrT');
  // Defence in depth: anything odd that ever got past ID_PATTERN is percent-encoded.
  assert.equal(canonicalUrl('a"b<c>&d'), 'https://onlybills.app/split/?id=a%22b%3Cc%3E%26d');
});

test('the bill page has no static og:url (the worker adds a per-table one)', () => {
  const html = fs.readFileSync(new URL('../../split/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /property=["']og:url["']/);
});

// ── Per-person links (&p=) ────────────────────────────────
const str = (v) => ({ stringValue: v });
const map = (o) => ({ mapValue: { fields: o } });
// A REST document shaped like the app's "assigned" request doc: Sam had 2 of 3 naans and
// half the daal; Jo had the rest. Service 12.5% follows the items.
const restDoc = ({ storeName = 'Dishoom', status = 'assigned', locked = false, photo: ph = photo, currency = 'GBP', lang } = {}) => ({ fields: {
  ...(storeName != null ? { storeName: str(storeName) } : {}),
  ...(ph ? { restaurantPhotoUrl: str(ph) } : {}),
  ...(lang !== undefined ? { lang: str(lang) } : {}),
  status: str(status),
  locked: { booleanValue: locked },
  currency: str(currency),
  items: map({
    itm_000: map({ order: { integerValue: '0' }, name: str('Garlic Naan'), price: { doubleValue: 10.5 }, qty: { integerValue: '3' },
      claimedBy: map({ gst_a1b2c3d4: { integerValue: '2' }, gst_e5f6a7b8: { booleanValue: true } }) }),
    itm_001: map({ order: { integerValue: '1' }, name: str('Black Daal'), price: { doubleValue: 7.9 }, qty: { integerValue: '1' },
      claimedBy: map({ gst_a1b2c3d4: { booleanValue: true }, gst_host: { booleanValue: true } }) }),
  }),
  charges: map({ chg_000: map({ name: str('Service (12.5%)'), amount: { doubleValue: 2.3 }, percent: { doubleValue: 12.5 } }) }),
  guests: map({
    gst_host: map({ name: str('Kyle'), joinedAt: { timestampValue: '2026-11-03T19:00:00Z' } }),
    gst_a1b2c3d4: map({ name: str('Sam'), joinedAt: { timestampValue: '2026-11-03T19:00:01Z' } }),
    gst_e5f6a7b8: map({ name: str('Jo'), joinedAt: { timestampValue: '2026-11-03T19:00:02Z' } }),
  }),
} });

test('personId and revision: only well-formed values', () => {
  assert.equal(personId(u('/split/?id=abc123&p=gst_a1b2c3d4')), 'gst_a1b2c3d4');
  assert.equal(personId(u('/split/?id=abc123&p=2')), null);
  assert.equal(personId(u('/split/?id=abc123&p=gst_A1B2')), null);
  assert.equal(personId(u('/split/?id=abc123')), null);
  assert.equal(revision(u('/split/?id=abc123&r=3')), '3');
  assert.equal(revision(u('/split/?id=abc123&r=x')), null);
});

test('fromRest: REST values as plain JS', () => {
  assert.deepEqual(fromRest({
    a: str('x'), b: { integerValue: '3' }, c: { doubleValue: 1.5 }, d: { booleanValue: false },
    e: { nullValue: null }, f: map({ g: str('y') }), h: { arrayValue: { values: [str('z'), { integerValue: '1' }] } },
    t: { timestampValue: '2026-11-03T19:00:00Z' },
  }), { a: 'x', b: 3, c: 1.5, d: false, e: null, f: { g: 'y' }, h: ['z', 1], t: '2026-11-03T19:00:00Z' });
  assert.deepEqual(fromRest(undefined), {});
});

test('preview with p: the person\'s share, the same maths as the page', () => {
  // Sam: 2/3 of £10.50 = £7.00, half of £7.90 = £3.95 → £10.95 + 12.5% service share.
  const p = previewFor(restDoc(), 'gst_a1b2c3d4');
  assert.equal(p.title, 'Dishoom · Your share £12.32');
  assert.equal(p.description, 'See what you had and pay Kyle. No app needed.');
  assert.equal(p.image, photo);
  assert.equal(p.imageAlt, 'Dishoom');
  assert.equal(previewFor(restDoc(), 'gst_e5f6a7b8').title, 'Dishoom · Your share £3.94');
});

test('preview with p and no venue: "Your share £x"', () => {
  const p = previewFor(restDoc({ storeName: null, photo: null }), 'gst_a1b2c3d4');
  assert.equal(p.title, 'Your share £12.32');
  assert.equal(p.image, null);
});

test('preview with an unknown p (or the host) falls back to the table', () => {
  assert.equal(previewFor(restDoc(), 'gst_zzzz9999').title, 'Dishoom · Find your share');
  assert.equal(previewFor(restDoc(), 'gst_host').title, 'Dishoom · Find your share');
  assert.equal(previewFor(restDoc({ status: 'open' }), 'gst_zzzz9999').title, 'Dishoom · Tap what you had');
});

test('assigned without p: "Find your share"; locked or live tables unchanged', () => {
  const a = previewFor(restDoc());
  assert.equal(a.title, 'Dishoom · Find your share');
  assert.equal(a.description, 'Find your name and pay your share. No app needed.');
  assert.equal(previewFor(restDoc({ status: 'closed', locked: true })).title, 'Dishoom · Tap what you had');
  assert.equal(previewFor(restDoc({ status: 'open' })).title, 'Dishoom · Tap what you had');
});

test('og:url keeps p and r for per-person links', () => {
  const url = u('/split/?id=Ab3_x-9QrT&p=gst_a1b2c3d4&r=2&utm_source=x');
  assert.equal(canonicalUrl(tableId(url), personId(url), revision(url)),
    'https://onlybills.app/split/?id=Ab3_x-9QrT&p=gst_a1b2c3d4&r=2');
  assert.equal(canonicalUrl('Ab3_x-9QrT', 'gst_a1b2c3d4'), 'https://onlybills.app/split/?id=Ab3_x-9QrT&p=gst_a1b2c3d4');
});

test('demo links stay untouched, with or without p', () => {
  assert.equal(tableId(u('/split/?demo=2&state=assigned&p=gst_a3f9c2e1')), null);
  assert.equal(tableId(u('/split/?id=abc123&demo=2&p=gst_a3f9c2e1')), null);
});

// ── The host's language (&l= on the link, else the doc's lang, else English) ────────
// Intl separates a sign with a no-break space (U+00A0, or U+202F in French); compare with plain spaces.
const plain = (x) => x.replace(/[  ]/g, ' ');
const SAM = 'gst_a1b2c3d4';

test('languages: shipped codes only, as the app reads them', () => {
  assert.equal(resolveLanguage('uk'), 'uk');
  assert.equal(resolveLanguage('uk-UA'), 'uk');
  assert.equal(resolveLanguage('PL'), 'pl');
  assert.equal(resolveLanguage('de_CH'), 'de');
  assert.equal(resolveLanguage('zh-Hans'), 'zh-Hans');
  assert.equal(resolveLanguage('zh'), 'zh-Hans');
  assert.equal(resolveLanguage('zh-Hant-TW'), 'zh-Hans');
  assert.equal(resolveLanguage('en-x-singlish'), 'en-x-singlish');
  assert.equal(resolveLanguage('EN-X-SINGLISH'), 'en-x-singlish');
  assert.equal(resolveLanguage('en-x-pirate'), 'en');
  assert.equal(resolveLanguage('en'), 'en');
  assert.equal(resolveLanguage('es'), null);
  assert.equal(resolveLanguage('<script>'), null);
  assert.equal(resolveLanguage(''), null);
  assert.equal(resolveLanguage(null), null);
  assert.equal(languageParam(u('/split/?id=abc123&l=fr')), 'fr');
  assert.equal(languageParam(u('/split/?id=abc123&l=xx')), null);
  assert.equal(languageParam(u('/split/?id=abc123')), null);
});

test('firestore lookup reads lang only when asked (links without &l=)', () => {
  assert.deepEqual(masked(firestoreUrl('Ab3_x-9QrT', { projectId: 'p', apiKey: 'k', lang: true })),
    ['storeName', 'restaurantPhotoUrl', 'status', 'locked', 'lang']);
  assert.deepEqual(masked(firestoreUrl('Ab3_x-9QrT', { projectId: 'p', apiKey: 'k', person: SAM, lang: true })),
    ['storeName', 'restaurantPhotoUrl', 'status', 'locked', 'currency', 'items', 'charges', 'guests', 'lang']);
});

test('og:url keeps a shipped l', () => {
  const url = u('/split/?id=Ab3_x-9QrT&p=gst_a1b2c3d4&l=zh-Hans&utm_source=x');
  assert.equal(canonicalUrl(tableId(url), personId(url), revision(url), languageParam(url)),
    'https://onlybills.app/split/?id=Ab3_x-9QrT&p=gst_a1b2c3d4&l=zh-Hans');
  const bad = u('/split/?id=Ab3_x-9QrT&l=klingon');
  assert.equal(canonicalUrl(tableId(bad), personId(bad), revision(bad), languageParam(bad)), 'https://onlybills.app/split/?id=Ab3_x-9QrT');
});

test('no l and no lang: English, exactly as before', () => {
  const before = { title: 'Dishoom · Your share £12.32', description: 'See what you had and pay Kyle. No app needed.', image: photo, imageAlt: 'Dishoom' };
  assert.deepEqual(previewFor(restDoc(), SAM), before);
  assert.deepEqual(previewFor(restDoc(), SAM, null), before);
  assert.deepEqual(previewFor(restDoc(), SAM, 'en'), before);
  assert.deepEqual(previewFor(restDoc({ lang: 'en' }), SAM), before);
  assert.deepEqual(previewFor(restDoc({ lang: 'klingon' }), SAM, 'xx'), before, 'unknown languages fall through to English');
  assert.deepEqual(previewFor(doc('Saffron House', photo), null, 'en'), {
    title: 'Saffron House · Tap what you had',
    description: 'Tap what you had and pay your share. No app needed.',
    image: photo, imageAlt: 'Saffron House',
  });
});

test('the link\'s l wins over the doc\'s lang; the doc\'s lang is used without one', () => {
  assert.equal(plain(previewFor(restDoc({ lang: 'uk' }), SAM).title), 'Dishoom · Твоя частка: 12,32 £');
  assert.equal(plain(previewFor(restDoc({ lang: 'uk' }), SAM, 'pl').title), 'Dishoom · Twoja część: 12,32 £');
  assert.equal(previewFor(restDoc({ lang: 'uk' }), SAM, 'en').title, 'Dishoom · Your share £12.32');
  assert.equal(previewFor(restDoc({ lang: 'de' }), null).title, 'Dishoom · Finde deinen Anteil');
});

test('another language carries html lang and og:locale; English never does', () => {
  const p = previewFor(restDoc(), SAM, 'zh-Hans');
  assert.equal(p.lang, 'zh-Hans');
  assert.equal(p.htmlLang, 'zh-Hans');
  assert.equal(p.ogLocale, 'zh_CN');
  assert.equal(previewFor(restDoc(), SAM, 'en-x-singlish').htmlLang, 'en-SG');
  assert.equal(previewFor(restDoc(), SAM, 'uk').imageAlt, 'Dishoom', 'the alt is the venue name, never translated');
  assert.ok(!('htmlLang' in previewFor(restDoc(), SAM)));
});

// Every state in every language. Sam's share is £12.32 (above); the share line is also
// shown in the currency a host there would use.
const LANGUAGE_CASES = {
  uk: {
    share: ['Dishoom · Твоя частка: 12,32 £', 'Переглянь своє замовлення й поверни гроші: Kyle. Застосунок не потрібен.'],
    local: ['UAH', 'Dishoom · Твоя частка: 12,32 ₴'],
    noHost: 'Переглянь своє замовлення й оплати свою частку. Застосунок не потрібен.',
    assigned: ['Dishoom · Знайди свою частку', 'Знайди своє ім’я й оплати свою частку. Застосунок не потрібен.'],
    live: ['Dishoom · Познач своє', 'Познач своє й оплати свою частку. Застосунок не потрібен.'],
  },
  pl: {
    share: ['Dishoom · Twoja część: 12,32 £', 'Zobacz swoje zamówienie i oddaj pieniądze: Kyle. Bez instalowania aplikacji.'],
    local: ['PLN', 'Dishoom · Twoja część: 12,32 zł'],
    noHost: 'Zobacz swoje zamówienie i zapłać swoją część. Bez instalowania aplikacji.',
    assigned: ['Dishoom · Znajdź swoją część', 'Znajdź swoje imię i zapłać swoją część. Bez instalowania aplikacji.'],
    live: ['Dishoom · Zaznacz swoje', 'Zaznacz swoje i zapłać swoją część. Bez instalowania aplikacji.'],
  },
  de: {
    share: ['Dishoom · Dein Anteil: 12,32 £', 'Sieh nach, was du hattest, und zahle deinen Anteil an Kyle. Ohne App.'],
    local: ['EUR', 'Dishoom · Dein Anteil: 12,32 €'],
    noHost: 'Sieh nach, was du hattest, und zahle deinen Anteil. Ohne App.',
    assigned: ['Dishoom · Finde deinen Anteil', 'Suche deinen Namen und zahle deinen Anteil. Ohne App.'],
    live: ['Dishoom · Tippe an, was du hattest', 'Tippe an, was du hattest, und zahle deinen Anteil. Ohne App.'],
  },
  fr: {
    share: ['Dishoom · Ta part : 12,32 £', 'Regarde ce que tu as pris et rembourse Kyle. Aucune app à installer.'],
    local: ['EUR', 'Dishoom · Ta part : 12,32 €'],
    noHost: 'Regarde ce que tu as pris et paie ta part. Aucune app à installer.',
    assigned: ['Dishoom · Trouve ta part', 'Trouve ton nom et paie ta part. Aucune app à installer.'],
    live: ['Dishoom · Touche ce que tu as pris', 'Touche ce que tu as pris et paie ta part. Aucune app à installer.'],
  },
  ms: {
    share: ['Dishoom · Bahagian anda £12.32', 'Lihat pesanan anda dan bayar balik kepada Kyle. Tidak perlu app.'],
    local: ['MYR', 'Dishoom · Bahagian anda RM 12.32'],
    noHost: 'Lihat pesanan anda dan bayar bahagian anda. Tidak perlu app.',
    assigned: ['Dishoom · Cari bahagian anda', 'Cari nama anda dan bayar bahagian anda. Tidak perlu app.'],
    live: ['Dishoom · Ketik pesanan anda', 'Ketik pesanan anda dan bayar bahagian anda. Tidak perlu app.'],
  },
  id: {
    share: ['Dishoom · Bagianmu £12,32', 'Lihat yang kamu pesan dan bayar ke Kyle. Tanpa aplikasi.'],
    local: ['IDR', 'Dishoom · Bagianmu Rp 13'],
    noHost: 'Lihat yang kamu pesan dan bayar bagianmu. Tanpa aplikasi.',
    assigned: ['Dishoom · Cari bagianmu', 'Cari namamu dan bayar bagianmu. Tanpa aplikasi.'],
    live: ['Dishoom · Ketuk yang kamu pesan', 'Ketuk yang kamu pesan dan bayar bagianmu. Tanpa aplikasi.'],
  },
  'zh-Hans': {
    share: ['Dishoom · 你应付 £12.32', '看看你点了什么，然后付给 Kyle。无需下载 App。'],
    local: ['SGD', 'Dishoom · 你应付 S$12.32'],
    noHost: '看看你点了什么，然后支付你的份额。无需下载 App。',
    assigned: ['Dishoom · 找到你的份额', '找到你的名字，然后支付你的份额。无需下载 App。'],
    live: ['Dishoom · 选出你点的', '选出你点的，然后支付你的份额。无需下载 App。'],
  },
  // Singlish: one Singlish moment (glossary 1.0), the rest stays plain English.
  'en-x-singlish': {
    share: ['Dishoom · Your share £12.32', 'See what you had and pay Kyle. No app needed.'],
    local: ['SGD', 'Dishoom · Your share S$12.32'],
    noHost: 'See what you had and pay your share. No app needed.',
    assigned: ['Dishoom · Find your share', 'Find your name and pay your share. No app needed.'],
    live: ['Dishoom · Chope what you had', 'Tap what you had and pay your share. No app needed.'],
  },
};

// A doc whose host has no name (the host shows as "Guest").
const namelessHost = () => {
  const d = restDoc();
  d.fields.guests.mapValue.fields.gst_host.mapValue.fields.name = str('Guest');
  return d;
};

for (const [lang, c] of Object.entries(LANGUAGE_CASES)) {
  test(`preview in ${lang}: every state, from the link and from the doc`, () => {
    const pair = (p) => [plain(p.title), plain(p.description)];
    assert.deepEqual(pair(previewFor(restDoc(), SAM, lang)), c.share);
    assert.deepEqual(pair(previewFor(restDoc({ lang }), SAM)), c.share, 'the doc\'s lang');
    assert.equal(plain(previewFor(restDoc({ currency: c.local[0] }), SAM, lang).title), c.local[1]);
    assert.equal(plain(previewFor(namelessHost(), SAM, lang).description), c.noHost);
    assert.deepEqual(pair(previewFor(restDoc(), null, lang)), c.assigned);
    assert.deepEqual(pair(previewFor(restDoc(), 'gst_zzzz9999', lang)), c.assigned, 'an unknown p previews as the table');
    assert.deepEqual(pair(previewFor(restDoc({ status: 'open' }), null, lang)), c.live);
    assert.equal(plain(previewFor(restDoc({ storeName: null, photo: null }), SAM, lang).title), c.share[0].replace('Dishoom · ', ''));
    assert.equal(previewFor(restDoc({ storeName: null, photo: null }), null, lang), null, 'nothing useful still leaves the page alone');
  });
}

// The app's money rule for a reader whose country we don't know (LanguageTests.swift,
// docs/LOCALIZATION.md "Money"): the language's home style, a currency's home region where
// the language is written there, own signs for £ € zł ₴, shared signs told apart.
test('money: the host language\'s style, as the app writes it', () => {
  const m = (amount, cur, lang) => plain(formatPreviewMoney(amount, cur, lang));
  assert.equal(m(12.95, 'GBP', 'en'), '£12.95');
  assert.equal(m(12.95, 'GBP', 'uk'), '12,95 £');
  assert.equal(m(12.95, 'UAH', 'uk'), '12,95 ₴');
  assert.equal(m(12.95, 'PLN', 'pl'), '12,95 zł');
  assert.equal(m(12.95, 'EUR', 'fr'), '12,95 €');
  assert.equal(m(1250.5, 'EUR', 'de'), '1.250,50 €');
  assert.equal(m(12.5, 'USD', 'de'), '12,50 $', 'styles that weren\'t moved keep CLDR\'s own');
  assert.equal(m(1250, 'CHF', 'de'), 'CHF 1’250.00', 'a franc bill reads Swiss (de-CH)');
  assert.equal(m(1250, 'CHF', 'fr'), '1 250.00 CHF', 'fr-CH');
  assert.equal(m(12.5, 'CHF', 'pl'), '12,50 CHF', 'Switzerland doesn\'t write Polish: pl-PL');
  // Apple's CLDR writes "RM12.95"; V8's ICU (Node, Workers) puts a space after RM.
  assert.match(m(12.95, 'MYR', 'ms'), /^RM ?12\.95$/);
  assert.equal(m(12.95, 'SGD', 'zh-Hans'), 'S$12.95', 'zh-SG\'s "$" told apart');
  assert.equal(m(12.95, 'SGD', 'ms'), 'S$12.95');
  assert.equal(m(12.95, 'SGD', 'en-x-singlish'), 'S$12.95', 'the reader may not be in Singapore');
  assert.equal(m(12.95, 'USD', 'en-x-singlish'), 'US$12.95');
  assert.equal(m(12.95, 'GBP', 'en-x-singlish'), '£12.95');
  assert.equal(m(192912, 'IDR', 'id'), 'Rp 192.912', 'no decimals for rupiah');
  assert.equal(m(12.5, 'CNY', 'zh-Hans'), '¥12.50');
  assert.equal(m(-3, 'GBP', 'de'), '−3,00 £', 'a true minus');
  assert.equal(m(0.004, 'GBP', 'fr'), '0,00 £', 'never -0');
  assert.equal(m(4500, 'HUF', 'de'), '4.500 HUF', 'whole forints drop ,00 as on the page');
  assert.equal(moneyLocale('de', 'CHF'), 'de-CH');
  assert.equal(moneyLocale('zh-Hans', 'SGD'), 'zh-Hans-SG');
  assert.equal(moneyLocale('ms', 'MYR'), 'ms-MY');
  assert.equal(moneyLocale('uk', 'PLN'), 'uk-UA');
  assert.equal(moneyLocale('en', 'GBP'), null);
});

test('i18n.json: every preview string in every shipped language, placeholders intact', () => {
  const keys = ['Your share %@', 'Find your share', 'Tap what you had', 'See what you had and pay %@. No app needed.',
    'See what you had and pay your share. No app needed.', 'Find your name and pay your share. No app needed.',
    'Tap what you had and pay your share. No app needed.'];
  const count = (s) => (s.match(/%(\d\$)?@/g) || []).length;
  for (const key of keys) {
    for (const lang of Object.keys(LANGUAGES).filter((l) => l !== 'en' && l !== 'en-x-singlish')) {
      assert.ok(STRINGS[key]?.[lang], `"${key}" has no ${lang}`);
      assert.equal(count(STRINGS[key][lang]), count(key), `"${key}" ${lang}`);
      assert.doesNotMatch(STRINGS[key][lang], /[—–]/, 'no em or en dashes (DESIGN.md)');
    }
  }
  assert.equal(t('uk', 'Your share %@', '4,38 £'), 'Твоя частка: 4,38 £');
  assert.equal(t('en', 'Your share %@', '£4.38'), 'Your share £4.38');
  assert.equal(t('en-x-singlish', 'Find your share'), 'Find your share', 'missing Singlish is the English');
  assert.equal(t('uk', 'Not a preview string'), 'Not a preview string');
});
