// Formats a catalogue entry the way String(localized:) does on iOS, so the app's
// translations work here unchanged. Pure (Node tests import it).
//
// An entry (as scripts/i18n-from-ios.mjs writes it) is one of:
//   "Pay %@ %@"                                   a format string
//   { "one": "%lld item", "other": "%lld items" } plural forms, picked by the first number
//   { "text": "%1$@ з %#@n@", "subs": { "n": { "arg": 2, "one": "%2$lld", … } } }
//                                                 a substitution with its own plural forms
// Placeholders: %@ (text), %lld / %d (whole numbers), %1$@ / %2$lld (positional), %% (%).

const TOKEN = /%(?:(\d+)\$)?(#@(\w+)@|@|ll[du]|l[du]|[dui]|f|%)/g;

/** Plural category for `n` in `language` ("one", "few", "many", "other"). */
export const pluralCategory = (n, language) => {
  try {
    return new Intl.PluralRules(language).select(Number(n));
  } catch {
    return Number(n) === 1 ? 'one' : 'other';
  }
};

const pickForm = (forms, n, language) => {
  const cat = pluralCategory(n, language);
  return forms[cat] ?? forms.other ?? forms.one ?? '';
};

const show = (v) => (v == null ? '' : String(v));

/**
 * Fills `format` with `args`. Unnumbered placeholders take the next argument (starting at
 * `first`, 1-based); numbered ones take theirs. Substitutions recurse with the same args.
 */
const fill = (format, args, subs, language, first = 1) => {
  let next = first;
  return String(format).replace(TOKEN, (whole, pos, spec, subName) => {
    if (spec === '%') return '%';
    if (subName) {
      const sub = subs?.[subName];
      if (!sub) return whole;
      const n = args[(sub.arg || 1) - 1];
      next = Math.max(next, (sub.arg || 1) + 1);
      return fill(pickForm(sub, n, language), args, subs, language, sub.arg || 1);
    }
    const index = pos ? Number(pos) : next;
    if (!pos) next += 1;
    return show(args[index - 1]);
  });
};

/** The first number among the arguments (what a plural entry is chosen by). */
const firstNumber = (args) => args.find((a) => typeof a === 'number' && Number.isFinite(a));

/** An entry formatted for `language` ("uk", "en"…; plural rules) with `args`. */
export const formatMessage = (entry, args = [], language = 'en') => {
  if (entry == null) return '';
  if (typeof entry === 'string') return fill(entry, args, null, language);
  if (typeof entry.text === 'string') return fill(entry.text, args, entry.subs, language);
  const n = firstNumber(args) ?? 0;
  return fill(pickForm(entry, n, language), args, null, language);
};

/** Placeholders an entry (any form) uses, normalised for comparison: ["@", "lld"]. */
export const placeholdersOf = (entry) => {
  const texts = [];
  const walk = (e) => {
    if (e == null) return;
    if (typeof e === 'string') { texts.push(e); return; }
    if (typeof e.text === 'string') {
      // A substitution stands for its argument: count it as that placeholder.
      texts.push(e.text.replace(/%#@(\w+)@/g, (w, name) => {
        const sub = e.subs?.[name];
        return sub ? `%${sub.arg}$lld` : w;
      }));
      return;
    }
    const forms = ['other', 'many', 'few', 'one', 'two', 'zero'].map((k) => e[k]).filter((x) => typeof x === 'string');
    texts.push(forms[0] ?? '');
  };
  walk(entry);
  const out = [];
  for (const t of texts) {
    let next = 1;
    for (const m of t.matchAll(TOKEN)) {
      if (m[2] === '%') continue;
      const index = m[1] ? Number(m[1]) : next;
      if (!m[1]) next += 1;
      const kind = m[2] === '@' ? '@' : m[2].startsWith('#') ? '#' : 'n';
      out[index - 1] = kind;
    }
  }
  return Array.from(out, (k) => k || '?');
};
