'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { isInvitation, senderName, shouldMarkRead, type InboxAddress, type InboxMailbox, type InboxMessage } from '@/lib/inbox';
import { openedNow, tellOpener } from '@/lib/mail-window';
import { formatWhen } from '@/lib/rfq';
import { Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';
import { MailAttachments } from './Conversation';
import { MailFrame } from './MailFrame';

const people = (l: InboxAddress[]) => l.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');

/**
 * One mail in its own window (/inbox/read?mb=&id=, decision 59: Shift+Enter or "Open in a new window"). Read-only: the mail, its files ("Download all" from two up), pictures from the internet
 * blocked until "Show images".
 *
 * THE READ-STATE RULE (decision 31), exactly as in the reading pane: opening this window is the person opening the mail, so when its body has been drawn the mail is marked read through the same
 * shouldMarkRead (unread, a mailbox MARSA may manage, once). A reload of this window or coming back to it is not an opening (a refresh never marks read), and nothing else here marks anything.
 * The inbox that opened the window is told, so its list can show the mail as read.
 */
export function ReadWindow({ mailboxId, messageId }: { mailboxId: string; messageId: string }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [mailbox, setMailbox] = useState<InboxMailbox | null>(null);
  const [m, setM] = useState<InboxMessage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const marked = useRef(false);
  const opened = useRef(true);
  const down = tr('The service is not answering. Try again in a moment.');

  useEffect(() => {
    opened.current = openedNow(typeof performance === 'undefined' ? null : (performance.getEntriesByType('navigation') as Array<{ type?: string }>));
    let live = true;
    void (async () => {
      const [b, r] = await Promise.all([apiFetch('/inbox/mailboxes').catch(() => null), apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}`).catch(() => null)]);
      if (!live) return;
      if (!r || !r.ok) { setErr(r ? await errorText(r) : down); return; }
      const boxes = b?.ok ? (((await b.json().catch(() => null)) as { items: InboxMailbox[] } | null)?.items ?? []) : [];
      const msg = (await r.json()) as InboxMessage;
      if (!live) return;
      setMailbox(boxes.find((x) => x.id === mailboxId) ?? null); setM(msg);
    })();
    return () => { live = false; };
  }, [mailboxId, messageId, down]);

  async function showImages() {
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}?images=1`).catch(() => null);
    if (r?.ok) setM((await r.json()) as InboxMessage);
  }

  /** The body was drawn: the one moment this window may mark the mail read. */
  function bodyShown(shown: InboxMessage) {
    if (!mailbox) return;
    if (!shouldMarkRead({ openedByPerson: opened.current, bodyShown: true, unread: !shown.read, alreadyMarked: marked.current, canManage: mailbox.canManage })) return;
    marked.current = true;
    void (async () => {
      const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(shown.id)}/read`, json('POST')).catch(() => null);
      if (r?.ok) { setM((cur) => (cur && cur.id === shown.id ? { ...cur, read: true } : cur)); tellOpener({ source: 'marsa-inbox', kind: 'read', mailboxId, messageId: shown.id }); }
    })();
  }

  if (err) return <div className="note-box error" role="alert" data-testid="popout-error"><Icon name="alert" /><span>{err}</span><Link className="button small" href="/inbox"><T>Open the inbox</T></Link></div>;
  if (!m) return <p className="muted" role="status" aria-busy="true"><T>Opening the mail…</T></p>;
  return (
    <article className="convo" data-testid="popout-read" data-read={m.read ? '' : undefined} aria-labelledby="popout-subject">
      <div className="convo-bar">
        <button type="button" className="button small" onClick={() => window.close()} data-testid="popout-close"><Icon name="x" size={16} /><T>Close this window</T></button>
        {mailbox && !mailbox.canManage && <p className="small muted ro-why"><T>This mailbox is connected read-only.</T></p>}
      </div>
      <h2 id="popout-subject" className="convo-subject" dir="auto" data-testid="convo-subject">{m.subject || tr('(no subject)')}</h2>
      <div className="msg" data-open="">
        <header className="msg-head">
          <span className="msg-who"><b dir="auto" title={m.from?.address ?? ''}>{senderName(m.from)}</b></span>
          <span className="msg-meta">
            <time dateTime={m.receivedAt ?? undefined} className="small muted">{formatWhen(m.receivedAt, lang, zone)}</time>
            {m.webLink && <a className="button small" href={m.webLink} target="_blank" rel="noopener noreferrer" data-testid="open-outlook"><Icon name="link" /><T>Open in Outlook</T></a>}
          </span>
          <p className="small muted msg-to" dir="auto"><T>To:</T> <bdi>{people(m.to)}</bdi>{m.cc.length > 0 && <> · <T>Cc:</T> <bdi>{people(m.cc)}</bdi></>}</p>
        </header>
        {isInvitation(m) && <p className="note-box" data-testid="invitation"><Icon name="calendarCheck" /><span><T>This is a meeting invitation. Open it in Outlook to answer it: MARSA shows the mail only, not calendars.</T></span></p>}
        {m.remoteImagesBlocked > 0 && !m.imagesShown && (
          <p className="note-box" data-testid="images-blocked"><Icon name="eye" /><span><T vars={{ n: m.remoteImagesBlocked }}>{'{n} pictures from the internet were not loaded, so the sender cannot tell you opened this mail.'}</T></span>
            <button type="button" className="button small" onClick={() => void showImages()} data-testid="show-images"><T>Show images</T></button></p>
        )}
        <MailFrame key={m.id} html={m.html} text={m.text} imagesShown={m.imagesShown} title={tr('Message from {name}', { name: senderName(m.from) })} onShown={() => bodyShown(m)} />
        <MailAttachments mailboxId={mailboxId} message={m} />
      </div>
    </article>
  );
}
