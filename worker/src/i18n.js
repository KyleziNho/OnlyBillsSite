// Previews in the host's language. The app puts the host's app language on every link it
// makes (`&l=uk`) and on the table doc (`lang`); the preview uses the link's, else the doc's,
// else English. Strings come from i18n.json (keyed by the English, built by
// scripts/i18n.mjs from the app's String Catalogs + l10n/preview-strings.json).
import STRINGS from './i18n.json' with { type: 'json' };

/**
 * The languages the app ships (AppLanguage.shipped), with what a preview needs:
 * `region` is where money is written when the reader's own country isn't known
 * (AppLanguage.primaryRegions; Singlish is Singapore English), `homes` where the language
 * writes money its own way (AppLanguage.homeRegions), `og` the og:locale.
 */
export const LANGUAGES = {
  en: { html: 'en-GB', og: 'en_GB' },
  uk: { region: 'UA', homes: ['UA'], html: 'uk', og: 'uk_UA' },
  pl: { region: 'PL', homes: ['PL'], html: 'pl', og: 'pl_PL' },
  de: { region: 'DE', homes: ['DE', 'AT', 'CH', 'LI', 'LU', 'BE'], html: 'de', og: 'de_DE' },
  fr: { region: 'FR', homes: ['FR', 'BE', 'CH', 'LU', 'MC', 'CA'], html: 'fr', og: 'fr_FR' },
  ms: { region: 'MY', homes: ['MY', 'SG', 'BN'], html: 'ms', og: 'ms_MY' },
  id: { region: 'ID', homes: ['ID'], html: 'id', og: 'id_ID' },
  'zh-Hans': { region: 'CN', homes: ['CN', 'SG'], html: 'zh-Hans', og: 'zh_CN' },
  'en-x-singlish': { region: 'SG', homes: ['SG', 'MY', 'BN'], html: 'en-SG', og: 'en_SG' },
};

/**
 * The shipped language a code names, as AppLanguage.shipped(_:): the full code first
 * ("zh-Hans", "en-x-singlish"; case and "_" don't matter), then its base ("uk-UA" → "uk");
 * any Chinese is Simplified, an unknown overlay is English. Null for anything else.
 */
export function resolveLanguage(raw) {
  if (typeof raw !== 'string' || raw.length > 35) return null;
  const full = raw.trim().replace(/_/g, '-').toLowerCase();
  const exact = Object.keys(LANGUAGES).find((code) => code.toLowerCase() === full);
  if (exact) return exact;
  const base = full.split('-')[0];
  if (!/^[a-z]{2,3}$/.test(base)) return null;
  if (base === 'zh') return 'zh-Hans';
  return LANGUAGES[base] ? base : null;
}

/** The English `key` in `lang` (English when it has no translation), `%@` filled in order. */
export function t(lang, key, ...args) {
  const text = (lang !== 'en' && STRINGS[key]?.[lang]) || key;
  let i = 0;
  return text.replace(/%(?:(\d)\$)?@/g, (_, n) => String(n ? args[Number(n) - 1] : args[i++]));
}
