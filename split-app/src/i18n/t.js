// The page's words in the current language: t(), list helpers and the translator the pay
// sheet uses. Pure (no JSON imports), so lib/ code and Node tests can use it; index.js
// registers the message tables and switches the language.
import { formatMessage } from './message.js';
import { ENGLISH, isOverlay, shipped } from './languages.js';
import { setMoneyLanguage } from '../lib/locale.js';

const tables = {};
let current = ENGLISH;

/** Makes a language's messages available (index.js; tests). */
export const registerMessages = (code, table) => { tables[code] = table || {}; };
export const hasMessages = (code) => !!tables[code];

/** Switches words, money and dates to `code` (falls back to English). */
export const applyLanguage = (code) => {
  current = shipped(code) || ENGLISH;
  setMoneyLanguage(current.code);
  return current;
};

export const currentLanguage = () => current;

/** Plural rules and Intl formatting language for a page language. */
export const intlLanguage = (lang = current) => (isOverlay(lang) ? 'en' : lang.code);

/** `key` in the page's language, filled with `args`; English when the language lacks it. */
export const t = (key, ...args) => {
  const entry = tables[current.code]?.[key] ?? tables.en?.[key] ?? key;
  return formatMessage(entry, args, intlLanguage());
};

const english = () => current.code === 'en' || isOverlay(current);

/** "Kyle, Sam & Ana" / "Kyle, Sam і Ana": names joined the page language's way. */
export const listAnd = (names) => {
  if (names.length <= 1) return names[0] || '';
  if (english()) return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
  try { return new Intl.ListFormat(intlLanguage(), { type: 'conjunction' }).format(names); } catch { return names.join(', '); }
};

/** "US dollars or euros", as the page's language lists alternatives. */
export const listOr = (names) => {
  if (names.length <= 1) return names[0] || '';
  if (english()) return names.join(' or ');
  try { return new Intl.ListFormat(intlLanguage(), { type: 'disjunction' }).format(names); } catch { return names.join(' / '); }
};

/** The translator payMethods.js words the pay sheet with. */
export const payWords = () => ({ t, list: listOr });

/** "1 item" / "3 items" (the app has "1 item" as its own string, then the plural). */
export const itemCount = (n) => (n === 1 ? t('1 item') : t('%lld items', n));
