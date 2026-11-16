'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { dueText, type DecisionCard } from './types';

/**
 * The signed-in confirm page: the only place a Send choice is accepted (D-35). It shows the exact message,
 * and sends the content hash it showed; if the draft changed since, the API refuses.
 * Until Slice 2 wires the send through the Send route, the choice is recorded and nothing leaves.
 */
export function ConfirmSend({ card, tz }: { card: DecisionCard; tz: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>(card.status === 'open' ? 'idle' : 'done');
  const [err, setErr] = useState<string | null>(null);
  const draft = card.evidence.draft;
  const send = card.options.find((o) => o.kind === 'send');

  async function confirm() {
    if (!send) return;
    setState('busy');
    setErr(null);
    const r = await apiFetch(`/decisions/cards/${card.id}/choose`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ option: send.id, via: 'web', content_hash: card.content_hash }),
    });
    if (!r.ok) {
      setErr(await errorText(r));
      return setState('idle');
    }
    setState('done');
  }

  return (
    <div className="ck">
      <header className="ck-top"><Link className="ck-link" href={`/shipments/${card.shipment_id}`}>Open shipment</Link><span>{card.shipment_reference}</span></header>
      <section className="ck-centre">
        <article className="ck-card">
          <p>{card.question.split('\n')[0]}</p>
          {dueText(card.deadline_at, tz) && <p>{dueText(card.deadline_at, tz)}</p>}
          {draft ? (
            <>
              <p>To {draft.to_name ? `${draft.to_name} <${draft.to}>` : draft.to} · {draft.subject}</p>
              <div className="ck-draft" style={{ marginBlockStart: 10 }}>{draft.body}</div>
            </>
          ) : <p>This decision has no message to send.</p>}
          {state === 'done' ? (
            <p style={{ marginBlockStart: 12 }} role="status">
              {card.status === 'chosen' && card.chosen_option !== send?.id ? 'This decision was already made.' : 'Recorded. Nothing was sent: sending from your own mailbox is not connected yet.'}
            </p>
          ) : (
            <div className="ck-opts">
              <button type="button" className="ck-opt" data-rec="true" disabled={!send || !draft || state === 'busy'} onClick={() => void confirm()}>Send this message</button>
              <Link className="ck-opt" href={`/messages/new?finding=${card.evidence.finding_ids?.[0] ?? ''}`}>Edit first</Link>
            </div>
          )}
          {err && <p className="ck-error" role="alert">{err}</p>}
        </article>
      </section>
      <footer className="ck-bottom"><span>Sandbox is on: messages go only to the Owner’s own address.</span></footer>
    </div>
  );
}
