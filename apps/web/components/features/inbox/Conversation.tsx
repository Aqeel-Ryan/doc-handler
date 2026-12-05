'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fileSize, inboxAttachmentUrl, isInvitation, senderName, viewableKind, type InboxAddress, type InboxChange, type InboxConversation, type InboxMailbox, type InboxMessage, type InboxMessageSummary } from '@/lib/inbox';
import { Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';
import { formatWhen } from '@/lib/rfq';
import { MailFrame } from './MailFrame';

const people = (l: InboxAddress[]) => l.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');

/**
 * The conversation: every message of the thread, oldest first. The mail the person opened and the newest one are open, older ones are folded (a click opens one). A body is drawn in a
 * sandboxed frame. NOTHING here changes the mailbox except the buttons the person presses; the frame telling us a body was drawn is what lets the parent mark the opened mail read, once.
 */
export function Conversation({ mailbox, item, onBack, onBodyShown, onChange, busy, note }: {
  mailbox: InboxMailbox; item: InboxMessageSummary; onBack: () => void;
  /** A body was drawn. `openedByPerson`: the person selected this message or opened it in the conversation. */
  onBodyShown: (m: InboxMessage, openedByPerson: boolean) => void;
  onChange: (op: InboxChange) => void; busy: boolean; note: string | null;
}) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [convo, setConvo] = useState<InboxConversation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());   // folded messages the person opened by clicking
  const [shown, setShown] = useState<Record<string, InboxMessage>>({});   // a message fetched again with its pictures
  const [picture, setPicture] = useState<string | null>(null);
  const seq = useRef(0);
  const down = tr('The service is not answering. Try again in a moment.');

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setErr(null); setConvo(null);
    const path = item.threadId ? `/inbox/${mailbox.id}/threads/${encodeURIComponent(item.threadId)}` : `/inbox/${mailbox.id}/messages/${encodeURIComponent(item.id)}`;
    const r = await apiFetch(path).catch(() => null);
    if (mine !== seq.current) return;
    if (!r || !r.ok) return setErr(r ? await errorText(r) : down);
    const body = (await r.json()) as InboxConversation | InboxMessage;
    if (mine !== seq.current) return;
    setConvo('messages' in body ? body : { id: body.id, messages: [body], truncated: false });
  }, [mailbox.id, item.id, item.threadId, down]);
  useEffect(() => { setOpened(new Set()); setShown({}); setPicture(null); void load(); }, [load]);

  async function showImages(id: string) {
    const r = await apiFetch(`/inbox/${mailbox.id}/messages/${encodeURIComponent(id)}?images=1`).catch(() => null);
    if (r?.ok) { const m = (await r.json()) as InboxMessage; setShown((s) => ({ ...s, [id]: m })); }
  }

  const readOnlyWhy = tr('This mailbox is connected read-only.');
  const off = !mailbox.canManage || busy;
  const last = convo ? convo.messages[convo.messages.length - 1]?.id : null;

  return (
    <section className="convo" aria-label={tr('Conversation')} data-testid="conversation" tabIndex={-1} id="convo-pane">
      <div className="convo-bar">
        <button type="button" className="button small only-narrow" onClick={onBack} data-testid="back-to-list"><Icon name="arrowLeft" /><T>Back to the list</T></button>
        <div className="convo-actions" role="group" aria-label={tr('Actions for this mail')}>
          <button type="button" className="button small" disabled={off} aria-describedby={!mailbox.canManage ? 'ro-why' : undefined} onClick={() => onChange(item.read ? 'unread' : 'read')} data-testid="act-read">
            <Icon name="mail" />{item.read ? <T>Mark unread</T> : <T>Mark as read</T>}
          </button>
          <button type="button" className="button small" disabled={off} aria-describedby={!mailbox.canManage ? 'ro-why' : undefined} aria-pressed={item.flagged} onClick={() => onChange(item.flagged ? 'unflag' : 'flag')} data-testid="act-flag">
            <Icon name="flag" />{item.flagged ? <T>Unflag</T> : <T>Flag</T>}
          </button>
          <button type="button" className="button small" disabled={off} aria-describedby={!mailbox.canManage ? 'ro-why' : undefined} onClick={() => onChange('archive')} data-testid="act-archive">
            <Icon name="archive" /><T>Archive</T>
          </button>
          {/* Reply, Reply all and Forward come here in the step after this one: nothing is sent from this screen yet. */}
        </div>
        {!mailbox.canManage && <p id="ro-why" className="small muted ro-why" data-testid="ro-why">{readOnlyWhy}</p>}
        {note && <p className="small danger-text" role="alert" data-testid="act-error">{note}</p>}
      </div>

      <h2 className="convo-subject" dir="auto" data-testid="convo-subject">{item.subject || tr('(no subject)')}</h2>
      {err && <div className="note-box error" role="alert" data-testid="convo-error"><Icon name="alert" /><span>{err}</span><button type="button" className="button small" onClick={() => void load()}><T>Try again</T></button></div>}
      {!err && !convo && <p className="muted" role="status" aria-busy="true"><T>Opening the mail…</T></p>}
      {convo?.truncated && <p className="small muted"><T>Only the newest messages of this conversation are shown.</T></p>}
      <ol className="msgs" aria-label={tr('Messages in this conversation')}>
        {convo?.messages.map((orig) => {
          const m = shown[orig.id] ?? orig;
          const own = orig.id === item.id;
          const open = own || orig.id === last || opened.has(orig.id);
          const byPerson = own || opened.has(orig.id);
          return (
            <li key={orig.id} className="msg" data-open={open ? '' : undefined} data-testid="msg" data-own={own ? '' : undefined}>
              {open ? (
                <>
                  <header className="msg-head">
                    <b dir="auto" title={m.from?.address ?? ''}>{senderName(m.from)}</b>
                    <time dateTime={m.receivedAt ?? undefined} className="small muted">{formatWhen(m.receivedAt, lang, zone)}</time>
                    <p className="small muted msg-to" dir="auto"><T>To:</T> <bdi>{people(m.to)}</bdi>{m.cc.length > 0 && <> · <T>Cc:</T> <bdi>{people(m.cc)}</bdi></>}</p>
                  </header>
                  {isInvitation(m) && <p className="note-box" data-testid="invitation"><Icon name="calendarCheck" /><span><T>This is a meeting invitation. Open it in Outlook to answer it: MARSA shows the mail only, not calendars.</T></span></p>}
                  {m.remoteImagesBlocked > 0 && !m.imagesShown && (
                    <p className="note-box" data-testid="images-blocked"><Icon name="eye" /><span><T vars={{ n: m.remoteImagesBlocked }}>{'{n} pictures from the internet were not loaded, so the sender cannot tell you opened this mail.'}</T></span>
                      <button type="button" className="button small" onClick={() => void showImages(m.id)} data-testid="show-images"><T>Show images</T></button></p>
                  )}
                  <MailFrame key={m.id} html={m.html} text={m.text} imagesShown={m.imagesShown} title={tr('Message from {name}', { name: senderName(m.from) })} onShown={() => onBodyShown(m, byPerson)} />
                  {m.attachments.filter((a) => !a.inline).length > 0 && (
                    <ul className="attachments" aria-label={tr('Attachments')} data-testid="attachments">
                      {m.attachments.filter((a) => !a.inline).map((a) => {
                        const url = `/api/proxy${inboxAttachmentUrl(mailbox.id, m.id, a.id)}`;
                        const kind = viewableKind(a);
                        return (
                          <li key={a.id} data-testid="attachment">
                            <Icon name="paperclip" />
                            <span className="att-name" dir="auto">{a.name}</span>
                            <span className="small muted"><bdi>{fileSize(a.size, lang)}</bdi></span>
                            {kind === 'image' && <button type="button" className="button small" aria-expanded={picture === `${m.id}/${a.id}`} onClick={() => setPicture(picture === `${m.id}/${a.id}` ? null : `${m.id}/${a.id}`)}><T>View</T></button>}
                            {kind === 'pdf' && <a className="button small" href={`${url}?view=1`} target="_blank" rel="noopener noreferrer" data-testid="att-view"><T>View</T></a>}
                            <a className="button small" href={url} download={a.name} data-testid="att-download"><T>Download</T></a>
                            {picture === `${m.id}/${a.id}` && kind === 'image' && <img className="att-picture" src={`${url}?view=1`} alt={a.name} />}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              ) : (
                <button type="button" className="msg-fold" aria-expanded="false" onClick={() => setOpened((s) => new Set(s).add(orig.id))} data-testid="msg-fold">
                  <b dir="auto">{senderName(m.from)}</b>
                  <span className="small muted msg-snip" dir="auto">{m.text.replace(/\s+/g, ' ').slice(0, 110)}</span>
                  <time dateTime={m.receivedAt ?? undefined} className="small muted">{formatWhen(m.receivedAt, lang, zone)}</time>
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
