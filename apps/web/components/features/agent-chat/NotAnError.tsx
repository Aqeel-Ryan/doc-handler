'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { handledText, type DecisionCard } from './types';

/**
 * "Not an error": the person's verdict on a card's problems, recorded as a false positive with their reason
 * (it counts towards the rule's calibration). Signed in; the only place this choice is accepted.
 */
export function NotAnError({ card, tz, viewerId = null }: { card: DecisionCard; tz: string; viewerId?: string | null }) {
  const [reason, setReason] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>(card.status === 'open' ? 'idle' : 'done');
  const [err, setErr] = useState<string | null>(null);
  const option = card.options.find((o) => o.kind === 'dismiss');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!option) return;
    setState('busy');
    setErr(null);
    const r = await apiFetch(`/decisions/cards/${card.id}/choose`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ option: option.id, via: 'web', reason }),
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
        <form className="ck-card" onSubmit={(e) => void submit(e)}>
          <p>{card.question.split('\n')[0]}</p>
          {state === 'done' ? (
            <p role="status" style={{ marginBlockStart: 12 }}>{card.status === 'open' ? 'Marked as not an error. The problem is closed.' : handledText(card, viewerId, tz)}</p>
          ) : (
            <>
              <label className="ck-field">
                <span>Why is this not an error?</span>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} required minLength={3} />
              </label>
              <div className="ck-opts">
                <button type="submit" className="ck-opt" data-rec="true" disabled={state === 'busy' || reason.trim().length < 3}>Mark as not an error</button>
                <Link className="ck-opt" href={`/shipments/${card.shipment_id}`}>Cancel</Link>
              </div>
            </>
          )}
          {err && <p className="ck-error" role="alert">{err}</p>}
        </form>
      </section>
      <footer className="ck-bottom"><span>The reason is kept with the problem.</span></footer>
    </div>
  );
}
