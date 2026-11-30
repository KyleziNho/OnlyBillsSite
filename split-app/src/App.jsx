// OnlyBills guest bill pages (onlybills.app/split/?id=…).
// v1 docs (static snapshot shares) → StaticBill. v2 docs (schemaVersion 2) → LiveBill.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cleanVenueName } from './lib/format.js';
import { fetchShared } from './lib/store.js';
import { LoadingPage, StatePage } from './components/Chrome.jsx';
import { Button } from './components/Glass.jsx';
import { RefreshIcon } from './components/Icons.jsx';
import LiveBill from './screens/LiveBill.jsx';
import StaticBill from './screens/StaticBill.jsx';
import { APP_STORE_URL } from './lib/appStore.js';
import { LanguageContext } from './i18n/context.js';
import { languageFor, languageParam, loadLanguage, saveLanguage, setLanguage, t } from './i18n/index.js';

// Demo fixtures only load when asked for — they never ship in the main path.
const loadDemo = () => import('./demoData.js');

const setTitle = (storeName) => {
  document.title = storeName ? `${cleanVenueName(storeName)} · OnlyBills` : `${t('Your share')} · OnlyBills`;
};

/** The language a table opens in, its messages loaded and switched on (GuestLanguageState). */
const openIn = async (host) => {
  const choice = languageFor(host);
  await loadLanguage(choice.lang.code);
  setLanguage(choice.lang.code);
  return choice;
};

const preselect = (people, who) => {
  if (who == null || !people) return null;
  const asIndex = Number(who);
  if (who !== '' && Number.isInteger(asIndex) && people[asIndex]) return asIndex;
  const idx = people.findIndex((p) => (p.name || '').toLowerCase() === String(who).toLowerCase());
  return idx >= 0 ? idx : null;
};

const GetApp = () => (
  <a className="text-btn" href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">{t('Get OnlyBills for iPhone')}</a>
);

export default function App() {
  const [page, setPage] = useState({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // { lang, picker }: the table's language and whether its pill shows (null until known).
  const [language, setLanguageState] = useState(null);
  // The host's language for this table (the link's `l`, else the table's `lang`).
  const hostRef = useRef(null);
  const pick = useCallback(async (code) => {
    saveLanguage(code);
    const choice = await openIn(hostRef.current);
    setLanguageState(choice);
  }, []);
  const retry = useCallback(() => { setPage({ state: 'loading' }); setAttempt((a) => a + 1); }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    const demo = params.get('demo');
    const state = params.get('state');
    // A per-person link (?id=<doc>&p=<gid>): open as that guest.
    const person = params.get('p');
    // The host's language (`&l=`, app 2.4+); a bad one is ignored. Old links have none.
    const linkLanguage = languageParam(params.get('l'));
    hostRef.current = linkLanguage;
    const go = (p) => { if (!cancelled) setPage(p); };
    /** The table's `lang` counts when the link had none (noteTable). */
    const noteTable = async (data) => {
      if (!linkLanguage) hostRef.current = languageParam(data?.lang);
      const choice = await openIn(hostRef.current);
      if (!cancelled) setLanguageState(choice);
    };

    const run = async () => {
      // The pages around a table (loading, not found, offline) use the guest's pick or the browser's.
      await noteTable(null);
      if (demo === 'loading') return;
      if (demo === 'notfound' || demo === 'error' || demo === 'offline') { go({ state: demo }); return; }
      if (demo === '2') {
        const { LIVE_STATES, withRegion } = await loadDemo();
        const fixture = await withRegion((LIVE_STATES[state] || LIVE_STATES.claiming)(), params.get('region'), languageParam(params.get('lang')));
        await noteTable(fixture.data);
        setTitle(fixture.data.storeName);
        go({ state: 'live', id: `demo-${state || 'claiming'}`, data: fixture.data, demo: fixture, person });
        return;
      }
      if (demo === '1' || (!id && import.meta.env.DEV)) {
        const { DEMO_DATA } = await loadDemo();
        await noteTable(DEMO_DATA);
        setTitle(DEMO_DATA.storeName);
        go({ state: 'static', data: DEMO_DATA, person: preselect(DEMO_DATA.people, params.get('person')), sheet: state });
        return;
      }
      if (!id) { go({ state: 'notfound', reason: 'nolink' }); return; }

      try {
        const data = await fetchShared(id);
        if (!data) { go({ state: 'notfound' }); return; }
        await noteTable(data);
        setTitle(data.storeName);
        if (data.schemaVersion === 2) go({ state: 'live', id, data, person });
        else go({ state: 'static', data, person: preselect(data.people, params.get('person')) });
      } catch (e) {
        console.error(e);
        go({ state: navigator.onLine === false || e?.code === 'unavailable' ? 'offline' : 'error' });
      }
    };
    run();
    return () => { cancelled = true; };
  }, [attempt]);

  // Came back online on the offline page → try again by itself.
  useEffect(() => {
    if (page.state !== 'offline' || new URLSearchParams(window.location.search).get('demo')) return undefined;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [page.state, retry]);

  const context = useMemo(() => (language ? { ...language, pick } : null), [language, pick]);
  return <LanguageContext.Provider value={context}><Page page={page} retry={retry} /></LanguageContext.Provider>;
}

function Page({ page, retry }) {
  switch (page.state) {
    case 'loading':
      return <LoadingPage />;
    case 'notfound':
      return (
        <StatePage art="receipts" title={page.reason === 'nolink' ? t('No bill here yet') : t('We can’t find this bill')}
          body={page.reason === 'nolink'
            ? t('Open the link or scan the QR code from whoever paid to see your share.')
            : t('The link may be mistyped, or the bill was taken down. Ask whoever shared it to send it again.')}
          secondary={<GetApp />} />
      );
    case 'offline':
      return (
        <StatePage art="receipts" title={t('You’re offline')}
          body={t('Connect to Wi-Fi or mobile data and the bill will open by itself.')}
          action={<Button tone="accent" onClick={retry} icon={<RefreshIcon size={18} strokeWidth={2.4} />}>{t('Try again')}</Button>} />
      );
    case 'error':
      return (
        <StatePage art="receipts" title={t('Couldn’t open this bill')}
          body={t('Something went wrong on our side. Try again in a moment.')}
          action={<Button tone="accent" onClick={retry} icon={<RefreshIcon size={18} strokeWidth={2.4} />}>{t('Try again')}</Button>}
          secondary={<GetApp />} />
      );
    case 'live':
      return <LiveBill docId={page.id} initialData={page.data} demo={page.demo || null} personId={page.person || null} />;
    default:
      return <StaticBill data={page.data} initialPerson={page.person} initialSheet={page.sheet} />;
  }
}
