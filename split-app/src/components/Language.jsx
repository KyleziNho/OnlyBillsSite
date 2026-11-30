// The table's language pill: a glass capsule in the top row (globe + the language's own
// name), the App Clip's GuestLanguagePill. Tapping it opens the browser's own picker (a
// native <select> laid over the capsule), so it works with every screen reader and on
// every phone. Shown only when there's a choice worth offering (languages.js showsPicker);
// it scrolls away with the header, like the Clip's.
import { LANGUAGES } from '../i18n/languages.js';
import { t } from '../i18n/t.js';
import { useLanguage } from '../i18n/context.js';

const GlobeIcon = ({ size = 15 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="icon">
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5s1.2-6.1 3.5-8.5z" />
  </svg>
);

export function LanguagePill() {
  const ctx = useLanguage();
  if (!ctx || !ctx.picker) return null;
  const { lang, pick } = ctx;
  return (
    <label className="lang-pill glass" data-testid="guest-language">
      <GlobeIcon />
      <span className="lang-pill-name" lang={lang.code === 'en-x-singlish' ? 'en-SG' : lang.code}>{lang.name}</span>
      <select className="lang-pill-select" value={lang.code} aria-label={t('Language')}
        onChange={(e) => pick(e.target.value)}>
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code === 'en-x-singlish' ? 'en-SG' : l.code}>{l.name}</option>
        ))}
      </select>
    </label>
  );
}
