// The guest page speaks every language the app ships. Run: node --test src/lib src/i18n
//  - every key the page uses has a translation in every language (or is a brand / fixed
//    term kept English on purpose, keys.js UNTRANSLATED); Singlish falls back to English;
//  - each translation has the same placeholders as its English (count and kind);
//  - the formatter fills positional and plural forms like String(localized:);
//  - a table picks its language like the Clip (GuestLanguageTests, Wave2LanguageTests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { usedKeys, LANGS } from '../../scripts/i18n-from-ios.mjs';
import { UNTRANSLATED } from './keys.js';
import { formatMessage, placeholdersOf } from './message.js';
import { bestMatch, languageParam, resolveLanguage, shipped, showsPicker, LANGUAGES } from './languages.js';
import { applyLanguage, itemCount, listOr, registerMessages, t } from './t.js';
import { readPayment } from '../lib/payMethods.js';

const load = (lang) => JSON.parse(readFileSync(new URL(`./messages/${lang}.json`, import.meta.url), 'utf8'));
const MESSAGES = Object.fromEntries(['en', 'en-x-singlish', ...LANGS].map((l) => [l, load(l)]));
const KEYS = [...usedKeys().keys()];

test(`every key the page uses is translated in ${LANGS.join(', ')} (${KEYS.length} keys)`, () => {
  assert.ok(KEYS.length > 300, 'the scan found the page’s strings');
  const missing = [];
  for (const lang of LANGS) {
    for (const key of KEYS) {
      if (UNTRANSLATED.has(key)) continue;
      if (MESSAGES[lang][key] == null) missing.push(`${lang}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the shipped languages are the app’s, in the pill’s order', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['en', 'uk', 'pl', 'de', 'fr', 'ms', 'id', 'zh-Hans', 'en-x-singlish']);
  assert.deepEqual(LANGUAGES.map((l) => l.name), ['English', 'Українська', 'Polski', 'Deutsch', 'Français', 'Bahasa Melayu', 'Bahasa Indonesia', '简体中文', 'Singlish']);
});

test('placeholders match the English in every translation', () => {
  const bad = [];
  for (const lang of ['en-x-singlish', ...LANGS]) {
    for (const [key, entry] of Object.entries(MESSAGES[lang])) {
      const english = MESSAGES.en[key] ?? key;
      const want = placeholdersOf(english);
      const got = placeholdersOf(entry);
      // `{braces}` templates (payMethods' wording) keep their names.
      const braces = (e) => JSON.stringify([...JSON.stringify(e).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
      if (JSON.stringify(got) !== JSON.stringify(want) || braces(entry) !== braces(english)) bad.push(`${lang}: ${key} → ${JSON.stringify(entry)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('no message file carries keys the page doesn’t use', () => {
  const used = new Set(KEYS);
  for (const [lang, table] of Object.entries(MESSAGES)) {
    for (const key of Object.keys(table)) assert.ok(used.has(key), `${lang}: ${key}`);
  }
});

test('formatting: positional, unnumbered, plural forms and substitutions', () => {
  assert.equal(formatMessage('Pay %@ %@', ['Kyle', '£11.00']), 'Pay Kyle £11.00');
  assert.equal(formatMessage('%2$@ та %1$@', ['a', 'b']), 'b та a');
  assert.equal(formatMessage('100%% %@', ['x']), '100% x');
  const items = { one: '%lld позиція', few: '%lld позиції', many: '%lld позицій', other: '%lld позиції' };
  assert.deepEqual([1, 3, 5, 21, 22, 25].map((n) => formatMessage(items, [n], 'uk')),
    ['1 позиція', '3 позиції', '5 позицій', '21 позиція', '22 позиції', '25 позицій']);
  const pl = { one: '%lld pozycja', few: '%lld pozycje', many: '%lld pozycji', other: '%lld pozycji' };
  assert.deepEqual([1, 2, 5, 22].map((n) => formatMessage(pl, [n], 'pl')), ['1 pozycja', '2 pozycje', '5 pozycji', '22 pozycje']);
  const sub = { text: '%1$@ з %#@n@', subs: { n: { arg: 2, one: '%2$lld', few: '%2$lld', many: '%2$lld', other: '%2$lld' } } };
  assert.equal(formatMessage(sub, ['2', 3], 'uk'), '2 з 3');
});

test('t(): the page language, English fallback, plurals per language', () => {
  for (const [code, table] of Object.entries(MESSAGES)) registerMessages(code, table);
  try {
    applyLanguage('uk');
    assert.equal(t('Pay %@', 'Kyle'), 'Оплатити: Kyle');
    assert.equal(itemCount(1), '1 позиція');
    assert.equal(itemCount(5), '5 позицій');
    assert.equal(t('A string nobody translated'), 'A string nobody translated');
    applyLanguage('pl');
    assert.equal(itemCount(22), '22 pozycje');
    applyLanguage('en-x-singlish');
    assert.equal(t('Tap what you had'), 'Chope what you had');
    assert.equal(t('Your share'), 'Your share', 'Singlish falls back to English');
    applyLanguage('en');
    assert.equal(itemCount(1), '1 item');
    assert.equal(itemCount(3), '3 items');
    assert.equal(t('Your share %@ at %@', '£11.00', 'Nando’s'), 'Your share £11.00 at Nando’s');
  } finally {
    applyLanguage('en');
  }
});

test('the pay sheet speaks the page language and keeps its shape', () => {
  for (const [code, table] of Object.entries(MESSAGES)) registerMessages(code, table);
  const payment = { methods: [
    { id: 'card', fields: [{ label: 'Card number', value: '5375414100001238' }] },
    { id: 'venmo', handle: 'kyle', cur: ['USD'] },
  ] };
  try {
    const english = readPayment(payment, { amountMinor: 84000, currency: 'UAH' });
    applyLanguage('uk');
    const uk = readPayment(payment, { amountMinor: 84000, currency: 'UAH', tr: { t, list: listOr } });
    assert.deepEqual(Object.keys(uk), Object.keys(english));
    assert.deepEqual(uk.options.map((o) => o.id), english.options.map((o) => o.id));
    assert.equal(uk.options[0].rows[0].display, '5375 4141 0000 1238');
    assert.equal(uk.options[0].pinned, MESSAGES.uk['Copy card number']);
    assert.equal(uk.options[0].label, MESSAGES.uk['Card transfer']);
    assert.ok(uk.options[1].note.startsWith('Venmo'), uk.options[1].note);
    assert.ok(!uk.options[1].note.includes('only takes'), 'the reason is Ukrainian');
  } finally {
    applyLanguage('en');
  }
});

test('a table opens in the guest’s pick, else the host’s, else the browser’s (GuestLanguage.resolve)', () => {
  const r = (saved, host, phone) => resolveLanguage({ saved, host, phone }).code;
  assert.equal(r(null, 'uk', ['en-GB']), 'uk');
  assert.equal(r('pl', 'uk', ['en-GB']), 'pl', 'the guest’s own pick wins');
  assert.equal(r(null, 'xx', ['de-DE', 'en']), 'de', 'a host language we don’t ship falls through');
  assert.equal(r(null, null, ['ja-JP']), 'en');
  assert.equal(r(null, 'en-x-singlish', ['en-GB']), 'en-x-singlish');
  assert.equal(r(null, 'zh-Hans', ['en-GB']), 'zh-Hans');
  assert.equal(r(null, 'ms', ['en-GB']), 'ms');
  assert.equal(r(null, 'id', ['en-GB']), 'id');
  assert.equal(r('en', 'en-x-singlish', ['en']), 'en');
  assert.equal(r(null, null, ['zh-Hant-TW']), 'zh-Hans', 'any Chinese is Simplified');
  assert.equal(r(null, null, ['en-MY', 'ms-MY']), 'en');
  assert.equal(r(null, null, ['ms-MY', 'en']), 'ms');
  assert.equal(bestMatch(['en-SG']).code, 'en', 'Singlish is never picked for a browser');
  assert.equal(shipped('uk_UA').code, 'uk');
  assert.equal(shipped('EN-X-SINGLISH').code, 'en-x-singlish');
  assert.equal(shipped('nonsense!'), null);
});

test('the pill shows only when there’s a choice worth offering (GuestLanguage.showsPicker)', () => {
  const uk = shipped('uk');
  const en = shipped('en');
  assert.equal(showsPicker({ current: en, saved: null, phone: ['en-GB'] }), false, 'English host, English browser');
  assert.equal(showsPicker({ current: uk, saved: null, phone: ['en-GB'] }), true);
  assert.equal(showsPicker({ current: en, saved: 'en', phone: ['en-GB'] }), true, 'picked before');
  assert.equal(showsPicker({ current: shipped('en-x-singlish'), saved: null, phone: ['en-GB'] }), true);
});

test('l= and lang are read like TableLink.languageParam; a bad one is ignored', () => {
  assert.equal(languageParam('uk'), 'uk');
  assert.equal(languageParam('UK'), 'uk');
  assert.equal(languageParam('uk-UA'), 'uk');
  assert.equal(languageParam('zh-Hans'), 'zh-Hans');
  assert.equal(languageParam('zh_hant_TW'), 'zh-Hant');
  assert.equal(languageParam('zh-Hans-CN'), 'zh-Hans');
  assert.equal(languageParam('en-x-singlish'), 'en-x-singlish');
  assert.equal(languageParam('EN-X-Singlish'), 'en-x-singlish');
  assert.equal(languageParam('ms-MY'), 'ms');
  assert.equal(languageParam('en-x-!!'), 'en');
  for (const bad of [null, '', '1x', 'nonsense!', 'a'.repeat(17), 42]) assert.equal(languageParam(bad), null, String(bad));
});
