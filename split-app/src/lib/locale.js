// How money LOOKS for this guest ("12,95 £", "R$ 11,00", "S$390.00"). It never changes what
// the bill is in or any amount: the currency always comes from the bill. A port of the app's
// one rule (AppLanguage.locale / Money.locale / Money.currencyStyle / Money.currencyString,
// docs/LOCALIZATION.md "Money"):
//  - English: the browser's own locale, as this page always did ("£12.95", "R$ 11,00").
//  - uk / pl / de / fr / ms / id / zh-Hans: the language's own conventions, in the browser's
//    region when the language is written there (fr-BE, de-AT, de-CH), else the language's
//    home (fr-FR, uk-UA, zh-Hans-CN …).
//  - A currency with one home region where the language is written takes that region's
//    style (a franc bill in German or French: "CHF 1'250.00"; a Singapore dollar bill in
//    Chinese: zh-Hans-SG), and a shared "$"/"¥" borrowed from there is told apart away from
//    it ("S$390.00", "CN¥").
//  - GBP / EUR / PLN / UAH keep their own sign in those languages ("12,95 £", not "GBP").
//  - Singlish: Singapore English ("$12.50"; "S$12.50" off a Singapore browser).
// Machine formats (payment links, Pix, Firestore) never come here. The copied Amount row
// keeps the BROWSER's decimal mark (the bank app's), like the app's plainAmount.
// Tests pin the browser locale with setGuestLocale() and the language with setMoneyLanguage().

const FALLBACK = 'en-GB';
let pinned = null;
let detected = null;
let languageCode = 'en';

/** The first browser language Intl can format money in, else en-GB. */
const detect = () => {
  try {
    const nav = typeof navigator === 'undefined' ? null : navigator;
    const wanted = [...(nav?.languages || []), nav?.language].filter((l) => typeof l === 'string' && l);
    for (const l of wanted) {
      try {
        const [ok] = Intl.NumberFormat.supportedLocalesOf(l);
        if (ok) return ok;
      } catch { /* malformed tag: try the next one */ }
    }
  } catch { /* odd navigator or Intl: use the fallback */ }
  return FALLBACK;
};

/** The browser's locale ("pt-BR"): the phone's, in the app's terms. */
export const phoneLocale = () => pinned || (detected ??= detect());

/** Pins the browser locale (tests, previews); null goes back to the browser's. */
export const setGuestLocale = (locale) => {
  pinned = locale || null;
  detected = null;
  styles.clear();
};

/** The page's language for money ("en", "uk", "zh-Hans", "en-x-singlish"). */
export const setMoneyLanguage = (code) => {
  languageCode = code || 'en';
};
export const moneyLanguage = () => languageCode;

// ── The rule's tables (AppLanguage.swift) ───────────────────
const HOME_REGIONS = {
  uk: ['UA'], pl: ['PL'], de: ['DE', 'AT', 'CH', 'LI', 'LU', 'BE'], fr: ['FR', 'BE', 'CH', 'LU', 'MC', 'CA'],
  ms: ['MY', 'SG', 'BN'], id: ['ID'], zh: ['CN', 'SG'],
};
const PRIMARY_REGION = { uk: 'UA', pl: 'PL', de: 'DE', fr: 'FR', ms: 'MY', id: 'ID', zh: 'CN' };
/** A currency's one home region (the euro has none). */
const CURRENCY_REGION = { CHF: 'CH', PLN: 'PL', UAH: 'UA', MYR: 'MY', SGD: 'SG', IDR: 'ID', CNY: 'CN' };
/** The currency a region pays in, for the regions the rule can land in (and common browsers). */
const REGION_CURRENCY = {
  UA: 'UAH', PL: 'PLN', DE: 'EUR', AT: 'EUR', CH: 'CHF', LI: 'CHF', LU: 'EUR', BE: 'EUR', FR: 'EUR', MC: 'EUR',
  CA: 'CAD', MY: 'MYR', SG: 'SGD', BN: 'BND', ID: 'IDR', CN: 'CNY', GB: 'GBP', US: 'USD', IE: 'EUR', NL: 'EUR',
  ES: 'EUR', IT: 'EUR', PT: 'EUR', GR: 'EUR', FI: 'EUR', SE: 'SEK', NO: 'NOK', DK: 'DKK', CZ: 'CZK', HU: 'HUF',
  RO: 'RON', BG: 'EUR', BR: 'BRL', MX: 'MXN', AR: 'ARS', CO: 'COP', PE: 'PEN', CL: 'CLP', AU: 'AUD', NZ: 'NZD',
  HK: 'HKD', TW: 'TWD', MO: 'MOP', JP: 'JPY', KR: 'KRW', IN: 'INR', TH: 'THB', PH: 'PHP', VN: 'VND', AE: 'AED',
  TR: 'TRY', IL: 'ILS', ZA: 'ZAR',
};
/** Currencies whose sign is theirs alone: written with it in our languages ("12,95 £"). */
const OWN_SIGN = new Set(['GBP', 'EUR', 'PLN', 'UAH']);
const SHARED_SIGNS = new Set(['$', '¥', 'kr', 'Kr', 'kr.']);
const DISTINCT_SIGNS = {
  SGD: 'S$', AUD: 'A$', CAD: 'CA$', NZD: 'NZ$', HKD: 'HK$', TWD: 'NT$', MXN: 'MX$', USD: 'US$', BND: 'B$',
};
const SHIPPED_MONEY = new Set(['uk', 'pl', 'de', 'fr', 'ms', 'id', 'zh']);

/** { language, script, region, currency } of a BCP 47 tag; region filled in when missing. */
const parts = (tag) => {
  try {
    const l = new Intl.Locale(tag);
    const region = l.region || new Intl.Locale(tag).maximize().region || null;
    return { language: l.language, script: l.script || null, region, tag };
  } catch {
    return { language: 'en', script: null, region: 'GB', tag: FALLBACK };
  }
};
const carriedCurrency = (tag) => (/-u-(?:.*-)?cu-([a-z]{3})/i.exec(tag)?.[1] || '').toUpperCase() || null;
const make = (code, region) => (region ? `${code}-${region}` : code);
const baseOf = (code) => code.split('-')[0].toLowerCase();

/**
 * The screen's locale for a language on this browser (AppLanguage.locale(base:)).
 * English is the browser's own locale; an overlay (Singlish) is Singapore English.
 */
export const languageLocale = (code, phone = phoneLocale()) => {
  const base = parts(phone);
  if (code.includes('-x-')) {
    const home = ['SG', 'MY', 'BN'].includes(base.region);
    if (home && base.language === 'en') return phone;
    // Off a Singapore browser it carries the browser's currency, so money can tell this
    // screen isn't in Singapore ("S$12.50"). Style only.
    const cur = REGION_CURRENCY[base.region] || 'XXX';
    return home ? make('en', base.region) : `en-SG${cur !== 'SGD' ? `-u-cu-${cur.toLowerCase()}` : ''}`;
  }
  const b = baseOf(code);
  if (code === 'en' || !PRIMARY_REGION[b]) return phone;
  const home = (HOME_REGIONS[b] || []).includes(base.region);
  if (base.language === code && home) return phone;
  return make(code, home ? base.region : PRIMARY_REGION[b]);
};

/** The screen's locale for the page's language: what money and dates are written in. */
export const guestLocale = () => languageLocale(languageCode);

/** The language money is styled for in a locale (AppLanguage.moneyLanguage): null for English. */
const moneyLanguageOf = (tag) => {
  const { language, script } = parts(tag);
  if (!language || language === 'en' || !SHIPPED_MONEY.has(language)) return null;
  return language === 'zh' ? `zh-${script || 'Hans'}` : language;
};

/** The locale money in `code` is written in, from the screen's (Money.locale(_:for:)). */
const localeFor = (screen, code) => {
  if (!CURRENCY_REGION[code]) return screen;
  const lang = moneyLanguageOf(screen);
  if (!lang) return screen;
  const plain = languageLocale(lang, screen);
  const home = CURRENCY_REGION[code];
  const current = parts(plain).region;
  if (!(HOME_REGIONS[baseOf(lang)] || []).includes(home) || !current || current === home
    || REGION_CURRENCY[current] === code) return plain;
  return make(lang, home);
};

const signOf = (code, locale) => {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).formatToParts(1)
      .find((p) => p.type === 'currency')?.value ?? null;
  } catch { return null; }
};

const styles = new Map();
/**
 * How `code` is written on a screen in `screen`: the Intl locale and display to format with,
 * and the sign to write instead of a shared one borrowed from the currency's home (or null).
 */
export const moneyStyle = (screen, code) => {
  const key = `${screen}|${code}`;
  if (styles.has(key)) return styles.get(key);
  let style;
  try {
    const locale = localeFor(screen, code);
    const lang = parts(locale).language;
    const narrow = OWN_SIGN.has(code) && lang !== 'en' && SHIPPED_MONEY.has(lang);
    // A shared sign from the currency's home, on a screen that isn't there: S$, CN¥, US$…
    const here = parts(screen);
    const styled = parts(locale);
    const carried = carriedCurrency(screen);
    const away = styled.region !== here.region || (carried != null && carried !== REGION_CURRENCY[here.region]);
    let sign = null;
    if (away) {
      const home = signOf(code, locale);
      if (home && SHARED_SIGNS.has(home)) {
        const own = signOf(code, screen);
        sign = own && own !== code && !SHARED_SIGNS.has(own) ? own : DISTINCT_SIGNS[code] || code;
      }
    }
    // Swiss francs in Switzerland read "CHF 1'250.00" in German and French alike, as the
    // app's CLDR writes them; browsers' fr-CH data puts the sign after ("1 250.00 CHF").
    const swiss = code === 'CHF' && styled.region === 'CH' && lang !== 'en' ? 'de-CH' : null;
    style = { locale: swiss || locale, display: narrow ? 'narrowSymbol' : 'symbol', sign };
  } catch {
    style = { locale: screen, display: 'symbol', sign: null };
  }
  styles.set(key, style);
  return style;
};

/** The browser's decimal mark, for the copied Amount row: "," for pt-BR or de-DE. */
export const decimalMark = (locale = phoneLocale()) => {
  try {
    return new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === 'decimal')?.value || '.';
  } catch { return '.'; }
};

/** The decimal mark amounts in `currency` are shown with on this screen (edit fields). */
export const moneyDecimal = (currency, screen = guestLocale()) => decimalMark(moneyStyle(screen, String(currency || 'GBP').toUpperCase()).locale);

/**
 * The locale dates (and other words Intl writes) are in: the screen's, except that an
 * English page on a browser in another language writes English dates in its region
 * ("Sat 29 Nov" on a pt-BR browser, never "sáb., 29 de nov."), as the app does.
 */
export const dateLocale = () => {
  const screen = guestLocale();
  const p = parts(screen);
  if (p.language === 'en') return screen;
  if (languageCode !== 'en' && !languageCode.includes('-x-')) return screen;
  const tag = p.region ? `en-${p.region}` : 'en-GB';
  try { return Intl.DateTimeFormat.supportedLocalesOf(tag)[0] || 'en-GB'; } catch { return 'en-GB'; }
};
