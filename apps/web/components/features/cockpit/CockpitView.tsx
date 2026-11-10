'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { dueText, fmtWhen, optionPage, plural, type CardOption, type CockpitData, type DecisionCard, type TimelineEntry } from './types';
import { useCockpit } from './useCockpit';

const ACTION_WORDS: Record<string, string> = {
  'agent.case_opened': 'Case opened',
  'agent.decision_raised': 'Asked',
  'agent.decision_chosen': 'Chosen',
  'agent.option_opened': 'Opened',
  'agent.decision_withdrawn': 'Closed',
  'agent.decision_expired': 'Asked again',
};
const VIA: Record<string, string> = { web: 'confirm page', cockpit: 'cockpit', whatsapp_sim: 'WhatsApp simulator', whatsapp: 'WhatsApp' };

/**
 * The cockpit: dark, and quiet unless something needs this person. The centre shows at most three cards,
 * ranked like Today; the corners show counts only. Keys 1, 2 and 3 pick an option on the selected card.
 * Check and send and Not an error open their signed-in pages directly; nothing sends from here.
 */
export function CockpitView({ initial, tz }: { initial: CockpitData; tz: string }) {
  const router = useRouter();
  const { data, err, choose } = useCockpit(initial);
  const [selected, setSelected] = useState(0);
  const [timeline, setTimeline] = useState<{ ref: string; entries: TimelineEntry[] } | null>(null);
  const cards = data?.cards ?? [];
  const current = cards[Math.min(selected, cards.length - 1)];

  async function pick(card: DecisionCard, o: CardOption) {
    const page = optionPage(card.id, o);
    if (o.kind === 'send' || o.kind === 'dismiss') return router.push(page!);
    const r = await choose(card.id, o.id, 'cockpit');
    if (r?.next === 'open' && page) router.push(page);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!current) return;
      const i = Number(e.key) - 1;
      if (Number.isInteger(i) && i >= 0 && i < current.options.length) {
        e.preventDefault();
        void pick(current, current.options[i]!);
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
        <span className="ck-count">{plural(c?.shipments ?? 0, 'shipment')}</span>
        <span className="ck-count">{c?.waiting ?? 0} waiting on others{c?.oldestWait ? ` · oldest since ${fmtWhen(c.oldestWait, tz)}` : ''}</span>
      </header>

      <section className="ck-centre" aria-live="polite">
        {!cards.length && (
          <p className="ck-quiet">Nothing needs you. {plural(c?.shipments ?? 0, 'shipment')} running.</p>
        )}
        {cards.map((card, i) => {
          const [what, next] = card.question.split('\n');
          const due = dueText(card.deadline_at, tz);
          return (
            <article key={card.id} className="ck-card" aria-current={i === selected} onClick={() => setSelected(i)}>
              <p>{what}</p>
              {next && <p>{next}</p>}
              <div className="ck-opts">
                {card.options.map((o, k) => (
                  <button key={o.id} type="button" className="ck-opt" data-rec={o.id === card.recommended} onClick={() => void pick(card, o)}>
                    {i === selected && <kbd>{k + 1}</kbd>}{o.label}{o.id === card.recommended && <span className="visually-hidden"> (recommended)</span>}
                  </button>
                ))}
              </div>
              <div className="ck-meta">
                <button type="button" className="ck-link" onClick={() => void openTimeline(card)}>Timeline</button>
                {due && <span>{due}</span>}
              </div>
            </article>
          );
        })}
        {(data?.more ?? 0) > 0 && <p className="ck-quiet">{data!.more} more after these.</p>}
        {timeline && (
          <section className="ck-card" aria-label={`Timeline for ${timeline.ref}`}>
            <div className="ck-meta" style={{ marginBlock: '0 10px' }}><b>{timeline.ref}</b><button type="button" className="ck-link" onClick={() => setTimeline(null)}>Close</button></div>
            <ul className="ck-timeline">
              {timeline.entries.map((e, i) => {
                const label = (id: unknown) => e.options?.find((o) => o.id === id)?.label ?? String(id);
                return (
                  <li key={i}>
                    <time>{fmtWhen(e.at, tz)}</time>{ACTION_WORDS[e.action] ?? e.action}
                    {e.action === 'agent.decision_raised' && e.question ? `: ${e.question.split('\n')[0]}` : ''}
                    {e.action === 'agent.decision_chosen' ? `: ${label(e.data.option)} (${VIA[String(e.data.via)] ?? String(e.data.via)})${e.data.reason ? ` · “${String(e.data.reason)}”` : ''}` : ''}
                    {e.action === 'agent.option_opened' ? `: ${label(e.data.option)}` : ''}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {err && <p className="ck-error" role="alert">{err}</p>}
      </section>

      <footer className="ck-bottom" aria-label="Today">
        <span className="ck-count">{plural(c?.sentToday ?? 0, 'message')} sent today</span>
        <span className="ck-count">{plural(c?.fixedToday ?? 0, 'problem')} fixed today</span>
      </footer>
    </div>
  );
}
