'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { fmtShort } from '@/lib/format';
import type { CockpitData, DecisionCard, TimelineEntry } from './types';
import { useCockpit } from './useCockpit';

const ACTION_WORDS: Record<string, string> = {
  'agent.case_opened': 'Case opened',
  'agent.decision_raised': 'Asked',
  'agent.decision_chosen': 'Chosen',
  'agent.decision_withdrawn': 'Withdrawn',
};

/**
 * The cockpit: dark, and quiet unless something needs this person. The centre shows at most three cards,
 * ranked like Today; the edges show counts only. Keys 1, 2 and 3 pick an option on the selected card.
 */
export function CockpitView({ initial, tz }: { initial: CockpitData; tz: string }) {
  const router = useRouter();
  const { data, err, choose } = useCockpit(initial);
  const [selected, setSelected] = useState(0);
  const [timeline, setTimeline] = useState<{ ref: string; entries: TimelineEntry[] } | null>(null);
  const cards = data?.cards ?? [];
  const current = cards[Math.min(selected, cards.length - 1)];

  async function pick(card: DecisionCard, optionId: string) {
    const r = await choose(card.id, optionId, 'cockpit');
    if (!r) return;
    if (r.next === 'confirm') router.push(`/cockpit/confirm/${card.id}`);
    else if (r.next === 'open' && r.option.href) router.push(r.option.href);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!current) return;
      const i = Number(e.key) - 1;
      if (Number.isInteger(i) && i >= 0 && i < current.options.length) {
        e.preventDefault();
        void pick(current, current.options[i]!.id);
      }
      if (e.key === 'ArrowDown' || e.key === 'j') setSelected((s) => Math.min(s + 1, cards.length - 1));
      if (e.key === 'ArrowUp' || e.key === 'k') setSelected((s) => Math.max(s - 1, 0));
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function openTimeline(card: DecisionCard) {
    const r = await apiFetch(`/cockpit/cases/${card.shipment_id}`);
    if (r.ok) setTimeline({ ref: card.shipment_reference, entries: ((await r.json()) as { entries: TimelineEntry[] }).entries });
  }

  const c = data?.counts;
  return (
    <div className="ck">
      <header className="ck-top" aria-label="Shipments">
        <span className="ck-count"><b>{c?.running ?? 0}</b>running</span>
        <span className="ck-count"><b>{c?.waiting ?? 0}</b>waiting on others{c?.oldestWait ? ` · oldest since ${fmtShort(c.oldestWait, tz)}` : ''}</span>
      </header>

      <section className="ck-centre" aria-live="polite">
        {!cards.length && (
          <p className="ck-quiet">Nothing needs you. {c?.running ?? 0} shipment{c?.running === 1 ? '' : 's'} running.</p>
        )}
        {cards.map((card, i) => {
          const [what, next] = card.question.split('\n');
          return (
            <article key={card.id} className="ck-card" aria-current={i === selected} onClick={() => setSelected(i)}>
              <p>{what}</p>
              {next && <p>{next}</p>}
              <div className="ck-opts">
                {card.options.map((o, k) => (
                  <button key={o.id} type="button" className="ck-opt" data-rec={o.id === card.recommended} onClick={() => void pick(card, o.id)}>
                    {i === selected && <kbd>{k + 1}</kbd>}{o.label}{o.id === card.recommended && <span className="visually-hidden"> (recommended)</span>}
                  </button>
                ))}
              </div>
              <div className="ck-meta">
                <button type="button" className="ck-link" onClick={() => void openTimeline(card)}>Timeline</button>
                <span>Expires {fmtShort(card.expires_at, tz, true)}</span>
              </div>
            </article>
          );
        })}
        {(data?.more ?? 0) > 0 && <p className="ck-quiet">{data!.more} more after these.</p>}
        {timeline && (
          <section className="ck-card" aria-label={`Timeline for ${timeline.ref}`}>
            <div className="ck-meta" style={{ marginBlock: '0 10px' }}><b>{timeline.ref}</b><button type="button" className="ck-link" onClick={() => setTimeline(null)}>Close</button></div>
            <ul className="ck-timeline">
              {timeline.entries.map((e, i) => (
                <li key={i}>
                  <time>{fmtShort(e.at, tz, true)}</time>{ACTION_WORDS[e.action] ?? e.action}
                  {e.action === 'agent.decision_raised' && e.question ? `: ${e.question.split('\n')[0]}` : ''}
                  {e.action === 'agent.decision_chosen' ? `: ${e.options?.find((o) => o.id === (e.data.option as string))?.label ?? String(e.data.option)} (${String(e.data.via) === 'web' ? 'confirm page' : String(e.data.via).replace('_sim', ' simulator').replace('whatsapp', 'WhatsApp')})` : ''}
                </li>
              ))}
            </ul>
          </section>
        )}
        {err && <p className="ck-error" role="alert">{err}</p>}
      </section>

      <footer className="ck-bottom" aria-label="Today">
        <span className="ck-count"><b>{c?.sentToday ?? 0}</b>sent today</span>
        <span className="ck-count"><b>{c?.closedToday ?? 0}</b>closed today</span>
      </footer>
    </div>
  );
}
