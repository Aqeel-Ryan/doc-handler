'use client';
import { useEffect, useRef, useState } from 'react';
import { optionPage, type CardOption, type DecisionsData, type DecisionCard } from './types';
import { useDecisions } from './useDecisions';

interface Line { key: string; out: boolean; text: string; at: Date }

const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/**
 * A phone-style chat for one person, showing the decision cards waiting for them (development only).
 * Check and send and Not an error open their signed-in pages directly, as URL buttons will on WhatsApp (D-35);
 * other taps are recorded as via "whatsapp_sim".
 */
export function WhatsAppSim({ initial, name }: { initial: DecisionsData; name: string }) {
  const { data, err, choose } = useDecisions(initial);
  const [log, setLog] = useState<Line[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const cards = data?.cards ?? [];

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [log.length, cards.length]);

  async function tap(card: DecisionCard, o: CardOption) {
    const page = optionPage(card.id, o);
    if (o.kind === 'send' || o.kind === 'dismiss') {
      window.open(page!, '_blank', 'noopener');
      return;
    }
    const r = await choose(card.id, o.id, 'whatsapp_sim');
    if (!r) return;
    if (r.next === 'open' && page) {
      window.open(page, '_blank', 'noopener');
      return;
    }
    setLog((l) => [...l,
      { key: `${card.id}:${o.id}:out`, out: true, text: o.label, at: new Date() },
      { key: `${card.id}:${o.id}:in`, out: false, at: new Date(), text: o.kind === 'confirm'
        ? `${card.shipment_reference}: ${o.id === 'absent' ? 'noted as not on the document' : 'reading confirmed'}.`
        : `${card.shipment_reference}: waiting on them. This comes back in 48 hours if it is still open.` },
    ]);
  }

  return (
    <div className="sim">
      <div className="sim-phone sim-phone-noinput" role="region" aria-label="WhatsApp simulator">
        <header className="sim-head"><b>MARSA</b><small>to {name} · simulator</small></header>
        <div className="sim-chat">
          {!cards.length && !log.length && <div className="sim-msg">Nothing needs you right now.</div>}
          {cards.map((card) => (
            <div key={card.id} className="sim-msg">
              {card.question}
              <time>{clock(new Date(card.created_at))}</time>
              <div className="sim-btns">
                {card.options.map((o) => (
                  <button key={o.id} type="button" className="sim-btn" onClick={() => void tap(card, o)}>
                    {o.kind === 'send' || o.kind === 'dismiss' || o.kind === 'open' ? '↗ ' : ''}{o.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {log.map((l) => (
            <div key={l.key} className={`sim-msg${l.out ? ' out' : ''}`}>{l.text}<time>{clock(l.at)}</time></div>
          ))}
          {err && <div className="sim-msg">{err}</div>}
          <div ref={end} />
        </div>
      </div>
    </div>
  );
}
