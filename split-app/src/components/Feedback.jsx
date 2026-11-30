// Notes to Kyle, the same as the app's "Made by Kyle": his face, a line about who he is,
// a box and an optional way to reply. Written to the Firestore `feedback` collection
// (create-only, see SplitSwift/firebase/firestore.rules).
import { useState } from 'react';
import { feedbackDoc, MAX_CONTACT, MAX_MESSAGE } from '../lib/feedback.js';
import { Sheet } from './Sheet.jsx';
import { Button } from './Glass.jsx';
import { CodeIcon } from './Icons.jsx';
import { t } from '../i18n/t.js';

/** Kyle's round photo. */
function MakerAvatar({ size = 56 }) {
  return <img className="maker-avatar" src="maker-avatar.jpg" alt="" width={size} height={size} style={{ width: size, height: size }} />;
}

/** "</> Made by Kyle" at the foot of the page; opens the note. */
export function MakerNote({ screen }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="maker-line" onClick={() => setOpen(true)}>
        <CodeIcon size={13} strokeWidth={2.6} />
        <span>{t('Made by Kyle')}</span>
      </button>
      <FeedbackSheet open={open} onClose={() => setOpen(false)} screen={screen} />
    </>
  );
}

function FeedbackSheet({ open, onClose, screen }) {
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [state, setState] = useState('idle'); // idle | sending | sent | failed

  const close = () => {
    onClose();
    if (state === 'sent') { setMessage(''); setContact(''); setState('idle'); }
  };

  const send = async (e) => {
    e.preventDefault();
    if (!message.trim() || state === 'sending') return;
    setState('sending');
    try {
      // Firebase loads on demand, as in lib/store.js, so the page's first paint stays light.
      const [{ db }, { addDoc, collection, serverTimestamp }] =
        await Promise.all([import('../firebase.js'), import('firebase/firestore')]);
      await addDoc(collection(db, 'feedback'), feedbackDoc({ message, contact, screen }, serverTimestamp()));
      setState('sent');
    } catch {
      setState('failed');
    }
  };

  const sent = state === 'sent';
  return (
    <Sheet open={open} onClose={close} className="feedback-sheet"
      footer={sent
        ? <Button tone="accent" onClick={close}>{t('Done')}</Button>
        : <Button tone="accent" type="submit" form="feedback-form" disabled={!message.trim() || state === 'sending'}>
            {state === 'sending' ? t('Sending…') : t('Send to Kyle')}
          </Button>}>
      {sent ? (
        <div className="feedback-thanks" role="status">
          <MakerAvatar size={80} />
          <h2>{t('got it, thanks!')}</h2>
          <p>{contact.trim() ? t('i’ll get back to you soon!') : t('i really appreciate you taking the time to share your thoughts.')}</p>
        </div>
      ) : (
        <form id="feedback-form" className="feedback-form" onSubmit={send}>
          <img className="maker-hero" src="maker-hero.jpg" alt={t('Kyle at Marina Bay, Singapore')} width="944" height="1300" />
          <div className="maker-intro">
            <div>
              <h2>{t('hey there!')}</h2>
              <p>{t('i’m kyle, a student at bath - onlybills is a little project of mine. any feedback really helps!')}</p>
            </div>
          </div>
          <label className="sr-only" htmlFor="feedback-message">{t('Your message')}</label>
          <textarea id="feedback-message" className="field feedback-message" rows={5} maxLength={MAX_MESSAGE}
            placeholder={t('your message...')} value={message} onChange={(e) => setMessage(e.target.value)} />
          <label className="sr-only" htmlFor="feedback-contact">{t('email or number (optional)')}</label>
          <input id="feedback-contact" className="field" type="text" inputMode="email" autoComplete="email" maxLength={MAX_CONTACT}
            placeholder={t('email or number (optional)')} value={contact} onChange={(e) => setContact(e.target.value)} />
          <p className="feedback-hint">{t('it’s private, only i see it')}</p>
          {state === 'failed' && <p className="feedback-error" role="alert">{t('Couldn’t send that. Check your connection and try again.')}</p>}
        </form>
      )}
    </Sheet>
  );
}
