import Link from 'next/link';
import { api, me as getMe, t as getT } from '@/lib/api';
import { Dashboard, type Overview } from '@/components/features/insights/Dashboard';
import { Card } from '@/components/ui';

function Table({ rows }: { rows: Array<Record<string, unknown>> }) {
  if (!rows?.length) return null;
  const cols = Object.keys(rows[0]!).filter((k) => typeof rows[0]![k] !== 'object');
  return <table><thead><tr>{cols.map((c) => <th key={c}>{c.replace(/_/g, ' ')}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c} dir="auto">{String(r[c] ?? '')}</td>)}</tr>)}</tbody></table>;
}
const isRows = (v: unknown): v is Array<Record<string, unknown>> => Array.isArray(v) && v.length > 0 && typeof v[0] === 'object' && v[0] !== null;

export default async function InsightsPage({ searchParams }: { searchParams: Promise<{ report?: string }> }) {
  const q = await searchParams;
  // The Owner and Managers open on the dashboard; the detailed per-module reports are one click away (?report=...), and everyone else goes straight to them.
  const person = await getMe();
  if (!q.report && ['owner', 'manager'].includes(person?.user?.role ?? '')) {
    const overview = await api<Overview>('/insights/overview').catch(() => null);
    if (overview) return <Dashboard o={overview} />;
  }
  const [d, idx, snaps] = await Promise.all([getT(), api<{ reports: string[] }>('/insights'), api<Array<{ id: string; report: string; made_at: string }>>('/insights-snapshots').catch(() => [])]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^in_/.test(k))) as Record<string, string>;
  const key = idx.reports.includes(q.report ?? '') ? q.report! : idx.reports[0];
  const data = key ? await api<Record<string, unknown>>(`/insights/${key}`) : null;
  const defs = (data?.definitions ?? {}) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{t.in_title}</h1><p dir="auto">{t.in_intro}</p></div>
      {idx.reports.length === 0 ? <p data-testid="no-reports">{t.in_none}</p> : (
        <>
          <div className="actions" role="tablist" style={{ marginBlockEnd: 12 }}>{idx.reports.map((r) => <Link key={r} role="tab" aria-selected={r === key} data-testid={`tab-${r}`} className={`button ${r === key ? 'primary' : ''}`} href={`/insights?report=${r}`}>{t[`in_${r}`] ?? r}</Link>)}</div>
          {data && (
            <div data-testid="report" data-report={key} style={{ display: 'grid', gap: 12 }}>
              {Object.entries(data).filter(([k]) => k !== 'definitions').map(([k, v]) => (
                <Card className="card-pad" key={k}>
                  <h2 className="card-title">{k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ')}</h2>
                  {isRows(v) ? <Table rows={v} /> : typeof v === 'object' && v !== null ? <pre className="small" dir="ltr" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(v, null, 1)}</pre> : <b style={{ fontSize: 22 }}>{String(v ?? '–')}</b>}
                </Card>))}
              {Object.keys(defs).length > 0 && <Card className="card-pad"><h2 className="card-title">{t.in_defs}</h2><ul className="small" style={{ margin: 0 }}>{Object.entries(defs).map(([k, v]) => <li key={k} dir="auto"><b>{k}</b>: {v}</li>)}</ul></Card>}
            </div>
          )}
          {snaps.length > 0 && <Card className="card-pad" style={{ marginBlockStart: 16 }}><h2 className="card-title">{t.in_snapshots}</h2><ul style={{ margin: 0 }}>{snaps.map((s) => <li key={s.id}>{t[`in_${s.report}`] ?? s.report} · {s.made_at.slice(0, 10)}</li>)}</ul></Card>}
        </>
      )}
    </>
  );
}
