// Money looks native in each language, exactly as the app writes it: the cases are copied
// from the iOS unit tests (see `source` in the fixture). Amounts never change, only style.
// Run: node --test src/lib/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currencyAffix, formatMoney } from './format.js';
import { decimalMark, guestLocale, languageLocale, moneyDecimal, setGuestLocale, setMoneyLanguage } from './locale.js';
import { parseAmount, toAmount, toMinor, linkAmountMinor } from './money.js';

const V = JSON.parse(readFileSync(new URL('./__fixtures__/native-money-cases.json', import.meta.url), 'utf8'));
const plain = (s) => s.replace(/[  ]/g, ' ').replace(/−/g, '-');
const shape = (s) => plain(s).replace(/’/g, "'");
const screen = (language, phone) => languageLocale(language, phone);

test(`the app's money style per language (${V.format.length} cases)`, () => {
  for (const c of V.format) {
    const shown = formatMoney(toAmount(c.minor, c.currency), c.currency, screen(c.language, c.phone));
    const norm = c.normalise === 'shape' ? shape : plain;
    assert.equal(norm(shown), c.expect, `${c.language} on ${c.phone}, ${c.currency} ${c.minor} (${c.source})`);
    // Style only: what is shown reads back to the same minor units.
    assert.equal(toMinor(parseAmount(shown, c.currency), c.currency), c.minor, `${shown} reads back`);
  }
});

test(`field signs and sides (${V.affix.length} cases)`, () => {
  for (const c of V.affix) {
    assert.deepEqual(currencyAffix(c.currency, screen(c.language, c.phone)), { symbol: c.symbol, after: c.after },
      `${c.language} on ${c.phone}, ${c.currency}`);
  }
});

test('ringgit and rupiah at home', () => {
  for (const c of V.edges) {
    const shown = shape(formatMoney(toAmount(c.minor, c.currency), c.currency, screen(c.language, c.phone)));
    if (c.prefix) assert.ok(shown.startsWith(c.prefix), shown);
    if (c.suffix) assert.ok(shown.endsWith(c.suffix), shown);
  }
  assert.equal(toMinor(12500, 'IDR'), 12500, 'IDR minor units unchanged');
});

test('the rule: English keeps the browser’s locale; a language keeps a region that writes it, else its home', () => {
  assert.equal(languageLocale('fr', 'en-GB'), 'fr-FR');
  assert.equal(languageLocale('de', 'en-GB'), 'de-DE');
  assert.equal(languageLocale('pl', 'en-US'), 'pl-PL');
  assert.equal(languageLocale('uk', 'ru-UA'), 'uk-UA');
  assert.equal(languageLocale('fr', 'en-BE'), 'fr-BE');
  assert.equal(languageLocale('fr', 'de-CH'), 'fr-CH');
  assert.equal(languageLocale('de', 'en-AT'), 'de-AT');
  assert.equal(languageLocale('de', 'de-DE'), 'de-DE');
  assert.equal(languageLocale('fr', 'fr-GB'), 'fr-FR');
  assert.equal(languageLocale('zh-Hans', 'en-GB'), 'zh-Hans-CN');
  assert.equal(languageLocale('zh-Hans', 'en-SG'), 'zh-Hans-SG');
  assert.equal(languageLocale('ms', 'en-GB'), 'ms-MY');
  assert.equal(languageLocale('id', 'en-GB'), 'id-ID');
  assert.equal(languageLocale('en', 'pt-BR'), 'pt-BR', 'English: the browser, untouched, as the page always did');
  assert.equal(languageLocale('en-x-singlish', 'en-SG'), 'en-SG');
  assert.equal(languageLocale('en-x-singlish', 'ms-MY'), 'en-MY');
  assert.ok(languageLocale('en-x-singlish', 'en-GB').startsWith('en-SG'));
  assert.equal(languageLocale('uk', 'uk'), 'uk', 'a bare language takes its own region (uk → UA)');
});

test('the page language drives money; the browser keeps the copied decimal mark', () => {
  try {
    setGuestLocale('en-GB');
    setMoneyLanguage('fr');
    assert.equal(guestLocale(), 'fr-FR');
    assert.equal(plain(formatMoney(12.95, 'GBP')), '12,95 £');
    assert.equal(decimalMark(), '.', 'the bank app on an English browser takes a dot');
    assert.equal(moneyDecimal('GBP'), ',', 'an edit field in French shows a comma');
    assert.equal(moneyDecimal('CHF'), '.', 'francs in French are Swiss: a dot');
    setMoneyLanguage('zh-Hans');
    assert.equal(formatMoney(390, 'SGD'), 'S$390.00');
    setMoneyLanguage('id');
    assert.equal(shape(formatMoney(12500, 'IDR')), 'Rp 12.500');
    setMoneyLanguage('en');
    assert.equal(formatMoney(12.95, 'GBP'), '£12.95');
  } finally {
    setMoneyLanguage('en');
    setGuestLocale('en-GB');
  }
});

test('machine formats never take the language’s style', () => {
  assert.equal(linkAmountMinor(1295, 'GBP'), '12.95');
  assert.equal(linkAmountMinor(125000, 'CHF'), '1250.00');
  assert.equal(linkAmountMinor(39000, 'SGD'), '390.00');
  assert.equal(linkAmountMinor(1250000, 'IDR'), '1250000');
});
