import Link from 'next/link';
import { api } from '@/lib/api';
import { Card } from '@/components/ui';

interface Unmet { month: string; total: number; byCategory: Array<{ category: string; label: string; n: number }>; items: Array<{ closed_at: string; category: string; subject: string | null; from_addr: string | null; note: string | null }> }

/** What people closed as "Not something MARSA does", by kind, for one month: what customers ask for that the product does not cover. */
export default async function UnmetPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  const r = await api<Unmet>(`/inbox/unmet-requests${month ? `?month=${encodeURIComponent(month)}` : ''}`);
  const [y, m] = r.month.split('-').map(Number) as [number, number];
  const shift = (d: number) => { const t = new Date(Date.UTC(y, m - 1 + d, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };
  return (
    <>
      <div className="page-head">
        <h1>Requests MARSA does not cover</h1>
        <p>{r.month}: {r.total} item{r.total === 1 ? '' : 's'} closed as &ldquo;Not something MARSA does&rdquo;.</p>
      </div>
      <nav className="tabs"><Link href={`/inbox/unmet?month=${shift(-1)}`}>← {shift(-1)}</Link><Link href={`/inbox/unmet?month=${shift(1)}`}>{shift(1)} →</Link><Link href="/inbox">Back to the inbox</Link></nav>
      {r.total === 0 ? <Card><p>Nothing was closed this way in {r.month}.</p></Card> : (
        <>
          <Card><table className="table"><thead><tr><th>Kind of request</th><th>Count</th></tr></thead><tbody>{r.byCategory.map((c) => <tr key={c.category}><td>{c.label}</td><td>{c.n}</td></tr>)}</tbody></table></Card>
          <Card as="section"><h2>The items</h2><ul className="plain">{r.items.map((i, k) => <li key={k}><b>{i.subject ?? '(no subject)'}</b> from {i.from_addr ?? 'unknown'}: {i.category.replaceAll('_', ' ')}{i.note ? `. ${i.note}` : ''}</li>)}</ul></Card>
        </>
      )}
    </>
  );
}
