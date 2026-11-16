'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { ChatMessage, ChatOutbound, SimConversation } from './types';

/** How often the simulator looks for new messages (cards raised elsewhere, choices made on a decision page). */
const POLL_MS = 3000;

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Text with its links made clickable (replies carry links to the signed-in decision pages). */
function Linked({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/\S+)/g).map((part, i) => (/^https?:\/\//.test(part)
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>
    : <span key={i}>{part}</span>))}</>;
}

function outboundText(b: ChatOutbound): string {
  if (b.type === 'template') return `[template ${b.name}] ${b.params.join(', ')} decisions are waiting. Reply to see them.`;
  return b.text;
}

/**
 * A phone-style chat for one person (development only). It shows the same conversation a WhatsApp number would
 * get: the API logs every message, and a tap or a typed message goes through the same handler as the webhook.
 */
export function WhatsAppSim({ name }: { name: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const r = await apiFetch('/sim/whatsapp/messages').catch(() => null);
    if (!r) return setErr('No connection. Trying again.');
    if (!r.ok) return setErr(await errorText(r));
    setErr(null);
    setMessages(((await r.json()) as SimConversation).messages);
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  async function sendInbound(content: { type: 'button'; id: string; title: string } | { type: 'text'; text: string }) {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch('/sim/whatsapp/inbound', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(content) });
      if (!r.ok) return setErr(await errorText(r));
      setMessages(((await r.json()) as SimConversation).messages);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    await sendInbound({ type: 'text', text });
  }

  return (
    <div className="sim">
      <div className="sim-phone" role="region" aria-label="WhatsApp simulator">
        <header className="sim-head"><b>MARSA</b><small>to {name} · simulator</small></header>
        <div className="sim-chat">
          {!messages.length && <div className="sim-msg">Nothing needs you right now.</div>}
          {messages.map((m) => m.direction === 'out' ? (
            <div key={m.id} className="sim-msg" data-failed={m.status === 'failed' || undefined}>
              <Linked text={outboundText(m.body)} />
              <time>{clock(m.created_at)}{m.status === 'failed' ? ' · not delivered' : ''}</time>
              {m.body.type === 'card' && (
                <div className="sim-btns">
                  {m.body.buttons.map((b) => (
                    <button key={b.id} type="button" className="sim-btn" disabled={busy} onClick={() => void sendInbound({ type: 'button', id: b.id, title: b.title })}>{b.title}</button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div key={m.id} className="sim-msg out">
              {m.body.type === 'button' ? m.body.title : m.body.type === 'text' ? m.body.text : m.body.type === 'audio' ? 'Voice note' : '…'}
              <time>{clock(m.created_at)}</time>
            </div>
          ))}
          {err && <div className="sim-msg" role="alert">{err}</div>}
          <div ref={end} />
        </div>
        <form className="sim-input" onSubmit={(e) => void submit(e)}>
          <input aria-label="Message" placeholder="Message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} />
          <button type="submit" disabled={busy || !draft.trim()}>Send</button>
        </form>
      </div>
    </div>
  );
}
