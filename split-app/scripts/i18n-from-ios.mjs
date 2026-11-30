// Builds the guest page's translations from the iOS app's String Catalogs, so the page and
// the App Clip say the same thing in every language and a translation fix in the app reaches
// the web by re-running this script.
//
//   node scripts/i18n-from-ios.mjs [path/to/SplitSwift] [--check]
//
// Default app repo: ~/Desktop/Projects/Apps/OnlyBills/SplitSwift. Reads
//   OnlyBillsClip/Localizable.xcstrings                (the Clip's guest strings: first choice)
//   SplitSwift/Localization/Localizable.xcstrings      (the app's)
//   SplitSwift/Localization/Singlish.json              (the Singlish overlay on English)
// and src/i18n/web-only.json (strings the page has and the app doesn't, translated by hand
// with Tools/l10n/glossary/<lang>.md). Writes src/i18n/messages/<lang>.json for exactly the
// keys the page uses: every literal t('…') / tx('…') in src/ plus src/i18n/keys.js.
// Keys are the English source strings; a catalogue key that differs only in its apostrophes
// or quotes (’ vs ') still matches. --check writes nothing and fails when a file would change
// or a translation is missing.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DYNAMIC_KEYS, UNTRANSLATED, payKeys } from '../src/i18n/keys.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const ios = args.find((a) => !a.startsWith('--')) || join(homedir(), 'Desktop/Projects/Apps/OnlyBills/SplitSwift');
export const LANGS = ['uk', 'pl', 'de', 'fr', 'ms', 'id', 'zh-Hans'];
const SINGLISH = 'en-x-singlish';

// ── The keys the page uses ─────────────────────────────────
const LITERAL = /\b(?:t|tx)\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
const unescape = (s) => s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|.)/g, (w, c) => {
  if (c.startsWith('u{')) return String.fromCodePoint(parseInt(c.slice(2, -1), 16));
  if (c.startsWith('u') && c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
  return { n: '\n', t: '\t' }[c] ?? c;
});
const sources = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (statSync(p).isDirectory()) return f === 'messages' ? [] : sources(p);
  return /\.(jsx?|mjs)$/.test(f) && !/\.test\.mjs$/.test(f) ? [p] : [];
});

/** Every key the page looks up, with where each literal was found. */
export const usedKeys = (srcDir = join(root, 'src')) => {
  const keys = new Map();
  for (const file of sources(srcDir)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(LITERAL)) {
      const key = unescape(m[2]);
      if (!keys.has(key)) keys.set(key, relative(root, file));
    }
  }
  for (const k of [...DYNAMIC_KEYS, ...payKeys()]) if (!keys.has(k)) keys.set(k, 'src/i18n/keys.js');
  return keys;
};

// ── The catalogues ─────────────────────────────────────────
const norm = (s) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');

/** Catalogue unit → the page's entry: a string, plural forms, or text with substitutions. */
const convert = (loc) => {
  if (!loc) return null;
  const plural = loc.variations?.plural;
  if (plural) {
    const forms = {};
    for (const [cat, v] of Object.entries(plural)) if (v.stringUnit?.value != null) forms[cat] = v.stringUnit.value;
    return Object.keys(forms).length ? forms : null;
  }
  const value = loc.stringUnit?.value;
  if (value == null) return null;
  if (!loc.substitutions) return value;
  const subs = {};
  for (const [name, sub] of Object.entries(loc.substitutions)) {
    const forms = { arg: sub.argNum || 1 };
    for (const [cat, v] of Object.entries(sub.variations?.plural || {})) forms[cat] = v.stringUnit?.value ?? '';
    subs[name] = forms;
  }
  return { text: value, subs };
};

const loadCatalog = (file) => {
  const path = join(ios, file);
  if (!existsSync(path)) throw new Error(`No catalogue at ${path}: pass the SplitSwift repo path.`);
  const strings = JSON.parse(readFileSync(path, 'utf8')).strings;
  const exact = new Map(Object.entries(strings));
  const loose = new Map();
  for (const [k, v] of exact) if (!loose.has(norm(k))) loose.set(norm(k), [k, v]);
  return { name: file, find: (key) => (exact.has(key) ? [key, exact.get(key)] : loose.get(norm(key)) || null) };
};

const main = () => {
  const catalogs = [loadCatalog('OnlyBillsClip/Localizable.xcstrings'), loadCatalog('SplitSwift/Localization/Localizable.xcstrings')];
  const singlishRaw = JSON.parse(readFileSync(join(ios, 'SplitSwift/Localization/Singlish.json'), 'utf8'));
  const singlish = new Map(Object.entries(singlishRaw).map(([k, v]) => [norm(k), v]));
  const webOnly = JSON.parse(readFileSync(join(root, 'src/i18n/web-only.json'), 'utf8'));
  const keys = usedKeys();

  const out = { en: {}, [SINGLISH]: {} };
  LANGS.forEach((l) => { out[l] = {}; });
  const missing = {};
  const fromWeb = new Set();
  const staleWeb = [];
  const unknownEverywhere = [];

  for (const key of [...keys.keys()].sort()) {
    if (UNTRANSLATED.has(key)) continue;
    let hit = null;
    for (const c of catalogs) {
      const found = c.find(key);
      // A catalogue entry with translations wins; an English-only one (shouldTranslate:false) is kept English.
      if (found && Object.keys(found[1].localizations || {}).some((l) => l !== 'en')) { hit = found; break; }
      if (found && !hit) hit = found;
    }
    const web = webOnly[key];
    if (hit && web) staleWeb.push(key);
    if (!hit && !web) { unknownEverywhere.push(key); continue; }
    const [catKey, entry] = hit || [key, null];
    // English: plural forms (or English that differs from its key).
    const en = convert(entry?.localizations?.en) ?? web?.en ?? null;
    if (en != null && JSON.stringify(en) !== JSON.stringify(key)) out.en[key] = en;
    if (entry && entry.shouldTranslate === false) continue;
    for (const l of LANGS) {
      const v = convert(entry?.localizations?.[l]) ?? (web ? web[l] : null);
      if (v == null) (missing[l] ||= []).push(key);
      else {
        out[l][key] = v;
        if (!entry?.localizations?.[l]) fromWeb.add(key);
      }
    }
    const sg = singlish.get(norm(catKey)) ?? web?.[SINGLISH];
    if (sg != null) out[SINGLISH][key] = sg;
  }

  const dir = join(root, 'src/i18n/messages');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let changed = 0;
  for (const [lang, table] of Object.entries(out)) {
    const path = join(dir, `${lang}.json`);
    const text = `${JSON.stringify(table, null, 1)}\n`;
    const before = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (before !== text) {
      changed += 1;
      if (!check) writeFileSync(path, text);
    }
    console.log(`${lang.padEnd(14)} ${String(Object.keys(table).length).padStart(4)} strings${before === text ? '' : check ? '  (out of date)' : '  (written)'}`);
  }
  console.log(`${keys.size} keys used, ${UNTRANSLATED.size} brand/fixed terms kept English, ${fromWeb.size} from web-only.json`);
  if (staleWeb.length) console.log(`web-only.json has keys the app now translates (remove them):\n  ${staleWeb.join('\n  ')}`);
  let failed = false;
  if (unknownEverywhere.length) {
    failed = true;
    console.error(`Not in the app's catalogues or web-only.json (add translations):\n${unknownEverywhere.map((k) => `  ${JSON.stringify(k)}  (${keys.get(k)})`).join('\n')}`);
  }
  for (const [l, list] of Object.entries(missing)) {
    failed = true;
    console.error(`${l}: ${list.length} missing:\n${list.map((k) => `  ${JSON.stringify(k)}`).join('\n')}`);
  }
  if (check && changed) { console.error(`${changed} message file(s) out of date: run without --check.`); failed = true; }
  if (failed) process.exit(1);
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
