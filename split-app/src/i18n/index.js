// The guest page's words, in the table's language. Messages are the app's own String
// Catalog translations, keyed by the English source string (scripts/i18n-from-ios.mjs
// writes src/i18n/messages/<lang>.json), so the page and the App Clip say the same thing.
//
//   t('Pay %@', 'Kyle')          → "Заплатити Kyle"
//   t('%lld items', 3)           → "3 позиції"
//
// A key a language lacks falls back to English (the key itself, or en.json's plural forms).
// Which language: languageFor() below, the Clip's GuestLanguageState rule (languages.js).
import en from './messages/en.json';
import { isOverlay, resolveLanguage, showsPicker } from './languages.js';
import { hasMessages, registerMessages, applyLanguage } from './t.js';

export { LANGUAGES, languageParam } from './languages.js';
export { t, listAnd, listOr, payWords, currentLanguage, intlLanguage } from './t.js';

registerMessages('en', en);

// Loaded on demand: a guest only ever downloads their own language.
const LOADERS = {
  uk: () => import('./messages/uk.json'),
  pl: () => import('./messages/pl.json'),
  de: () => import('./messages/de.json'),
  fr: () => import('./messages/fr.json'),
  ms: () => import('./messages/ms.json'),
  id: () => import('./messages/id.json'),
  'zh-Hans': () => import('./messages/zh-Hans.json'),
  'en-x-singlish': () => import('./messages/en-x-singlish.json'),
};

/** Fetches a language's messages (at once for English or one already loaded). */
export const loadLanguage = async (code) => {
  if (hasMessages(code) || !LOADERS[code]) return;
  try {
    const mod = await LOADERS[code]();
    registerMessages(code, mod.default || mod);
  } catch {
    /* offline mid-load: the page stays in English rather than breaking */
  }
};

/** Switches the page's words, money, dates and <html lang>. Load first (loadLanguage). */
export const setLanguage = (code) => {
  const lang = applyLanguage(code);
  try { document.documentElement.lang = isOverlay(lang) ? 'en-SG' : lang.code; } catch { /* no DOM */ }
  return lang;
};

// ── The guest's pick, remembered on this browser for later tables ──
/** The Clip's key for the same thing (App Group default "ob_guest_.language"). */
export const SAVED_KEY = 'ob_guest_.language';

export const savedLanguage = () => {
  try { return localStorage.getItem(SAVED_KEY); } catch { return null; }
};
export const saveLanguage = (code) => {
  try { localStorage.setItem(SAVED_KEY, code); } catch { /* private mode */ }
};

/** The browser's preferred languages, best first. */
export const browserLanguages = () => {
  try {
    const nav = typeof navigator === 'undefined' ? null : navigator;
    return [...(nav?.languages || []), nav?.language].filter((l) => typeof l === 'string' && l);
  } catch { return []; }
};

/** The language a table opens in (host: the link's `l`, else the table's `lang`), and the pill. */
export const languageFor = (host) => {
  const saved = savedLanguage();
  const phone = browserLanguages();
  const lang = resolveLanguage({ saved, host, phone });
  return { lang, picker: showsPicker({ current: lang, saved, phone }) };
};
