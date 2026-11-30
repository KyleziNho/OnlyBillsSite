// The languages the guest page speaks, and how a table picks one. A port of the app's
// AppLanguage (SplitSwift/Localization/AppLanguage.swift) and GuestLanguage rules, so a
// guest on the web gets what the App Clip shows: their own earlier pick, else the host's
// language (the link's `l`, then the table's `lang`), else the browser's, else English.
// Pure: no DOM, no storage (src/i18n/index.js holds the state). Tests: i18n.test.mjs.

/** Every language the page ships, in the pill's order (AppLanguage.shipped). */
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'uk', name: 'Українська' },
  { code: 'pl', name: 'Polski' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'ms', name: 'Bahasa Melayu' },
  { code: 'id', name: 'Bahasa Indonesia' },
  { code: 'zh-Hans', name: '简体中文' },
  { code: 'en-x-singlish', name: 'Singlish' },
];

export const ENGLISH = LANGUAGES[0];

/** An overlay on English (Singlish): only ever picked by hand or by a host's link. */
export const isOverlay = (lang) => lang.code.toLowerCase().includes('-x-');

/** "uk-UA" → "uk". null unless it starts with 2–3 ASCII letters. */
export const baseCode = (raw) => {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t) return null;
  const base = t.split(/[-_]/)[0];
  return /^[A-Za-z]{2,3}$/.test(base) ? base.toLowerCase() : null;
};

/**
 * The shipped language a code names: "uk", "uk-UA", "uk_UA", "UK" → Ukrainian. A full code
 * first ("zh-Hans", "en-x-singlish"), then the base; any Chinese is Simplified (the only
 * one shipped). null for anything else.
 */
export const shipped = (raw, list = LANGUAGES) => {
  if (typeof raw === 'string') {
    const full = raw.trim().replace(/_/g, '-').toLowerCase();
    const exact = list.find((l) => l.code.toLowerCase() === full);
    if (exact) return exact;
  }
  const code = baseCode(raw);
  if (!code) return null;
  if (code === 'zh') return list.find((l) => l.code === 'zh-Hans') || null;
  return list.find((l) => l.code === code) || null;
};

/** The language the browser would pick from its preferred list: English when none matches. */
export const bestMatch = (preferences, list = LANGUAGES) => {
  const real = list.filter((l) => !isOverlay(l));
  for (const p of preferences || []) {
    const hit = shipped(p, real);
    if (hit) return hit;
  }
  return real.find((l) => l.code === 'en') || ENGLISH;
};

/** The language a table opens in: the guest's pick, else the host's, else the browser's. */
export const resolveLanguage = ({ saved, host, phone }, list = LANGUAGES) =>
  shipped(saved, list) || shipped(host, list) || bestMatch(phone, list);

/** The pill only shows when there's a choice worth offering (GuestLanguage.showsPicker). */
export const showsPicker = ({ current, saved, phone }, list = LANGUAGES) => {
  if (list.length < 2) return false;
  return shipped(saved, list) != null || current.code !== bestMatch(phone, list).code;
};

/**
 * A language code fit for `l=` / `lang` (TableLink.languageParam): 2–3 letters lowercased,
 * a script kept ("zh-Hans"), a private-use tag kept ("en-x-singlish"), a region dropped.
 * null for anything else, so a bad `l` is ignored, never fatal.
 */
export const languageParam = (raw) => {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t || Array.from(t).length > 16) return null;
  const parts = t.split(/[-_]/).filter((p) => p !== '');
  const base = parts[0];
  if (!base || !/^[A-Za-z]{2,3}$/.test(base)) return null;
  let out = base.toLowerCase();
  let i = 1;
  if (i < parts.length && /^[A-Za-z]{4}$/.test(parts[i])) {
    out += `-${parts[i][0].toUpperCase()}${parts[i].slice(1).toLowerCase()}`;
    i += 1;
  }
  const x = parts.slice(i).findIndex((p) => p.toLowerCase() === 'x');
  if (x >= 0 && i + x + 1 < parts.length) {
    const tag = parts[i + x + 1];
    if (/^[A-Za-z0-9]{1,8}$/.test(tag)) out += `-x-${tag.toLowerCase()}`;
  }
  return out;
};
