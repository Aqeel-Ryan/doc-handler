import Link from 'next/link';
import { api, t as getT } from '@/lib/api';
import { fill } from '@/lib/i18n';
import { Card } from '@/components/ui';

interface Unmet { month: string; total: number; byCategory: Array<{ category: string; label: string; n: number }>; items: Array<{ closed_at: string; category: string; subject: string | null; from_addr: string | null; note: string | null }> }

/** What people closed as "Not something MARSA does", by kind, for one month: what customers ask for that the product does not cover. */
export default async function UnmetPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  const [d, r] = await Promise.all([getT(), api<Unmet>(`/inbox/unmet-requests${month ? `?month=${encodeURIComponent(month)}` : ''}`)]);
  const [y, m] = r.month.split('-').map(Number) as [number, number];
  const shift = (n: number) => { const x = new Date(Date.UTC(y, m - 1 + n, 1)); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`; };
  const name = (c: string) => (d as Record<string, string>)[`uc_${c}`] ?? c.replaceAll('_', ' ');
  return (
    <>
      <div className="page-head">
        <h1>{d.ib_unmet_title}</h1>
        <p data-testid="unmet-intro">{fill(d.ib_unmet_intro, { month: r.month, n: r.total })}</p>
      </div>
      <div className="actions" style={{ marginBlockEnd: 16 }}><Link className="button" href={`/inbox/unmet?month=${shift(-1)}`}>{shift(-1)}</Link><Link className="button" href={`/inbox/unmet?month=${shift(1)}`}>{shift(1)}</Link><Link className="button" href="/inbox">{d.ib_back}</Link></div>
      {r.total === 0 ? <Card><p>{fill(d.ib_unmet_none, { month: r.month })}</p></Card> : (
        <>
          <Card><table data-testid="unmet-table"><thead><tr><th>{d.ib_kind_col}</th><th>{d.ib_count_col}</th></tr></thead><tbody>{r.byCategory.map((c) => <tr key={c.category} data-category={c.category}><td>{name(c.category)}</td><td>{c.n}</td></tr>)}</tbody></table></Card>
          <Card as="section"><h2>{d.ib_items}</h2><ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>{r.items.map((i, k) => <li key={k}><b>{i.subject ?? d.ib_no_subject}</b> · {i.from_addr ?? d.ib_unknown_sender} · {name(i.category)}{i.note ? `. ${i.note}` : ''}</li>)}</ul></Card>
        </>
      )}
    </>
  );
}
