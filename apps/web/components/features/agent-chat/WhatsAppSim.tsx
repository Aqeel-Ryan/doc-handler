'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import {
  canReply, CARD_IMAGE_ALT, fileProblem, forwardParts, imageSrc, inboundText, LIMITS, limitProblems, OVER_LIMIT, outboundText, over, quoteExcerpt,
} from './sim-view';
import type { ChatListRow, ChatMessage, ChatOutbound, SimConversation } from './types';

/** How often the simulator looks for new messages (cards raised elsewhere, choices made on a decision page). */
const POLL_MS = 3000;

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`);

/** Text with its links made clickable (replies carry links to the signed-in decision pages). */
function Linked({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/\S+)/g).map((part, i) => (/^https?:\/\//.test(part)
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>
    : <span key={i}>{part}</span>))}</>;
}

type Inbound = { type: 'button'; id: string; title: string } | { type: 'text'; text: string };

/**
 * A phone-style chat for one person (development only). It shows the same conversation a WhatsApp number would
 * get: the API logs every message, and a tap, a typed message or a forwarded file goes through the same handler as
 * the webhook. Like WhatsApp, a reply can quote one message, and a tap on a card button or a list row always says
 * which message it answers (WhatsApp's context.id; here replyTo).
 */
export function WhatsAppSim({ name }: { name: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [off, setOff] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  /** The message the next text or file quotes (swipe-to-reply). */
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  /** Which message each of my own messages quoted, by row id: the log doesn't keep it, so this page does. */
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [openList, setOpenList] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [caption, setCaption] = useState('');
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set());
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const known = useRef<Set<string>>(new Set());

  const show = useCallback((list: ChatMessage[]) => {
    known.current = new Set(list.map((m) => m.id));
    setMessages(list);
  }, []);

  const refresh = useCallback(async () => {
    const r = await apiFetch('/sim/whatsapp/messages').catch(() => null);
    if (!r) return setErr('No connection. Trying again.');
    if (!r.ok) return setErr(await errorText(r));
    setErr(null);
    const conv = (await r.json()) as SimConversation;
    setOff(conv.enabled === false);
    show(conv.messages);
  }, [show]);

  useEffect(() => {
    void refresh();
    if (off) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [refresh, off]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  /** After a send: show the new log, and remember what my newest message quoted. */
  function landed(list: ChatMessage[], quoted: string | null) {
    const mine = list.filter((m) => m.direction === 'in' && !known.current.has(m.id)).at(-1);
    if (mine && quoted) setQuotes((q) => ({ ...q, [mine.id]: quoted }));
    show(list);
  }

  async function sendInbound(content: Inbound, quoted: string | null) {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch('/sim/whatsapp/inbound', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...content, replyTo: quoted }),
      });
      if (!r.ok) return setErr(await errorText(r));
      landed(((await r.json()) as SimConversation).messages, quoted);
    } catch {
      setErr('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  /** A card button or a list row answers the message it sits on, whatever the composer is quoting. */
  function tap(m: ChatMessage, b: { id: string; title: string }) {
    setOpenList(null);
    void sendInbound({ type: 'button', id: b.id, title: b.title }, m.provider_message_id);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const quoted = replyTo?.provider_message_id ?? null;
    setDraft('');
    setReplyTo(null);
    await sendInbound({ type: 'text', text }, quoted);
  }

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = '';
    const problems = chosen.map(fileProblem).filter((p): p is string => !!p);
    setErr(problems.length ? problems.join(' ') : null);
    setFiles(chosen.filter((f) => !fileProblem(f)));
  }

  /** Each file is its own message, in order, as WhatsApp delivers a forwarded batch. */
  async function forward() {
    const quoted = replyTo?.provider_message_id ?? null;
    const parts = forwardParts(files, caption, quoted);
    setBusy(true);
    setErr(null);
    try {
      for (const p of parts) {
        const fd = new FormData();
        fd.append('file', p.file, p.file.name);
        if (p.caption) fd.append('caption', p.caption);
        if (p.replyTo) fd.append('replyTo', p.replyTo);
        const r = await apiFetch('/sim/whatsapp/file', { method: 'POST', body: fd });
        if (!r.ok) return setErr(`${p.file.name}: ${await errorText(r)}`);
        landed(((await r.json()) as SimConversation).messages, p.replyTo);
      }
      setFiles([]);
      setCaption('');
      setReplyTo(null);
    } catch {
      setErr('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const byProvider = (id: string) => messages.find((m) => m.provider_message_id === id);

  // Render helpers, called as functions (not components) so a poll never remounts a bubble or reloads its picture.
  function quote(id: string | undefined) {
    if (!id) return null;
    const q = byProvider(id);
    return <div className="sim-quote">{q ? quoteExcerpt(q) : 'An earlier message'}</div>;
  }

  function replyAction(m: ChatMessage) {
    if (!canReply(m)) return null;
    return <button type="button" className="sim-reply" aria-label="Reply to this message" disabled={busy} onClick={() => setReplyTo(m)}>Reply</button>;
  }

  function listRows(m: ChatMessage, rows: ChatListRow[]) {
    return (
      <div className="sim-rows" role="list">
        {rows.map((r, i) => {
          const tooLong = over(r.title, LIMITS.rowTitle) || over(r.description, LIMITS.rowDescription) || i >= LIMITS.listRows;
          return (
            <button key={r.id} type="button" role="listitem" className="sim-row" data-over={tooLong || undefined} disabled={busy} onClick={() => tap(m, r)}>
              <b>{r.title}</b>
              {r.description && <small>{r.description}</small>}
            </button>
          );
        })}
      </div>
    );
  }

  function outbound(m: ChatMessage, b: ChatOutbound) {
    const problems = limitProblems(b);
    return (
      <div key={m.id} className="sim-msg" data-failed={m.status === 'failed' || undefined} data-over={problems.length ? true : undefined}>
        {b.type === 'card' && b.image && (brokenImages.has(b.image.objectKey)
          ? <div className="sim-img-missing">Picture not available</div>
          // A plain img: a private, per-person picture through the API proxy, never optimised or cached by Next.
          : <img className="sim-img" src={imageSrc(b.image.objectKey)} alt={CARD_IMAGE_ALT} onError={() => setBrokenImages((s) => new Set(s).add(b.image!.objectKey))} />)}
        <Linked text={outboundText(b)} />
        <time>{clock(m.created_at)}{m.status === 'failed' ? ' · not delivered' : ''} {replyAction(m)}</time>
        {problems.length > 0 && <small className="sim-over" role="note">{OVER_LIMIT}: {problems.join('; ')}</small>}
        {b.type === 'card' && (
          <div className="sim-btns">
            {b.buttons.map((x) => (
              <button key={x.id} type="button" className="sim-btn" data-over={over(x.title, LIMITS.buttonTitle) || undefined} disabled={busy} onClick={() => tap(m, x)}>{x.title}</button>
            ))}
          </div>
        )}
        {b.type === 'list' && (
          <>
            <div className="sim-btns">
              <button type="button" className="sim-btn" aria-expanded={openList === m.id} data-over={over(b.button, LIMITS.listButton) || undefined}
                onClick={() => setOpenList(openList === m.id ? null : m.id)}>☰ {b.button}</button>
            </div>
            {openList === m.id && listRows(m, b.rows)}
          </>
        )}
        {b.type === 'link' && (
          <div className="sim-btns">
            {/^https?:\/\//.test(b.url)
              ? <a className="sim-btn" href={b.url} target="_blank" rel="noopener noreferrer" data-over={over(b.label, LIMITS.linkLabel) || undefined}>↗ {b.label}</a>
              : <span className="sim-btn" data-over>↗ {b.label} (not a web address)</span>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="sim">
      <div className="sim-phone" role="region" aria-label="WhatsApp simulator">
        <header className="sim-head"><b>MARSA</b><small>to {name} · simulator</small></header>
        <div className="sim-chat">
          {off && <div className="sim-msg">The agent prototype is switched off for this company.</div>}
          {!off && !messages.length && <div className="sim-msg">Nothing needs you right now.</div>}
          {messages.map((m) => m.direction === 'out' ? outbound(m, m.body) : (
            <div key={m.id} className="sim-msg out">
              {quote(quotes[m.id])}
              <Linked text={inboundText(m.body)} />
              <time>{clock(m.created_at)} {replyAction(m)}</time>
            </div>
          ))}
          {err && <div className="sim-msg" role="alert">{err}</div>}
          <div ref={end} />
        </div>
        {replyTo && (
          <div className="sim-replying">
            <div className="sim-quote">{quoteExcerpt(replyTo)}</div>
            <button type="button" aria-label="Cancel the reply" onClick={() => setReplyTo(null)}>✕</button>
          </div>
        )}
        {files.length > 0 && (
          <div className="sim-forward" role="group" aria-label="Files to forward">
            <ul>{files.map((f, i) => <li key={`${f.name}-${i}`}>📄 {f.name} <small>{kb(f.size)}</small></li>)}</ul>
            <input aria-label="Caption" placeholder="Caption (on the first file)" value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={1024} />
            <div>
              <button type="button" disabled={busy} onClick={() => void forward()}>Forward {files.length === 1 ? 'file' : `${files.length} files`}</button>
              <button type="button" disabled={busy} onClick={() => { setFiles([]); setCaption(''); }}>Cancel</button>
            </div>
          </div>
        )}
        <form className="sim-input" onSubmit={(e) => void submit(e)}>
          <input ref={picker} type="file" multiple hidden onChange={pick} aria-hidden="true" tabIndex={-1} />
          <button type="button" aria-label="Attach files" disabled={busy} onClick={() => picker.current?.click()}>📎</button>
          <input aria-label="Message" placeholder="Message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} />
          <button type="submit" disabled={busy || !draft.trim()}>Send</button>
        </form>
      </div>
    </div>
  );
}
