'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { T } from '@/components/T';

/** What the API says a markup on cost comes to (GET /margin-rules/preview: the one definition lives on the server). */
export interface MarkupNumbers { cost: number; markupPct: number; sell: number; profit: number; marginOfSellPct: number }
const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The text for numbers already in hand (from an API response). */
export function MarkupLine({ r, currency, testId = 'markup-result' }: { r: MarkupNumbers; currency: string; testId?: string }) {
  const m = (n: number) => (currency ? `${currency} ${fmt(n)}` : fmt(n));
  return (
    <span data-testid={testId} data-sell={r.sell} data-profit={r.profit} data-margin={r.marginOfSellPct}>
      <T vars={{ pct: r.markupPct, cost: m(r.cost), sell: m(r.sell), margin: r.marginOfSellPct.toFixed(2), profit: m(r.profit) }}>{'A markup of {pct}% on a cost of {cost} gives a sell price of {sell}: a margin of {margin}% of the sell price, and a profit of {profit}.'}</T>
    </span>
  );
}

/** Beside any place a markup on cost is typed: asks the API what it comes to for `cost` and `pct` and shows it. Nothing is shown for a value that is not a valid markup. */
export function MarkupNote({ cost, pct, currency, testId }: { cost: number; pct: number | null; currency: string; testId?: string }) {
  const [r, setR] = useState<MarkupNumbers | null>(null);
  useEffect(() => {
    if (pct == null || !(cost > 0)) { setR(null); return; }
    let live = true;
    const t = setTimeout(() => {
      void apiFetch(`/margin-rules/preview?cost=${encodeURIComponent(String(cost))}&pct=${encodeURIComponent(String(pct))}`).then(async (res) => {
        const d = res.ok ? ((await res.json().catch(() => null)) as MarkupNumbers | null) : null;
        if (live) setR(d);
      }).catch(() => { if (live) setR(null); });
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [cost, pct]);
  if (!r) return null;
  return <p className="small muted" style={{ margin: 0 }}><MarkupLine r={r} currency={currency} testId={testId} /></p>;
}

