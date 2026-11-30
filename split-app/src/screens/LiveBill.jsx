// The live table (schemaVersion 2), guest side. Everyone at the table opens the same
// link, says who they are and taps what they had; claims, edits and "I've paid" are
// field-level Firestore updates, so a whole table tapping at once merges cleanly.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HOST_ID, liveTotals, normalizeLive, percentChargeRefresh, personFromLink, pickGuestColor, tablePhase, hasAnyPayMethod,
  UNIT_EPS, claimValue, claimedUnits, formatUnits, isMultiUnit, unitsLeft, unitsOf, withClaim,
} from '../lib/bill.js';
import { cleanVenueName, currencyAffix, formatMoney, haptic, maxItemPrice, roundMoney } from '../lib/format.js';
import { parseAmount, toMinor } from '../lib/money.js';
import { plainAmount } from '../lib/payText.js';
import { moneyDecimal } from '../lib/locale.js';
import { itemCount, t } from '../i18n/t.js';
import { tx } from '../i18n/tx.js';
import { DELETE, NOW, subscribeShared, updateShared } from '../lib/store.js';
import { useOnline, withViewTransition } from '../lib/motion.js';
import { Avatar, AvatarStack, FacesProvider } from '../components/Avatar.jsx';
import { tableFaces } from '../lib/faces.js';
import { Money } from '../components/Money.jsx';
import { Row, Section } from '../components/Section.jsx';
import { HeroArt } from '../components/HeroArt.jsx';
import { Button, GlassBar } from '../components/Glass.jsx';
import { Sheet } from '../components/Sheet.jsx';
import { PayMethods, SettleRateLine } from '../components/Pay.jsx';
import { settledShare } from '../lib/payMethods.js';
import {
  Backdrop, CompactBar, Footer, ImageViewer, LiveBadge, StatusPill, Toast, VenueHeader,
} from '../components/Chrome.jsx';
import { useToast } from '../lib/useToast.js';
import {
  CheckIcon, ChevronDown, ChevronRight, MinusIcon, PencilIcon, PhotoIcon, PlusIcon, UndoIcon,
} from '../components/Icons.jsx';

// ── Per-device identity ──────────────────────────────────
const identityKey = (docId) => `ob_guest_${docId}`;
const loadIdentity = (docId) => {
  try { return JSON.parse(localStorage.getItem(identityKey(docId))) || null; } catch { return null; }
};
const saveIdentity = (docId, identity) => {
  try {
    if (identity) localStorage.setItem(identityKey(docId), JSON.stringify(identity));
    else localStorage.removeItem(identityKey(docId));
  } catch { /* private mode */ }
};

const newId = (prefix) => {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 7);
};

const useNow = (ms = 30000) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
};

// ── Page ─────────────────────────────────────────────────
export default function LiveBill({ docId, initialData, demo = null, personId = null }) {
  const [bill, setBill] = useState(() => normalizeLive(initialData));
  // A per-person link (&p=gst_…) names who this is, and wins over a saved identity.
  // "Not you?" still works; the link applies again on the next open.
  const [linked] = useState(() => {
    const g = personFromLink(bill, personId);
    return g ? { gid: g.id, name: g.name } : null;
  });
  const [identity, setIdentity] = useState(() => linked || (demo ? demo.identity || null : loadIdentity(docId)));
  useEffect(() => { if (linked && !demo) saveIdentity(docId, linked); }, [linked, demo, docId]);
  const [sheet, setSheet] = useState(() => {                        // 'pay' | {edit: item | 'new'}
    if (demo?.sheetEdit) return { edit: normalizeLive(initialData).items.find((i) => i.id === demo.sheetEdit) || 'new' };
    return demo?.sheet || null;
  });
  const [editMode, setEditMode] = useState(false);
  // What the pay sheet is for, fixed when it opens so its title/buttons don't flip
  // underneath the guest while it animates away after "I've paid".
  const [payMode, setPayMode] = useState(null);
  const [denied, setDenied] = useState(!!demo?.denied);
  const [gone, setGone] = useState(false);
  const [conn, setConn] = useState(demo?.conn || null);              // null | 'offline' | 'reconnecting'
  const [viewer, setViewer] = useState(null);
  const [toast, showToast] = useToast();
  const now = useNow();
  const online = useOnline();
  const headerRef = useRef(null);
  const nameInputRef = useRef(null);
  const [joinName, setJoinName] = useState('');

  // Snapshot → state, with friendly diffs ("Sam joined", "Dad paid").
  const identityRef = useRef(identity);
  useEffect(() => { identityRef.current = identity; }, [identity]);
  const prevRef = useRef(null);

  useEffect(() => {
    if (demo) return undefined;
    return subscribeShared(docId, (data, meta) => {
      if (!data) { setGone(true); return; }
      const next = normalizeLive(data);
      const prev = prevRef.current;
      const mine = identityRef.current?.gid;
      if (prev) {
        const prevIds = new Set(prev.guests.map((g) => g.id));
        next.guests.forEach((g) => {
          if (g.id === mine) return;
          if (next.paid[g.id] && !prev.paid[g.id] && !g.isHost) showToast(t('%@ paid', g.name), { person: g });
          else if (!prevIds.has(g.id) && !g.isHost) showToast(t('%@ joined the table', g.name), { person: g });
        });
        if (next.closed && !prev.closed) {
          const host = next.guests.find((g) => g.isHost)?.name;
          showToast(next.hostSplit
            ? (host ? t('%@’s splitting this one', host) : t('The host’s splitting this one'))
            : (host ? t('%@ finished the table', host) : t('The host finished the table')));
        }
      }
      prevRef.current = next;
      setGone(false);
      setConn(meta.fromCache && !navigator.onLine ? 'offline' : null);
      setBill(next);
    }, (err) => {
      console.error(err);
      setConn('reconnecting');
    });
  }, [docId, demo, showToast]);

  // ── Writes ──────────────────────────────────────────────
  const phaseInfo = tablePhase(bill, { now, denied: denied || gone });
  const { phase, canEdit, canPay, hostSplit } = phaseInfo;

  const write = useCallback(async (fields, { optimistic, paymentOnly = false } = {}) => {
    if (optimistic) setBill(optimistic);
    if (demo) {
      // Demo: simulate the rules — after close/expiry only payments get through.
      if (demo.denyEdits && !paymentOnly) {
        setDenied(true);
        setBill(normalizeLive(demo.data));
        showToast(t('This table has closed, so claims are locked'), { tone: 'quiet' });
      }
      return true;
    }
    try {
      await updateShared(docId, fields);
      return true;
    } catch (e) {
      console.error(e);
      if (e?.code === 'permission-denied') {
        if (!paymentOnly) setDenied(true);
        showToast(paymentOnly ? t('Couldn’t save that because the table has closed') : t('This table has closed, so claims are locked'), { tone: 'quiet' });
      } else {
        setConn('reconnecting');
        showToast(t('Couldn’t save. Check your connection.'), { tone: 'quiet' });
      }
      return false;
    }
  }, [demo, docId, showToast]);

  // ── Derived ─────────────────────────────────────────────
  const totals = useMemo(() => liveTotals(bill), [bill]);
  // One distinct face per guest — the same faces the host's phone shows (faces.js).
  const faces = useMemo(() => tableFaces(bill.guests), [bill.guests]);
  const host = bill.guests.find((g) => g.isHost);
  // The host's name, or '' (then every sentence uses its no-name wording, never "the host" in a name slot).
  const hostName = host?.name || '';
  const me = identity ? bill.guests.find((g) => g.id === identity.gid) : null;
  const myTotal = me ? totals.totalFor(me.id) : 0;
  const myItems = me ? bill.items.filter((i) => i.claimedBy.includes(me.id)) : [];
  const isPaid = !!(me && bill.paid[me.id]);
  const paidAmt = me ? bill.paidAmount[me.id] : undefined;
  const topUp = isPaid && paidAmt != null ? roundMoney(myTotal - paidAmt, bill.currency) : 0;
  const owesTopUp = topUp > 0.005;
  const venue = cleanVenueName(bill.storeName);
  const currentPayMode = isPaid && !owesTopUp ? 'settled' : owesTopUp ? 'topup' : 'pay';
  const sheetMode = payMode || currentPayMode;
  const openPay = () => { setPayMode(currentPayMode); setSheet('pay'); haptic(6); };
  const assigned = phase === 'assigned';

  // Opened from a per-person link and there's money to send: show the pay sheet once
  // (per browser session), after the page has landed. Not while claims are still open.
  const owesNow = !!me && myTotal > 0.005 && (!isPaid || owesTopUp);
  const autoPayFor = linked && me?.id === linked.gid && canPay && phase !== 'open' && owesNow && !demo?.sheet
    ? currentPayMode : null;
  useEffect(() => {
    if (!autoPayFor || !linked) return undefined;
    const key = `ob_autopay_${docId}_${linked.gid}`;
    try { if (sessionStorage.getItem(key)) return undefined; } catch { /* private mode */ }
    const t = setTimeout(() => {
      try { sessionStorage.setItem(key, '1'); } catch { /* private mode */ }
      setPayMode(autoPayFor);
      setSheet((s) => s || 'pay');
    }, 450);
    return () => clearTimeout(t);
  }, [autoPayFor, linked, docId]);

  // ── Actions ─────────────────────────────────────────────
  const join = (raw) => {
    const name = raw.trim().slice(0, 24);
    if (!name || !canEdit) return;
    const gid = newId('gst_');
    const color = pickGuestColor(bill.guests.map((g) => g.color), bill.guests.length);
    const mine = { gid, name };
    haptic(10);
    withViewTransition(() => {
      setIdentity(mine);
      if (!demo) saveIdentity(docId, mine);
      setBill((b) => ({ ...b, guests: [...b.guests, { id: gid, name, color, joinedAt: Date.now(), isHost: false, addedByHost: false }] }));
    });
    write({ [`guests.${gid}`]: { name, color, joinedAt: NOW } });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** "That's me": reuse an existing guest on this device (no write needed). */
  const becomeGuest = (g) => {
    haptic(10);
    const mine = { gid: g.id, name: g.name };
    withViewTransition(() => {
      setIdentity(mine);
      if (!demo) saveIdentity(docId, mine);
    });
    showToast(phase === 'assigned' ? t('Hi %@', g.name) : t('Welcome back, %@', g.name), { person: g });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const notMe = () => {
    withViewTransition(() => {
      setIdentity(null);
      if (!demo) saveIdentity(docId, null);
      setEditMode(false);
    });
  };

  const toggleClaim = (item) => {
    if (!me) { nudgeJoin(); return; }
    if (!canEdit) return;
    const mine = item.claimedBy.includes(me.id);
    haptic(8);
    // First tap claims one unit (`true`, as every app version reads it); tapping again unclaims entirely.
    const next = { ...bill, items: bill.items.map((i) => (i.id !== item.id ? i : withClaim(i, me.id, mine ? 0 : 1))) };
    write({ [`items.${item.id}.claimedBy.${me.id}`]: mine ? DELETE : true }, { optimistic: next });
  };

  /** The units stepper on a multi-quantity row: set my claim to `units` (≤ 0 deletes it). */
  const setUnits = (item, units) => {
    if (!me) { nudgeJoin(); return; }
    if (!canEdit) return;
    haptic(5);
    const next = { ...bill, items: bill.items.map((i) => (i.id !== item.id ? i : withClaim(i, me.id, units))) };
    write({ [`items.${item.id}.claimedBy.${me.id}`]: units > UNIT_EPS ? claimValue(units) : DELETE }, { optimistic: next });
  };

  const nudgeJoin = () => {
    haptic([6, 30, 6]);
    const el = nameInputRef.current;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus({ preventScroll: true });
      el.closest('.join-field')?.classList.remove('is-nudged');
      requestAnimationFrame(() => el.closest('.join-field')?.classList.add('is-nudged'));
    }
    showToast(t('Add your name first, then tap away'), { tone: 'quiet' });
  };

  const saveItem = (item, values) => {
    if (!canEdit) return;
    if (item === 'new') {
      const id = newId('itm_');
      const order = Math.max(-1, ...bill.items.map((i) => i.order)) + 1;
      const fresh = { id, order, name: values.name, price: values.price, discount: 0, qty: values.qty, claimedBy: [], claims: {} };
      const items = [...bill.items, fresh];
      // Percentage charges follow the items; keep their stored amount current for older apps.
      write({ [`items.${id}`]: { order, name: values.name, price: values.price, qty: values.qty, claimedBy: {} },
        ...percentChargeRefresh(bill, items) },
        { optimistic: { ...bill, items } });
      showToast(t('Added to the bill'));
    } else {
      // A re-priced line drops its printed item discount (the new price is the price).
      const repriced = Math.abs(values.price - item.price) > 0.0001 && item.discount > 0;
      const edited = { ...values, ...(repriced ? { discount: 0 } : {}) };
      const items = bill.items.map((i) => (i.id === item.id ? { ...i, ...edited } : i));
      write({
        [`items.${item.id}.name`]: values.name,
        [`items.${item.id}.price`]: values.price,
        [`items.${item.id}.qty`]: values.qty,
        ...(repriced ? { [`items.${item.id}.discount`]: DELETE } : {}),
        ...percentChargeRefresh(bill, items),
      }, { optimistic: { ...bill, items } });
      showToast(t('Item updated'));
    }
    setSheet(null);
  };

  const deleteItem = (item) => {
    const items = bill.items.filter((i) => i.id !== item.id);
    write({ [`items.${item.id}`]: DELETE, ...percentChargeRefresh(bill, items) }, { optimistic: { ...bill, items } });
    setSheet(null);
    showToast(t('Removed %@', item.name));
  };

  const markPaid = () => {
    if (!me || !canPay) return;
    const amount = roundMoney(myTotal, bill.currency);
    haptic([8, 40, 8]);
    setSheet(null);
    // Same value the shipping app understands ('confirmed'), plus what was owed at the
    // time so a later edit reads "+£x since you paid" on both sides. The card celebrates
    // with its own mount animations once the sheet has cleared (no page-wide snapshot).
    setBill((b) => ({ ...b, paid: { ...b.paid, [me.id]: 'confirmed' }, paidAmount: { ...b.paidAmount, [me.id]: amount } }));
    write({ [`paid.${me.id}`]: 'confirmed', [`paidAmount.${me.id}`]: amount }, { paymentOnly: true });
    showToast(owesTopUp ? t('All square again, thanks') : hostName ? t('Marked as paid. %@ will see it.', hostName) : t('Marked as paid. The host will see it.'));
  };

  const unmarkPaid = () => {
    if (!me || !canPay) return;
    haptic(8);
    setSheet(null);
    setBill((b) => {
      const paid = { ...b.paid }; delete paid[me.id];
      const paidAmount = { ...b.paidAmount }; delete paidAmount[me.id];
      return { ...b, paid, paidAmount };
    });
    write({ [`paid.${me.id}`]: DELETE, [`paidAmount.${me.id}`]: DELETE }, { paymentOnly: true });
    showToast(t('Marked as not paid'), { tone: 'quiet' });
  };

  const onCopied = (label, ok) => showToast(ok ? t('%@ copied', label) : t('Couldn’t copy. Press and hold to select it'), { tone: ok ? undefined : 'quiet' });

  const closeSheet = useCallback(() => setSheet(null), []);
  const closeViewer = useCallback(() => setViewer(null), []);

  // ── CTA ─────────────────────────────────────────────────
  let cta = null;
  if (!me && phase === 'open') {
    cta = <JoinCta name={joinName} />;
  } else if (me && canPay) {
    if (myItems.length === 0) {
      if (phase === 'open') cta = <Button key="tap" tone="quiet" disabled>{t('Tap what you had')}</Button>;
    } else if (myTotal < 0.005) {
      cta = <Button key="zero" tone="quiet" disabled>{t('Nothing to pay')}</Button>;
    } else if (isPaid && !owesTopUp) {
      cta = (
        <Button key="paid" tone="paid" onClick={openPay} icon={<span className="btn-tick"><CheckIcon size={14} strokeWidth={3.2} /></span>}>
          {t('Paid')} <Money value={paidAmt ?? myTotal} currency={bill.currency} roll={false} />
        </Button>
      );
    } else {
      // The same amount the sheet's buttons carry (the settle currency when the host set one).
      const due = payNow(bill, myTotal, owesTopUp ? topUp : 0, paidAmt);
      cta = (
        <Button key={owesTopUp ? 'topup' : 'pay'} tone="accent" onClick={openPay}>
          {owesTopUp ? <>{t('Pay the extra')} <Money value={due.amount} currency={due.currency} /></>
            : hostName ? tx('Pay %@ %@', hostName, <Money value={due.amount} currency={due.currency} />)
              : <>{t('Pay')} <Money value={due.amount} currency={due.currency} /></>}
        </Button>
      );
    }
  }

  return (
    <FacesProvider value={faces}>
    <div className="app-shell">
      <main className={`page phase-${phase}`}>
        <Backdrop photo={bill.restaurantPhotoUrl} />
        <CompactBar headerRef={headerRef} bill={bill}
          trailing={me && myItems.length > 0 ? <Money value={myTotal} currency={bill.currency} className="compact-money" /> : null} />
        <VenueHeader bill={bill} headerRef={headerRef} badge={assigned ? null : <LiveBadge phase={hostSplit ? 'expired' : phase} />}
          extraMeta={bill.guests.length > 1 ? t('%lld at the table', bill.guests.length) : null} />

        {assigned ? (
          <AssignedNote host={host} hostName={hostName} />
        ) : phase !== 'open' && (
          <PhaseBanner phase={phase} hostName={hostName} canPay={canPay} joined={!!me} gone={gone} hostSplit={hostSplit} />
        )}

        {me ? (
          <ShareCard me={me} bill={bill} totals={totals} myItems={myItems} myTotal={myTotal}
            isPaid={isPaid} paidAmt={paidAmt} topUp={owesTopUp ? topUp : 0} phase={phase}
            hostName={hostName} onNotMe={!isPaid ? notMe : null} onOpenPay={openPay} />
        ) : phase === 'open' ? (
          <JoinCard bill={bill} totals={totals} host={host} inputRef={nameInputRef}
            name={joinName} setName={setJoinName} onJoin={join} onPick={becomeGuest} />
        ) : (
          <FindYourself bill={bill} totals={totals} hostName={hostName} onPick={becomeGuest} />
        )}

        <BillSection bill={bill} totals={totals} me={me} canEdit={canEdit && !!me} phase={phase}
          editMode={editMode} setEditMode={setEditMode}
          onClaim={toggleClaim} onUnits={setUnits} onEdit={(item) => setSheet({ edit: item })} />

        <ExtrasSection bill={bill} totals={totals} />

        {(me || (phase !== 'open' && !assigned)) && bill.guests.length > 0 && (
          <TableSection bill={bill} totals={totals} me={me} />
        )}

        {bill.receiptImageUrl && (
          <Section className="receipt-section">
            <Row onClick={() => setViewer(bill.receiptImageUrl)} inset="leading"
              leading={<span className="receipt-thumb"><img src={bill.receiptImageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /></span>}
              title={t('The receipt')} subtitle={t('Check it against the bill')}
              trailing={<ChevronRight size={16} className="chev" />} />
          </Section>
        )}

        <Footer screen={`live:${phase}${me ? ':joined' : ''}`} />

        {cta && <GlassBar>{cta}</GlassBar>}
      </main>

      <Sheet open={sheet === 'pay' && !!me} onClose={closeSheet}
        title={sheetMode === 'settled' ? t('You’re all square') : sheetMode === 'topup' ? t('Pay the extra') : hostName ? t('Pay %@', hostName) : t('Pay the host')}
        subtitle={venue}
        footer={me && canPay ? (
          sheetMode === 'settled'
            ? <Button tone="quiet" onClick={unmarkPaid} icon={<UndoIcon size={17} />}>{t('Not paid yet? Undo')}</Button>
            : <Button tone="positive" onClick={markPaid} icon={<CheckIcon size={18} strokeWidth={2.8} />}>
                {sheetMode === 'topup' ? t('I’ve paid the extra') : hostName ? t('I’ve paid %@', hostName) : t('I’ve paid')}
              </Button>
        ) : null}>
        {me && (
          <PaySheetBody bill={bill} totals={totals} me={me} myItems={myItems} myTotal={myTotal}
            mode={sheetMode} paidAmt={paidAmt} topUp={owesTopUp ? topUp : 0} hostName={hostName}
            venue={venue} onCopied={onCopied} onOpenQr={setViewer} />
        )}
      </Sheet>

      <EditSheet open={!!sheet?.edit} item={sheet?.edit} currency={bill.currency} onClose={closeSheet}
        onSave={saveItem} onDelete={deleteItem} />

      <ImageViewer url={viewer} alt={t('Receipt')} onClose={closeViewer} />
      <Toast toast={toast} />
      <StatusPill kind={!online ? 'offline' : conn} />
    </div>
    </FacesProvider>
  );
}

// ── Banners ──────────────────────────────────────────────
function PhaseBanner({ phase, hostName, canPay, joined, gone, hostSplit }) {
  const closed = phase === 'closed';
  // The host took the bill to split it themselves: nothing to do here.
  if (hostSplit) {
    return (
      <section className="card banner banner-expired" style={{ viewTransitionName: 'banner' }}>
        <HeroArt name="scan" size={84} eager />
        <div className="banner-text">
          <h2 className="banner-title">{hostName ? t('%@’s splitting this one', hostName) : t('The host’s splitting this one')}</h2>
          <p className="banner-body">{hostName ? t('The table has closed. %@ will send you what you owe.', hostName) : t('The table has closed. The host will send you what you owe.')}</p>
        </div>
      </section>
    );
  }
  return (
    <section className={`card banner banner-${phase}`} style={{ viewTransitionName: 'banner' }}>
      <HeroArt name={closed ? 'allclear' : 'scan'} size={84} eager />
      <div className="banner-text">
        <h2 className="banner-title">{closed ? t('Totals are final') : t('This table has closed')}</h2>
        <p className="banner-body">
          {closed ? (hostName ? t('%@ finished the table.', hostName) : t('The host finished the table.'))
            : gone ? t('It’s no longer live.') : t('Claims are locked now.')}{' '}
          {canPay
            ? (joined ? t('You can still pay and mark yourself as paid.') : t('Find your name to see what you owe.'))
            : hostName ? t('Settle anything left directly with %@.', hostName) : t('Settle anything left directly with the host.')}
        </p>
      </div>
    </section>
  );
}

/** Assigned tables: no banner, just who split it. */
function AssignedNote({ host, hostName }) {
  return (
    <p className="assigned-note">
      {host && <Avatar id={host.id} name={host.name} color={host.color} size={22} />}
      <span>{hostName ? tx('%@ split the bill', <strong>{hostName}</strong>) : t('Split by the host')}</span>
    </p>
  );
}

// ── Join ─────────────────────────────────────────────────
function JoinCta({ name }) {
  const trimmed = name.trim();
  return (
    <Button tone="accent" type="submit" form="join-form" disabled={!trimmed}>
      {trimmed ? tx('Join as %@', <span className="btn-name">{trimmed}</span>) : t('Join the table')}
    </Button>
  );
}

function JoinCard({ bill, totals, host, inputRef, name, setName, onJoin, onPick }) {
  const others = bill.guests.filter((g) => !g.isHost);
  return (
    <>
      <section className="card join-card" style={{ viewTransitionName: 'share' }}>
        <HeroArt name="claim" size={132} eager />
        <h2 className="join-title">{t('Who are you?')}</h2>
        <p className="join-sub">{t('Add your name, then tap what you had.')}</p>
        <form id="join-form" className="join-field" onSubmit={(e) => { e.preventDefault(); onJoin(name); }}
          onAnimationEnd={(e) => e.currentTarget.classList.remove('is-nudged')}>
          <label htmlFor="join-name" className="sr-only">{t('Your name')}</label>
          <input id="join-name" ref={inputRef} className="field" type="text" placeholder={t('Your name')}
            value={name} onChange={(e) => setName(e.target.value)}
            maxLength={24} autoComplete="given-name" autoCapitalize="words" enterKeyHint="go" spellCheck={false} />
        </form>
        {host && (
          <p className="join-host">
            <Avatar id={host.id} name={host.name} color={host.color} size={20} />
            <span>{tx('%@ is hosting and paid the bill', <strong>{host.name}</strong>)}</span>
          </p>
        )}
      </section>

      {others.length > 0 && (
        <Section title={t('Already at the table')} labelId="already-title"
          footer={t('On a new phone? Tap your name to pick up where you left off.')}>
          {others.map((g, i) => {
            const n = bill.items.filter((it) => it.claimedBy.includes(g.id)).length;
            return (
              <Row key={g.id} index={i} onClick={() => onPick(g)} inset="leading"
                leading={<Avatar id={g.id} name={g.name} color={g.color} size={36} />}
                title={g.name}
                subtitle={g.addedByHost ? (host?.name ? t('Added by %@', host.name) : t('Added by the host'))
                  : n ? `${itemCount(n)} · ${formatMoney(totals.totalFor(g.id), bill.currency)}` : t('Just joined')}
                trailing={<span className="link-label">{t('That’s me')}</span>}
                aria-label={t('That’s me: %@', g.name)} />
            );
          })}
        </Section>
      )}
    </>
  );
}

function FindYourself({ bill, totals, hostName, onPick }) {
  const people = bill.guests.filter((g) => !g.isHost);
  if (!people.length) return null;
  return (
    <Section title={t('Find your name')} labelId="find-title"
      footer={hostName ? t('Not listed? Ask %@ what you owe.', hostName) : t('Not listed? Ask the host what you owe.')}>
      {people.map((g, i) => (
        <Row key={g.id} index={i} onClick={() => onPick(g)} inset="leading"
          leading={<Avatar id={g.id} name={g.name} color={g.color} size={36} />}
          title={g.name}
          subtitle={bill.paid[g.id] ? <span className="paid-label"><CheckIcon size={13} strokeWidth={3} />{t('Paid')}</span> : null}
          trailing={<><Money value={totals.totalFor(g.id)} currency={bill.currency} roll={false} className="row-money" /><ChevronRight size={16} className="chev" /></>} />
      ))}
    </Section>
  );
}

// ── Your share ───────────────────────────────────────────
function ShareCard({ me, bill, totals, myItems, myTotal, isPaid, paidAmt, topUp, phase, hostName, onNotMe, onOpenPay }) {
  const extras = totals.chargesFor(me.id).reduce((s, c) => s + c.share, 0);
  const settle = settledShare(bill.payment, bill.currency, myTotal);
  const shared = myItems.filter((i) => i.claimedBy.length > 1).length;
  let sub;
  if (!myItems.length) {
    sub = phase === 'open' ? t('Tap what you had below.') : phase === 'assigned' ? t('Nothing on this bill is down to you.') : t('You didn’t claim anything here.');
  } else {
    const bits = [itemCount(myItems.length)];
    if (shared) bits.push(t('%lld shared', shared));
    if (Math.abs(extras) > 0.005) {
      const shown = formatMoney(Math.abs(extras), bill.currency);
      bits.push(extras < 0 ? t('less %@ discount', shown) : t('incl. %@ extras', shown));
    }
    sub = bits.join(' · ');
  }
  return (
    <section className={`card share-card ${isPaid ? 'is-paid' : ''}`} style={{ viewTransitionName: 'share' }} aria-label={t('Your share')}>
      <div className="share-head">
        <Avatar id={me.id} name={me.name} color={me.color} size={40} />
        <div className="share-who">
          <span className="eyebrow">{t('Your share')}</span>
          <span className="share-name">{me.name}</span>
        </div>
        {isPaid ? (
          <span className="pill pill-paid"><CheckIcon size={13} strokeWidth={3} />{t('Paid')}</span>
        ) : onNotMe ? (
          <button type="button" className="text-btn small" onClick={onNotMe}>{t('Not you?')}</button>
        ) : null}
      </div>
      {/* The paid coin sits beside the total, not over the breakdown below. */}
      <div className="share-main">
        <Money value={myTotal} currency={bill.currency} className={`share-total ${myTotal < 0.005 ? 'is-zero' : ''}`} />
        {settle.settle && !isPaid && myTotal > 0.005 && (
          <p className="share-settle">{t('Your share %@ · you pay %@', formatMoney(myTotal, bill.currency), formatMoney(settle.amount, settle.currency))}</p>
        )}
        <p className="share-sub">{sub}</p>
        {isPaid && (
          <p className="share-paid-line">
            {topUp > 0
              ? <button type="button" className="text-btn topup" onClick={onOpenPay}><PlusIcon size={14} strokeWidth={2.8} />{t('%@ since you paid', formatMoney(topUp, bill.currency))}</button>
              : paidAmt != null && paidAmt - myTotal > 0.005
                ? <span className="overpaid">{t('You paid %@, %@ over your share now.', formatMoney(paidAmt, bill.currency), formatMoney(paidAmt - myTotal, bill.currency))}</span>
                : <span>{hostName ? t('You paid %@ %@', hostName, formatMoney(paidAmt ?? myTotal, bill.currency)) : t('You paid %@', formatMoney(paidAmt ?? myTotal, bill.currency))}</span>}
          </p>
        )}
        {isPaid && !topUp && <HeroArt name="paid" size={104} className="share-art" delay={260} />}
      </div>
      {myItems.length > 0 && <ShareBreakdown me={me} bill={bill} totals={totals} />}
    </section>
  );
}

const BREAKDOWN_KEY = 'ob.shareBreakdown';

/** "Show breakdown" under the share: my slice of each item, my share of each charge, my total. */
function ShareBreakdown({ me, bill, totals }) {
  const [open, setOpen] = useState(() => {
    try { return sessionStorage.getItem(BREAKDOWN_KEY) === '1'; } catch { return false; }
  });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    haptic(6);
    try { sessionStorage.setItem(BREAKDOWN_KEY, next ? '1' : '0'); } catch { /* private mode */ }
  };
  const { items, charges, total } = totals.breakdownFor(me.id);
  const cur = bill.currency;
  return (
    <div className={`share-breakdown ${open ? 'is-open' : ''}`}>
      <button type="button" className="breakdown-toggle" aria-expanded={open} aria-controls="share-breakdown" onClick={toggle}>
        <span>{open ? t('Hide breakdown') : t('Show breakdown')}</span>
        <ChevronDown size={16} strokeWidth={2.6} className="breakdown-chev" />
      </button>
      <div className="breakdown-body" id="share-breakdown" inert={!open}>
        <ul className="breakdown-inner" aria-label={t('Your breakdown')}>
          {items.map((r) => (
            <li className="breakdown-row" key={r.id}>
              <span className="breakdown-name">
                <span>{r.name}</span>
                {r.detail && <span className="breakdown-detail">{r.detail}</span>}
              </span>
              {r.qty > 1 && <span className="chip" aria-label={t('quantity %lld', r.qty)}>×{r.qty}</span>}
              <Money value={r.amount} currency={cur} roll={false} className="breakdown-money" />
            </li>
          ))}
          {charges.map((c) => (
            <li className="breakdown-row is-quiet" key={c.id}>
              <span className="breakdown-name">{c.name}</span>
              <Money value={c.amount} currency={cur} roll={false} className="breakdown-money" />
            </li>
          ))}
          <li className="breakdown-row is-total">
            <span className="breakdown-name">{t('Your total')}</span>
            <Money value={total} currency={cur} roll={false} className="breakdown-money" />
          </li>
        </ul>
      </div>
    </div>
  );
}

// ── The bill ─────────────────────────────────────────────
function useLongPress(onLong, ms = 480) {
  const t = useRef(null);
  const fired = useRef(false);
  const start = useRef(null);
  const clear = () => { clearTimeout(t.current); t.current = null; };
  return {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      clear();
      t.current = setTimeout(() => { fired.current = true; haptic(12); onLong(); }, ms);
    },
    onPointerMove: (e) => {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e) => { e.preventDefault(); clear(); if (!fired.current) { fired.current = true; onLong(); } },
    wasLong: () => { const f = fired.current; fired.current = false; return f; },
  };
}

function ItemRow({ item, index, bill, me, myShare, canClaim, canEdit, editMode, onClaim, onUnits, onEdit, assigned = false }) {
  const guestById = useMemo(() => Object.fromEntries(bill.guests.map((g) => [g.id, g])), [bill.guests]);
  const claimers = item.claimedBy.map((id) => guestById[id]).filter(Boolean);
  const mine = !!me && item.claimedBy.includes(me.id);
  const { wasLong, ...press } = useLongPress(() => canEdit && onEdit(item));
  const interactive = editMode ? canEdit : canClaim;

  // Multi-quantity rows (×2 naan) count units: each claim holds some of the qty.
  const multi = isMultiUnit(item);
  const qty = Math.round(item.qty);
  const claimed = claimedUnits(item);
  const left = unitsLeft(item);
  const myUnits = mine ? unitsOf(item, me.id) : 0;
  const stepper = multi && mine && !editMode && canClaim && canEdit;

  const who = claimers.length === 0 ? null
    : multi && !assigned && claimed <= item.qty + UNIT_EPS
      ? (left > 0 ? t('%@ of %lld claimed · %@ left', formatUnits(claimed), qty, formatUnits(left)) : t('%@ of %lld claimed', formatUnits(claimed), qty))
      : claimers.length === 1 ? (claimers[0].id === me?.id ? t('You') : claimers[0].name)
        : t('Split %lld ways', claimers.length);

  const body = (
    <>
      {!editMode && canClaim && (
        <span className={`check ${mine ? 'is-on' : ''}`} aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M6.5 12.4l3.6 3.6 7.4-7.6" /></svg>
        </span>
      )}
      <span className="row-body">
        <span className="row-title">{item.name}</span>
        <span className="row-sub">
          {claimers.length === 0
            ? <span className="grabs">{assigned ? t('Not split') : t('Up for grabs')}</span>
            : <><AvatarStack people={claimers} size={20} label={claimers.map((c) => c.name).join(', ')} /><span>{who}</span></>}
        </span>
      </span>
      {stepper ? (
        <span className="stepper unit-stepper" role="group" aria-label={t('How many %@ you had', item.name)}>
          <button type="button" onClick={() => onUnits(item, myUnits - 1)}
            aria-label={myUnits - 1 > UNIT_EPS ? t('One fewer') : t('Remove your claim')}>
            <MinusIcon size={15} strokeWidth={2.6} />
          </button>
          <span className="stepper-val" aria-live="polite">{t('%@ of %lld', formatUnits(myUnits), qty)}</span>
          <button type="button" onClick={() => onUnits(item, myUnits + 1)} disabled={left < 1 - UNIT_EPS} aria-label={t('One more')}>
            <PlusIcon size={15} strokeWidth={2.6} />
          </button>
        </span>
      ) : item.qty > 1.5 && <span className="chip" aria-label={t('quantity %lld', Math.round(item.qty))}>{Math.round(item.qty)}</span>}
      <span className="row-trailing item-price">
        <Money value={item.price} currency={bill.currency} roll={false} className="row-money" />
        {item.discount > 0 && <span className="my-share"><s>{formatMoney(item.price + item.discount, bill.currency)}</s></span>}
        {mine && Math.abs(myShare - item.price) > 0.005 && <span className="my-share">{t('You · %@', formatMoney(myShare, bill.currency))}</span>}
      </span>
      {editMode && canEdit && <PencilIcon size={16} className="edit-glyph" />}
    </>
  );

  if (!interactive) {
    return <div className={`row item-row ${mine ? 'is-mine' : ''}`} style={{ '--i': index }}>{body}</div>;
  }
  if (stepper) {
    // The stepper can't sit inside the row's button, so the row is a plain box with a
    // full-size tap target behind its content and the stepper raised above it.
    return (
      <div className="row item-row has-stepper is-mine" style={{ '--i': index }}>
        <button type="button" className="row-hit" aria-pressed="true" aria-label={item.name}
          {...(canEdit ? press : {})}
          onClick={() => { if (!wasLong()) onClaim(item); }} />
        {body}
      </div>
    );
  }
  return (
    <button type="button" className={`row item-row is-tappable ${mine ? 'is-mine' : ''} ${editMode ? 'is-editing' : ''}`}
      style={{ '--i': index }}
      aria-pressed={editMode ? undefined : mine}
      aria-label={editMode ? t('Edit %@', item.name) : undefined}
      {...(canEdit && !editMode ? press : {})}
      onClick={() => {
        if (!editMode && wasLong()) return;
        if (editMode) onEdit(item); else onClaim(item);
      }}>
      {body}
    </button>
  );
}

function BillSection({ bill, totals, me, canEdit, phase, editMode, setEditMode, onClaim, onUnits, onEdit }) {
  const grabs = totals.unclaimed.length;
  const canClaim = phase === 'open';
  const assigned = phase === 'assigned';
  const trailing = editMode
    ? <button type="button" className="text-btn" onClick={() => setEditMode(false)}>{t('Done')}</button>
    : grabs > 0
      ? <span className="quiet">{assigned ? t('%lld not split · %@', grabs, formatMoney(totals.unclaimedValue, bill.currency))
        : t('%lld up for grabs · %@', grabs, formatMoney(totals.unclaimedValue, bill.currency))}</span>
      : bill.items.length > 0 && !assigned ? <span className="all-claimed"><CheckIcon size={13} strokeWidth={3} />{t('All claimed')}</span> : null;

  return (
    <Section title={t('The bill')} trailing={trailing} className={`bill-section ${editMode ? 'is-editing' : ''}`} id="the-bill" labelId="bill-title">
      {bill.items.length === 0 && (
        <div className="row empty-row"><span className="row-body"><span className="row-sub">{t('No items yet. The host is still adding them.')}</span></span></div>
      )}
      {bill.items.map((item, i) => (
        <ItemRow key={item.id} item={item} index={i} bill={bill} me={me}
          myShare={me ? totals.itemShareFor(item, me.id) : 0}
          canClaim={canClaim} canEdit={canEdit} editMode={editMode} onClaim={onClaim} onUnits={onUnits} onEdit={onEdit}
          assigned={assigned} />
      ))}
      {editMode && canEdit && (
        <Row onClick={() => onEdit('new')} className="add-row" inset="leading"
          leading={<span className="add-dot"><PlusIcon size={15} strokeWidth={2.8} /></span>}
          title={t('Add something missing')} />
      )}
      {!editMode && canEdit && (
        <div className="bill-tools">
          <button type="button" className="text-btn" onClick={() => setEditMode(true)}>
            <PencilIcon size={15} />{t('Something wrong? Edit items')}
          </button>
        </div>
      )}
    </Section>
  );
}

function ExtrasSection({ bill, totals }) {
  return (
    <Section className="extras" footer={bill.charges.length ? t('Service and extras are shared in proportion to what you ordered.') : null}>
      {totals.charges.map((c) => (
        <Row key={c.id} title={c.name} className="charge-row"
          trailing={<Money value={c.amount} currency={bill.currency} roll={false} className="row-money quiet" />} />
      ))}
      <Row title={t('Bill total')} className="total-row"
        trailing={<Money value={totals.grandTotal} currency={bill.currency} className="row-money strong" />} />
    </Section>
  );
}

function TableSection({ bill, totals, me }) {
  const payers = bill.guests.filter((g) => !g.isHost);
  const paidCount = payers.filter((g) => bill.paid[g.id]).length;
  const allPaid = payers.length > 0 && paidCount === payers.length;
  return (
    <Section title={t('At the table')} labelId="table-title"
      trailing={payers.length > 0 ? (allPaid
        ? <span className="all-claimed"><CheckIcon size={13} strokeWidth={3} />{t('Everyone’s paid')}</span>
        : <span className="quiet">{t('%lld of %lld paid', paidCount, payers.length)}</span>) : null}>
      {bill.guests.map((g, i) => {
        const total = totals.totalFor(g.id);
        const paid = !!bill.paid[g.id];
        const then = bill.paidAmount[g.id];
        const extra = paid && then != null ? roundMoney(total - then, bill.currency) : 0;
        const n = bill.items.filter((it) => it.claimedBy.includes(g.id)).length;
        const isMe = me && g.id === me.id;
        let sub;
        if (g.id === HOST_ID) sub = t('Host · paid the bill');
        else if (paid && extra > 0.005) sub = <span className="since-label">{t('+%@ since paid', formatMoney(extra, bill.currency))}</span>;
        else if (paid) sub = <span className="paid-label"><CheckIcon size={13} strokeWidth={3} />{t('Paid')}</span>;
        else sub = n ? itemCount(n) : t('Nothing claimed yet');
        return (
          <Row key={g.id} index={i} inset="leading" className={isMe ? 'is-me' : ''}
            leading={<Avatar id={g.id} name={g.name} color={g.color} size={36} pop />}
            title={<>{g.name}{isMe && <span className="you-tag">{t('You')}</span>}</>}
            subtitle={sub}
            trailing={<Money value={total} currency={bill.currency} className="row-money" />} />
        );
      })}
    </Section>
  );
}

// ── Pay sheet ────────────────────────────────────────────
/** What the guest pays now. The host's settle currency (payment.settle): every button, link
 *  and Amount row carries the converted share; a top-up is the converted new share less the
 *  converted paid one. No settle: the bill's own currency, as before. */
function payNow(bill, myTotal, topUp, paidAmt) {
  const amount = topUp || myTotal;
  const share = settledShare(bill.payment, bill.currency, myTotal);
  if (!share.settle) return { amount, currency: bill.currency, settle: null };
  if (!topUp) return share;
  const paidThen = settledShare(bill.payment, bill.currency, paidAmt ?? 0);
  return { ...share, amount: Math.max(0, share.amount - paidThen.amount) };
}

function PaySheetBody({ bill, totals, me, myItems, myTotal, mode, paidAmt, topUp, hostName, venue, onCopied, onOpenQr }) {
  const settled = mode === 'settled';
  const amount = mode === 'topup' && topUp ? topUp : myTotal;
  const pay = payNow(bill, myTotal, mode === 'topup' ? topUp : 0, paidAmt);
  const charges = totals.chargesFor(me.id).filter((c) => Math.abs(c.share) > 0.004);
  return (
    <div className="pay-sheet">
      <div className={`pay-hero ${settled ? 'is-settled' : ''}`}>
        {settled && <HeroArt name="paid" size={120} eager />}
        <Money value={settled ? amount : pay.amount} currency={settled ? bill.currency : pay.currency} className="pay-amount" />
        <p className="pay-hero-sub">
          {settled ? (hostName ? t('You told %@ you’ve paid. Nice one.', hostName) : t('You told the host you’ve paid. Nice one.'))
            : mode === 'topup' && topUp ? t('Your share went from %@ to %@ after a change.', formatMoney(paidAmt, bill.currency), formatMoney(myTotal, bill.currency))
              : pay.settle ? t('Your share %@ at %@', formatMoney(myTotal, bill.currency), venue) : t('Your share at %@', venue)}
        </p>
      </div>

      {!settled && (
        <PayMethods payment={bill.payment} amount={pay.amount} currency={pay.currency} reference={venue}
          payee={hostName} onCopied={onCopied} onOpenQr={onOpenQr} />
      )}
      {!settled && <SettleRateLine settle={pay.settle} billCurrency={bill.currency} host={hostName} />}

      <Section title={t('Your items')} className="breakdown">
        {myItems.map((it) => (
          <Row key={it.id} title={it.name}
            subtitle={isMultiUnit(it) && claimedUnits(it) <= it.qty + UNIT_EPS
              ? t('%@ of %lld · %@', formatUnits(unitsOf(it, me.id)), Math.round(it.qty), formatMoney(it.price, bill.currency))
              : it.claimedBy.length > 1 ? t('Split %lld ways · %@', it.claimedBy.length, formatMoney(it.price, bill.currency)) : null}
            trailing={<>
              {it.qty > 1.5 && <span className="chip">{Math.round(it.qty)}</span>}
              <Money value={totals.itemShareFor(it, me.id)} currency={bill.currency} roll={false} className="row-money" />
            </>} />
        ))}
        {charges.map((c) => (
          <Row key={c.id} title={c.name} className="charge-row"
            trailing={<Money value={c.share} currency={bill.currency} roll={false} className="row-money quiet" />} />
        ))}
        <Row title={t('Your total')} className="total-row"
          trailing={<Money value={myTotal} currency={bill.currency} roll={false} className="row-money strong" />} />
      </Section>

      {!settled && hasAnyPayMethod(bill.payment) && (
        <p className="pay-note">{hostName ? t('Once you’ve paid, tap “I’ve paid”. It ticks you off on %@’s phone.', hostName) : t('Once you’ve paid, tap “I’ve paid”. It ticks you off on the host’s phone.')}</p>
      )}
    </div>
  );
}

// ── Edit / add item sheet ────────────────────────────────
function EditSheet({ open, item, currency, onClose, onSave, onDelete }) {
  // Keep the last item while the sheet animates out.
  const [last, setLast] = useState(item);
  if (item && item !== last) setLast(item);
  const it = item || last;
  return (
    <Sheet open={open} onClose={onClose} title={it === 'new' ? t('Add an item') : t('Edit item')}
      subtitle={it === 'new' ? t('Something missing from the bill?') : t('Fix a name, price or quantity')}>
      {it && <EditForm key={it === 'new' ? 'new' : it.id} item={it} currency={currency} onSave={onSave} onDelete={onDelete} />}
    </Sheet>
  );
}

function EditForm({ item, currency, onSave, onDelete }) {
  const isNew = item === 'new';
  const [name, setName] = useState(isNew ? '' : item.name);
  // The page's decimal mark for this currency ("12,50" in German); the parser reads either.
  const mark = moneyDecimal(currency);
  const [price, setPrice] = useState(isNew ? '' : plainAmount(toMinor(item.price, currency), currency, mark));
  const [qty, setQty] = useState(isNew ? 1 : Math.max(1, Math.round(item.qty)));
  // Thousands separators and comma decimals ("1,234.50", "12,50", "¥1,200") — B12.
  // A comma language reads a lone comma as the decimal ("1,25"), as the app's fields do.
  const parsed = (mark === ',' && /^[^.]*,[^,.]*$/.test(price) ? parseAmount(price.replace(',', '.'), currency) : parseAmount(price, currency)) ?? NaN;
  const valid = name.trim().length > 0 && parsed > 0 && parsed < maxItemPrice(currency);
  const sym = currencyAffix(currency);

  return (
    <form className="edit-form" onSubmit={(e) => { e.preventDefault(); if (valid) onSave(item, { name: name.trim().slice(0, 60), price: roundMoney(parsed, currency), qty }); }}>
      <div className="group form-group">
        <label className="form-row">
          <span className="form-label">{t('Item')}</span>
          <input className="form-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Garlic bread')}
            maxLength={60} autoCapitalize="sentences" enterKeyHint="next" />
        </label>
        <label className="form-row">
          <span className="form-label">{t('Price')}</span>
          <span className="form-price">
            {!sym.after && <span className="form-sym" aria-hidden="true">{sym.symbol}</span>}
            <input className="form-input money-input" value={price} onChange={(e) => setPrice(e.target.value)}
              style={{ width: `${Math.max(4, String(price).length + 0.5)}ch` }}
              inputMode="decimal" placeholder={plainAmount(0, currency, mark)} enterKeyHint="done"
              aria-label={t('Price for the whole line')} />
            {sym.after && <span className="form-sym after" aria-hidden="true">{sym.symbol}</span>}
          </span>
        </label>
        <div className="form-row">
          <span className="form-label" id="qty-label">{t('Quantity')}</span>
          <span className="stepper" role="group" aria-labelledby="qty-label">
            <button type="button" onClick={() => { haptic(5); setQty(Math.max(1, qty - 1)); }} disabled={qty <= 1} aria-label={t('One fewer')}><MinusIcon size={16} strokeWidth={2.6} /></button>
            <span className="stepper-val" aria-live="polite">{qty}</span>
            <button type="button" onClick={() => { haptic(5); setQty(Math.min(50, qty + 1)); }} aria-label={t('One more')}><PlusIcon size={16} strokeWidth={2.6} /></button>
          </span>
        </div>
      </div>
      <p className="section-foot">{qty > 1 ? t('Enter the price for all %lld together.', qty) : t('Enter the price as printed on the receipt.')}</p>
      <Button tone="accent" type="submit" disabled={!valid}>{isNew ? t('Add') : t('Save')}</Button>
      {!isNew && (
        <button type="button" className="text-btn danger center" onClick={() => onDelete(item)}>{t('Remove from the bill')}</button>
      )}
    </form>
  );
}
