// Builds src/i18n.json: every preview string, keyed by its English source, in each language
// the app ships. Strings the app's String Catalogs already have are copied from them (so a
// translation fix in the app reaches the previews on the next run); the rest come from
// l10n/preview-strings.json, written per the app's glossaries.
//
//   npm run i18n                      # app repo at ~/Desktop/Projects/Apps/OnlyBills/SplitSwift
//   npm run i18n -- <path to app repo>
//
// Fails (exit 1) when a catalog string is missing, a placeholder doesn't match, or a
// hand-written string has since appeared in a catalog (move it to CATALOG then).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const app = path.resolve(process.argv[2] || path.join(os.homedir(), 'Desktop/Projects/Apps/OnlyBills/SplitSwift'));

/** The languages the app ships besides English (AppLanguage.shipped). */
export const LANGUAGES = ['uk', 'pl', 'de', 'fr', 'ms', 'id', 'zh-Hans', 'en-x-singlish'];
/** Preview strings whose English is a key in the app or Clip catalog. */
const CATALOG = ['Tap what you had'];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
// The Clip's first: it's the guest's own wording where both have the key.
const catalogs = ['OnlyBillsClip/Localizable.xcstrings', 'SplitSwift/Localization/Localizable.xcstrings']
  .map((f) => readJson(path.join(app, f)).strings);
const singlish = readJson(path.join(app, 'SplitSwift/Localization/Singlish.json'));
const manual = readJson(path.join(root, 'l10n/preview-strings.json'));

const problems = [];
const placeholders = (s) => (s.match(/%(\d\$)?@/g) || []).length;

const fromCatalog = (key) => {
  const out = {};
  for (const lang of LANGUAGES) {
    if (lang === 'en-x-singlish') {
      // Singlish.json keeps only the values that differ from English.
      if (typeof singlish[key] === 'string') out[lang] = singlish[key];
      continue;
    }
    const unit = catalogs.map((c) => c[key]?.localizations?.[lang]?.stringUnit).find(Boolean);
    if (unit?.value) out[lang] = unit.value;
    else problems.push(`"${key}": no ${lang} in the catalogs`);
  }
  return out;
};

const strings = {};
for (const key of CATALOG) {
  if (!catalogs.some((c) => c[key])) problems.push(`"${key}" isn't in the catalogs any more`);
  strings[key] = fromCatalog(key);
}
for (const [key, value] of Object.entries(manual)) {
  if (key.startsWith('_')) continue;
  if (catalogs.some((c) => c[key])) problems.push(`"${key}" is in the app's catalogs now: add it to CATALOG, drop it from l10n/preview-strings.json`);
  strings[key] = value;
}
for (const [key, byLang] of Object.entries(strings)) {
  for (const [lang, text] of Object.entries(byLang)) {
    if (!LANGUAGES.includes(lang)) problems.push(`"${key}": unknown language ${lang}`);
    if (placeholders(text) !== placeholders(key)) problems.push(`"${key}" (${lang}): placeholders don't match: ${text}`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
const sorted = Object.fromEntries(Object.keys(strings).sort().map((k) => [k, strings[k]]));
fs.writeFileSync(path.join(root, 'src/i18n.json'), `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`src/i18n.json: ${Object.keys(sorted).length} strings (${CATALOG.length} from the app's catalogs, ${app})`);
