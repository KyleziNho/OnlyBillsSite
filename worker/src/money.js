// Money in a preview, written the way the host's language writes it: the app's rule
// (docs/LOCALIZATION.md "Money"; AppLanguage.locale(base:currency:) and Money.currencyString
// in the app repo), for a reader whose country we don't know (a preview is built once, for
// whoever opens the chat). So the language's home region stands in for the phone's.
//  - English: exactly as before (the guest page's formatMoney in its own locale, en-GB
//    when the runtime has no browser languages): "£12.32".
//  - uk/pl/de/fr/ms/id/zh-Hans: the language's home style ("12,95 £" in French). A currency
//    with one home region where the language is written takes that region's style
//    (CHF → de-CH "CHF 1’250.00", SGD → zh-SG, MYR → ms-MY, IDR → id-ID "Rp 192.912").
//  - GBP/EUR/PLN/UAH keep their own sign in those languages ("12,95 £", not "12,95 GBP").
//  - A shared sign ("$", "¥") borrowed from the currency's home is told apart away from it:
//    a Singapore dollar bill in Chinese reads "S$12.95". Singlish is Singapore English and,
//    since the reader may not be in Singapore, writes "S$12.95" too.
// Amounts are rounded by the guest page's own engine (money.js) first, so they never differ.
import { displayDigits, toMinor, toAmount } from '../../split-app/src/lib/money.js';
import { formatMoney } from '../../split-app/src/lib/format.js';
import { LANGUAGES } from './i18n.js';

/** A currency's one home region (AppLanguage.currencyRegions; the euro has none). */
export const CURRENCY_REGIONS = { CHF: 'CH', PLN: 'PL', UAH: 'UA', MYR: 'MY', SGD: 'SG', IDR: 'ID', CNY: 'CN' };
/** Currencies written with their own sign in our non-English languages (Money.ownSignCurrencies). */
const OWN_SIGN = new Set(['GBP', 'EUR', 'PLN', 'UAH']);
/** Signs several currencies write alone (Money.sharedSigns). */
const SHARED_SIGNS = new Set(['$', '¥', 'kr', 'Kr', 'kr.']);
/** Unambiguous dollar signs (Money.distinctSigns). */
const DISTINCT_SIGNS = { SGD: 'S$', AUD: 'A$', CAD: 'CA$', NZD: 'NZ$', HKD: 'HK$', TWD: 'NT$', MXN: 'MX$', USD: 'US$', BND: 'B$' };

const tag = (lang, region) => `${lang === 'en-x-singlish' ? 'en' : lang}-${region}`;

/** The BCP 47 locale money in `currency` is written in for `lang` (null for English). */
export function moneyLocale(lang, currency) {
  const spec = LANGUAGES[lang];
  if (!spec?.region) return null;
  const home = CURRENCY_REGIONS[currency];
  // English (and Singlish, which writes like English) never moves to the currency's home.
  const moved = lang !== 'en-x-singlish' && home && home !== spec.region && spec.homes.includes(home);
  return tag(lang, moved ? home : spec.region);
}

const sign = (locale, currency) => {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(1).find((p) => p.type === 'currency')?.value || null;
  } catch {
    return null;
  }
};

/** The sign to write instead of a shared one borrowed from the currency's home, or null. */
function foreignSign(lang, currency, locale) {
  const base = tag(lang, LANGUAGES[lang].region);
  // Away from home: the style moved to the currency's home region, or Singlish (Singapore
  // English) read by someone who may not be in Singapore.
  const away = locale !== base || lang === 'en-x-singlish';
  const home = away ? sign(locale, currency) : null;
  if (!home || !SHARED_SIGNS.has(home)) return null;
  const own = sign(base, currency);
  if (own && own !== currency && !SHARED_SIGNS.has(own)) return own;
  return DISTINCT_SIGNS[currency] || currency;
}

/** `amount` in `currency` as a preview in `lang` writes it: "£12.32", "12,32 £", "S$12.95". */
export function formatPreviewMoney(amount, currency, lang = 'en') {
  const code = String(currency || 'GBP').trim().toUpperCase();
  const locale = moneyLocale(lang, code);
  if (!locale) return formatMoney(amount, code);
  const minor = toMinor(Number.isFinite(amount) ? amount : 0, code);
  const value = minor === 0 ? 0 : toAmount(minor, code);
  const digits = displayDigits(minor, code);
  let parts;
  try {
    const narrow = OWN_SIGN.has(code) && lang !== 'en-x-singlish';
    parts = new Intl.NumberFormat(locale, {
      style: 'currency', currency: code, currencyDisplay: narrow ? 'narrowSymbol' : 'symbol',
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).formatToParts(value);
  } catch {
    return formatMoney(amount, code);
  }
  const replacement = foreignSign(lang, code, locale);
  return parts
    .map((p) => (p.type === 'currency' && replacement ? replacement : p.type === 'minusSign' ? '−' : p.value))
    .join('');
}
