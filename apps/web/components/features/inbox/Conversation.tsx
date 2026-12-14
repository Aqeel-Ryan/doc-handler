'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch, errorText } from '@/lib/client';
import { CANNOT_MAKE_WORDS, fileSize, inboxAttachmentUrl, isInvitation, ROLE_WORDS, senderName, viewableKind, type InboxAddress, type InboxBunch, type InboxChange, type InboxConversation, type InboxMailbox, type InboxMessage, type InboxMessageSummary, type InboxRfqRole, type MadeRfq } from '@/lib/inbox';
import { Icon } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { T, TD, useLang, useTr, useZone } from '@/components/T';
import { formatWhen } from '@/lib/rfq';
import { attachmentsZipUrl, inOrder, keepConvoOrder, loadConvoOrder, offerDownloadAll, openReadWindow, type ConvoOrder } from '@/lib/mail-window';
import { MailFrame } from './MailFrame';
import { paneHref } from '@/lib/pane';

const people = (l: InboxAddress[]) => l.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');

/** One thing in the conversation: a mail we can show, a mail of this RFQ in a mailbox this person may not read (no content at all), or a mail that is no longer in its mailbox. */
type Entry =
  | { kind: 'mail'; key: string; mailboxId: string; role: InboxRfqRole | null; message: InboxMessage }
  | { kind: 'other_mailbox'; key: string; role: InboxRfqRole; receivedAt: string | null; owner: string | null }
  | { kind: 'gone'; key: string; role: InboxRfqRole; receivedAt: string | null };

/**
 * The conversation: every message of the thread, oldest first, or (a bunch) every mail of ONE RFQ across its threads and mailboxes, merged, oldest first. The mail the person opened and the
 * newest one are open, older ones are folded (a click opens one). A body is drawn in a sandboxed frame. NOTHING here changes the mailbox except the buttons the person presses; the frame
 * telling us a body was drawn is what lets the parent mark the opened mail read, once. A mail of the RFQ in a mailbox this person may not read is only said to exist (no sender, subject or text).
 * The person may show the newest on top instead (decision 59; a layout choice kept in this browser by lib/mail-window.ts, never mail data); which mails are open or folded stays the same.
 */
export function Conversation({ inJunk = false, onTrustedMove, mailbox, item, bunch, preview = false, onBack, onBodyShown, onChange, busy, note, own, onCompose, onAllow, composeNote, composeBusy }: {
  mailbox: InboxMailbox;
  /** The mail is in the Junk folder: "Trust this sender" is offered (personal mailbox only). */
  inJunk?: boolean;
  /** "Trust this sender" moved the mail to the Inbox: the list and the folder counts are read again. */
  onTrustedMove?: () => void;
  /** The person's OWN personal mailbox (replies are written and sent from it, whichever mailbox the mail is in), and what writing needs: the explanation and the consent action when it is still read-only. */
  own: InboxMailbox | null; onCompose: (kind: 'reply' | 'replyAll' | 'forward', messageId: string, mailboxId: string) => void; onAllow: () => void; composeNote: { text: string; code: string | null } | null; composeBusy: boolean;
  /** The list row's mail (what the buttons act on). For a bunch opened from "To do" there is none: nothing to mark or archive. */
  item: InboxMessageSummary | null;
  /** Set for a bunch: the merged conversation of this RFQ (GET /inbox/bunch/:rfqId). */
  bunch?: { rfqId: string; reference: string };
  preview?: boolean;
  onBack: () => void;
  /** A body was drawn. `openedByPerson`: the person selected this message or opened it in the conversation. `mailboxId`: the mailbox it is in. */
  onBodyShown: (m: InboxMessage, openedByPerson: boolean, mailboxId: string) => void;
  onChange: (op: InboxChange) => void; busy: boolean; note: string | null;
}) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());   // folded messages the person opened by clicking
  const [shown, setShown] = useState<Record<string, InboxMessage>>({});   // a message fetched again with its pictures
  const [order, setOrder] = useState<ConvoOrder>('oldest_first');
  const seq = useRef(0);
  const router = useRouter();
  const [making, setMaking] = useState(false);
  const [makeErr, setMakeErr] = useState<string | null>(null);
  const down = tr('The service is not answering. Try again in a moment.');

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setErr(null); setEntries(null);
    const path = bunch ? `/inbox/bunch/${bunch.rfqId}?look=0`
      : !preview && item!.threadId ? `/inbox/${mailbox.id}/threads/${encodeURIComponent(item!.threadId)}` : `/inbox/${mailbox.id}/messages/${encodeURIComponent(item!.id)}`;
    const r = await apiFetch(path).catch(() => null);
    if (mine !== seq.current) return;
    if (!r || !r.ok) return setErr(r ? await errorText(r) : down);
    const body = (await r.json()) as InboxBunch | InboxConversation | InboxMessage;
    if (mine !== seq.current) return;
    if ('items' in body) {
      setTruncated(false);
      setEntries(body.items.map((x): Entry => x.kind === 'mail' ? { kind: 'mail', key: x.message.id, mailboxId: x.mailboxId, role: x.role, message: x.message }
        : x.kind === 'other_mailbox' ? { kind: 'other_mailbox', key: x.ref, role: x.role, receivedAt: x.receivedAt, owner: x.mailboxOwner }
        : { kind: 'gone', key: x.ref, role: x.role, receivedAt: x.receivedAt }));
    } else {
      const msgs = 'messages' in body ? body.messages : [body];
      setTruncated('messages' in body && body.truncated);
      setEntries(msgs.map((m): Entry => ({ kind: 'mail', key: m.id, mailboxId: mailbox.id, role: null, message: m })));
    }
  }, [mailbox.id, item?.id, item?.threadId, bunch?.rfqId, preview, down]);
  useEffect(() => { setOpened(new Set()); setShown({}); void load(); }, [load]);
  // the order chosen before (read after the first paint: the server render does not know it)
  useEffect(() => { setOrder(loadConvoOrder()); }, []);
  const flipOrder = () => { const o: ConvoOrder = order === 'oldest_first' ? 'newest_first' : 'oldest_first'; setOrder(o); keepConvoOrder(o); };

  async function showImages(mailboxId: string, id: string) {
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(id)}?images=1`).catch(() => null);
    if (r?.ok) { const m = (await r.json()) as InboxMessage; setShown((s) => ({ ...s, [id]: m })); }
  }

  /** "Make an RFQ from this mail": one click on any mail that is not already an RFQ's (a Possible RFQ too, owner 13 Dec), so a sorter miss costs a click. The same route as the Possible RFQ's button. */
  async function makeRfq() {
    if (!item) return;
    setMaking(true); setMakeErr(null);
    const r = await apiFetch(`/inbox/${mailbox.id}/messages/${encodeURIComponent(item.id)}/make-rfq`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
    if (!r || !r.ok) { setMaking(false); return setMakeErr(r ? await errorText(r) : down); }
    const made = (await r.json()) as MadeRfq;
    router.push(paneHref(made.id, 'check_request'));   // its pane, on the same screen (decision 60)
  }
  const [trust, setTrust] = useState<'idle' | 'busy' | string>('idle');
  /** "Trust this sender" (decision 79): the sender goes on MARSA's own list, the mail moves to the Inbox and is read; the sender's mail is read from Junk from now on. */
  async function trustSender() {
    if (!item) return;
    setTrust('busy');
    const r = await apiFetch(`/inbox/${mailbox.id}/messages/${encodeURIComponent(item.id)}/trust-sender`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
    if (!r || !r.ok) { setTrust('idle'); return setMakeErr(r ? await errorText(r) : down); }
    const a = (await r.json()) as { trusted: string; moved?: boolean; outcome?: string; id?: string };
    if (a.moved) onTrustedMove?.();
    if (a.outcome === 'rfq' && a.id) return router.push(paneHref(a.id, 'check_request'));
    setTrust(a.trusted);
  }
  const offerMake = !!item && !bunch && !item.rfq && item.canMakeRfq !== undefined;

  const readOnlyWhy = tr('This mailbox is connected read-only.');
  const off = !mailbox.canManage || busy;
  /** Writing needs the person's own mailbox to be allowed to manage mail: until it is, the buttons explain and offer the consent instead of failing. */
  const needConsent = !!own && !own.canManage;
  const mails = (entries ?? []).filter((e): e is Extract<Entry, { kind: 'mail' }> => e.kind === 'mail');
  const latest = mails.at(-1);
  const replyTarget = item ? { id: item.id, mailboxId: mailbox.id } : latest ? { id: latest.message.id, mailboxId: latest.mailboxId } : null;
  const last = mails.length ? mails[mails.length - 1]!.key : null;
  const subject = (bunch ? mails[mails.length - 1]?.message.subject : item?.subject) ?? '';

  return (
    <section className="convo" aria-label={tr('Conversation')} data-testid="conversation" data-preview={preview ? '' : undefined} data-bunch={bunch ? '' : undefined} tabIndex={-1} id="convo-pane">
      <div className="convo-bar">
        <button type="button" className="button small only-narrow" onClick={onBack} data-testid="back-to-list"><Icon name="arrowLeft" /><T>Back to the list</T></button>
        {inJunk && !!item && mailbox.kind === 'personal' && (
          <div className="note-box junk-trust" data-testid="junk-trust">
            <Icon name="alert" />
            {trust !== 'idle' && trust !== 'busy'
              ? <span role="status" data-testid="trusted-done"><T vars={{ address: trust }}>{'Trusted: {address}'}</T></span>
              : <>
                <span>{mailbox.canManage
                  ? <T>This mail is in Junk. If you trust the sender, it moves to your Inbox and their mail is read from now on.</T>
                  : <T>This mail is in Junk. If you trust the sender, their mail is read from now on. It stays in Junk until you allow MARSA to manage this mailbox.</T>}</span>
                <button type="button" className="button primary" disabled={trust === 'busy'} onClick={() => void trustSender()} data-testid="trust-sender"><Icon name="check" /><T>Trust this sender</T></button>
              </>}
          </div>
        )}
        {(item || replyTarget) && (
          <div className="convo-actions" role="group" aria-label={tr('Actions for this mail')}>
            {item && <>
            <button type="button" className="button small" disabled={off} aria-describedby={!mailbox.canManage ? 'ro-why' : undefined} onClick={() => onChange(item.read ? 'unread' : 'read')} data-testid="act-read">
              <Icon name="mail" />{item.read ? <T>Mark unread</T> : <T>Mark as read</T>}
            </button>
            <button type="button" className="button small" disabled={off} aria-describedby={!mailbox.canManage ? 'ro-why' : undefined} aria-pressed={item.flagged} onClick={() => onChange(item.flagged ? 'unflag' : 'flag')} data-testid="act-flag">
              <Icon name="flag" />{item.flagged ? <T>Unflag</T> : <T>Flag</T>}
            </button>
            <button type="button" className="button small" disabled={off} aria-describedby={!mailbox.canManage ? 'ro-why' : undefined} onClick={() => onChange('archive')} data-testid="act-archive">
              <Icon name="archive" /><T>Archive</T>
            </button>
            </>}
            {offerMake && item!.canMakeRfq && (
              <button type="button" className="button small" disabled={making || busy} onClick={() => void makeRfq()} data-testid="act-make-rfq">
                <Icon name="plus" /><T>Make an RFQ from this mail</T>
              </button>
            )}
            {replyTarget && ([['reply', uiText('Reply'), 'arrowLeft'], ['replyAll', uiText('Reply all'), 'arrowLeft'], ['forward', uiText('Forward'), 'arrow']] as const).map(([k, label, icon]) => (
              <button key={k} type="button" className="button small" disabled={composeBusy} aria-describedby={needConsent ? 'compose-why' : undefined}
                onClick={() => (needConsent ? onAllow() : onCompose(k, replyTarget.id, replyTarget.mailboxId))} data-testid={`act-${k}`}><Icon name={icon} /><TD>{label}</TD></button>
            ))}
          </div>
        )}
        {offerMake && !item!.canMakeRfq && <p className="small muted" data-testid="cannot-make-toolbar" data-reason={item!.makeRfqWhy}><TD>{CANNOT_MAKE_WORDS[item!.makeRfqWhy ?? 'bad_id']}</TD></p>}
        {makeErr && <p className="small danger-text" role="alert" data-testid="make-rfq-error">{makeErr}</p>}
        {item && !mailbox.canManage && <p id="ro-why" className="small muted ro-why" data-testid="ro-why">{readOnlyWhy}</p>}
        {replyTarget && needConsent && (
          <p id="compose-why" className="small ro-why" data-testid="compose-why"><T>Allow MARSA to manage this mailbox to write mail from here.</T>{' '}
            <button type="button" className="link-btn" onClick={onAllow} data-testid="compose-allow"><T>Allow MARSA to manage this mailbox</T></button></p>
        )}
        {composeNote && (
          <p className="small danger-text" role="alert" data-testid="compose-error" data-code={composeNote.code ?? ''}>{composeNote.text}
            {(composeNote.code === 'need_own_mailbox' || composeNote.code === 'manage_needed') && <> <Link href="/mailboxes" data-testid="compose-mailboxes-link"><T>Open Mailboxes</T></Link></>}</p>
        )}
        {note && <p className="small danger-text" role="alert" data-testid="act-error">{note}</p>}
      </div>

      <h2 className="convo-subject" dir="auto" data-testid="convo-subject">
        {bunch && <span className="chip convo-ref" data-testid="bunch-ref"><bdi dir="ltr">{bunch.reference}</bdi></span>}
        {subject || (bunch ? '' : tr('(no subject)'))}
      </h2>
      {err && <div className="note-box error" role="alert" data-testid="convo-error"><Icon name="alert" /><span>{err}</span><button type="button" className="button small" onClick={() => void load()}><T>Try again</T></button></div>}
      {!err && !entries && <p className="muted" role="status" aria-busy="true"><T>Opening the mail…</T></p>}
      {truncated && <p className="small muted"><T>Only the newest messages of this conversation are shown.</T></p>}
      {entries && entries.length > 1 && (
        <div className="row-wrap">
          <button type="button" className="button small" aria-pressed={order === 'newest_first'} onClick={flipOrder} data-testid="convo-order" data-order={order}>
            <Icon name="sort" size={16} /><T>Newest on top</T>
          </button>
        </div>
      )}
      <ol className="msgs" aria-label={bunch ? (order === 'newest_first' ? tr('Mails of this RFQ, newest first') : tr('Mails of this RFQ, oldest first')) : order === 'newest_first' ? tr('Messages in this conversation, newest first') : tr('Messages in this conversation')} data-testid="msgs" data-order={order}>
        {entries && inOrder(entries, order).map((e) => {
          if (e.kind === 'other_mailbox') {
            return (
              <li key={e.key} className="msg msg-other" data-testid="msg-other">
                <p className="small" style={{ margin: 0 }}><Icon name="lock" size={14} /> {e.owner ? <T vars={{ name: e.owner }}>{"A mail in {name}'s mailbox is part of this RFQ."}</T> : <T>A mail in a colleague's mailbox is part of this RFQ.</T>} <span className="chip"><TD>{ROLE_WORDS[e.role]}</TD></span> <time dateTime={e.receivedAt ?? undefined} className="muted">{formatWhen(e.receivedAt, lang, zone)}</time></p>
              </li>
            );
          }
          if (e.kind === 'gone') {
            return (
              <li key={e.key} className="msg msg-gone" data-testid="msg-gone">
                <p className="small muted" style={{ margin: 0 }}><Icon name="info" size={14} /> <T>This mail is no longer in the mailbox.</T> <span className="chip"><TD>{ROLE_WORDS[e.role]}</TD></span> <time dateTime={e.receivedAt ?? undefined}>{formatWhen(e.receivedAt, lang, zone)}</time></p>
              </li>
            );
          }
          const orig = e.message;
          const m = shown[orig.id] ?? orig;
          const own = !!item && orig.id === item.id && e.mailboxId === mailbox.id;
          const open = own || e.key === last || opened.has(orig.id);
          const byPerson = !preview && (own || opened.has(orig.id));
          return (
            <li key={e.key} className="msg" data-open={open ? '' : undefined} data-testid="msg" data-own={own ? '' : undefined} data-role={e.role ?? undefined}>
              {open ? (
                <>
                  <header className="msg-head">
                    <span className="msg-who">
                      <b dir="auto" title={m.from?.address ?? ''}>{senderName(m.from)}</b>
                      {e.role && <span className="chip" data-testid="msg-role"><TD>{ROLE_WORDS[e.role]}</TD></span>}
                    </span>
                    <span className="msg-meta">
                      <time dateTime={m.receivedAt ?? undefined} className="small muted">{formatWhen(m.receivedAt, lang, zone)}</time>
                      <button type="button" className="button small" onClick={() => openReadWindow(e.mailboxId, m.id)} data-testid="msg-popout" title={tr('Open in a new window')}><Icon name="expand" size={16} /><T>Open in a new window</T></button>
                      {m.webLink && <a className="button small" href={m.webLink} target="_blank" rel="noopener noreferrer" data-testid="open-outlook"><Icon name="link" /><T>Open in Outlook</T></a>}
                    </span>
                    <p className="small muted msg-to" dir="auto"><T>To:</T> <bdi>{people(m.to)}</bdi>{m.cc.length > 0 && <> · <T>Cc:</T> <bdi>{people(m.cc)}</bdi></>}</p>
                  </header>
                  {isInvitation(m) && <p className="note-box" data-testid="invitation"><Icon name="calendarCheck" /><span><T>This is a meeting invitation. Open it in Outlook to answer it: MARSA shows the mail only, not calendars.</T></span></p>}
                  {m.remoteImagesBlocked > 0 && !m.imagesShown && (
                    <p className="note-box" data-testid="images-blocked"><Icon name="eye" /><span><T vars={{ n: m.remoteImagesBlocked }}>{'{n} pictures from the internet were not loaded, so the sender cannot tell you opened this mail.'}</T></span>
                      <button type="button" className="button small" onClick={() => void showImages(e.mailboxId, m.id)} data-testid="show-images"><T>Show images</T></button></p>
                  )}
                  <MailFrame key={m.id} html={m.html} text={m.text} imagesShown={m.imagesShown} title={tr('Message from {name}', { name: senderName(m.from) })} onShown={() => onBodyShown(m, byPerson, e.mailboxId)} />
                  <MailAttachments mailboxId={e.mailboxId} message={m} />
                </>
              ) : (
                <button type="button" className="msg-fold" aria-expanded="false" onClick={() => setOpened((s) => new Set(s).add(orig.id))} data-testid="msg-fold">
                  <b dir="auto">{senderName(m.from)}{e.role ? <> <span className="chip"><TD>{ROLE_WORDS[e.role]}</TD></span></> : null}</b>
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

/**
 * The files of one received mail: View (a picture or a PDF), Download, and "Download all" in one zip from two files up (decision 59). Every file comes through the API, which scans it first; nothing
 * is kept in the browser. Used by the conversation and by the mail's own window.
 */
export function MailAttachments({ mailboxId, message: m }: { mailboxId: string; message: InboxMessage }) {
  const tr = useTr();
  const lang = useLang();
  const [picture, setPicture] = useState<string | null>(null);
  const files = m.attachments.filter((a) => !a.inline);
  if (!files.length) return null;
  const url = (a: { id: string }) => `/api/proxy${inboxAttachmentUrl(mailboxId, m.id, a.id)}`;
  return (
    <div className="attachments-box" style={{ display: 'grid', gap: 8 }}>
      {offerDownloadAll(files) && (
        <div className="row-wrap">
          <a className="button small" href={`/api/proxy${attachmentsZipUrl(mailboxId, m.id)}`} download data-testid="att-download-all"><Icon name="paperclip" size={16} /><T vars={{ n: files.length }}>{'Download all ({n})'}</T></a>
        </div>
      )}
      <ul className="attachments" aria-label={tr('Attachments')} data-testid="attachments">
        {files.map((a) => {
          const kind = viewableKind(a);
          return (
            <li key={a.id} data-testid="attachment">
              <Icon name="paperclip" />
              <span className="att-name" dir="auto">{a.name}</span>
              <span className="small muted"><bdi>{fileSize(a.size, lang)}</bdi></span>
              {kind === 'image' && <button type="button" className="button small" aria-expanded={picture === a.id} onClick={() => setPicture(picture === a.id ? null : a.id)}><T>View</T></button>}
              {kind === 'pdf' && <a className="button small" href={`${url(a)}?view=1`} target="_blank" rel="noopener noreferrer" data-testid="att-view"><T>View</T></a>}
              <a className="button small" href={url(a)} download={a.name} data-testid="att-download"><T>Download</T></a>
              {picture === a.id && kind === 'image' && <img className="att-picture" src={`${url(a)}?view=1`} alt={a.name} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
