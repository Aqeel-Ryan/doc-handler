'use client';
import { useEffect, useRef, useState } from 'react';
import type { CockpitData, DecisionCard } from './types';
import { useCockpit } from './useCockpit';

interface Line { key: string; out: boolean; text: string; link?: string; at: Date }

const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/**
 * A phone-style chat for one person, reading the same decision cards as the cockpit (development only).
 * A tap is recorded as via "whatsapp_sim". Send never sends from here: it replies with a link to the
 * signed-in confirm page (D-35). Typed questions and voice notes come in Slices 3 and 4.
 */
export function WhatsAppSim({ initial, name }: { initial: CockpitData; name: string }) {
  const { data, err, choose } = useCockpit(initial);
  const [log, setLog] = useState<Line[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const cards = data?.cards ?? [];

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [log.length, cards.length]);

  async function tap(card: DecisionCard, optionId: string) {
    const option = card.options.find((o) => o.id === optionId)!;
    setLog((l) => [...l, { key: `${card.id}:${optionId}:${l.length}`, out: true, text: option.label, at: new Date() }]);
    const r = await choose(card.id, optionId, 'whatsapp_sim');
    if (!r) return;
    const reply: Line = r.next === 'confirm'
      ? { key: `${card.id}:confirm`, out: false, text: 'Open the message to check it and send it from your mailbox:', link: `/cockpit/confirm/${card.id}`, at: new Date() }
      : r.next === 'open' && r.option.href
        ? { key: `${card.id}:open`, out: false, text: 'Open it here:', link: r.option.href, at: new Date() }
        : { key: `${card.id}:ok`, out: false, text: `Noted: ${option.label}.`, at: new Date() };
    setLog((l) => [...l, reply]);
  }

  return (
    <div className="sim">
      <div className="sim-phone" role="region" aria-label="WhatsApp simulator">
        <header className="sim-head"><b>MARSA</b><small>to {name} · simulator</small></header>
        <div className="sim-chat">
          {!cards.length && !log.length && <div className="sim-msg">Nothing needs you right now.</div>}
          {cards.map((card) => (
            <div key={card.id} className="sim-msg">
              {card.question}
              <time>{clock(new Date(card.created_at))}</time>
              <div className="sim-btns">
                {card.options.map((o) => (
                  <button key={o.id} type="button" className="sim-btn" onClick={() => void tap(card, o.id)}>{o.label}</button>
                ))}
              </div>
            </div>
          ))}
          {log.map((l) => (
            <div key={l.key} className={`sim-msg${l.out ? ' out' : ''}`}>
              {l.text}{l.link && <> <a href={l.link} target="_blank" rel="noreferrer">{l.link.startsWith('/cockpit/confirm') ? 'Check and send' : 'Open'}</a></>}
              <time>{clock(l.at)}</time>
            </div>
          ))}
          {err && <div className="sim-msg">{err}</div>}
          <div ref={end} />
        </div>
        <form className="sim-input" onSubmit={(e) => e.preventDefault()}>
          <input aria-label="Message" placeholder="Questions by text arrive in Slice 3" disabled />
        </form>
      </div>
    </div>
  );
}
