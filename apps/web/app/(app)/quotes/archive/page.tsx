import Link from 'next/link';
import { api, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';

interface Row { id: string; job_id: string; job_reference: string; customer: string | null; status: 'accepted' | 'rejected' | 'expired'; currency: string; sell_amount: number; margin_pct?: number; closed_at: string | null; accepted_at: string | null; lost_reason: string | null }
interface Stats { won: number; lost: number; expired: number; open: number; winRatePct: number | null; wonValue: Array<{ currency: string; total: number }>; byMonth: Array<{ month: string; won: number; lost: number; expired: number }>; lostReasons: Array<{ reason: string; n: number }> }

export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ status?: string; from?: string; to?: string }> }) {
  const q = await searchParams;
  const qs = new URLSearchParams(Object.entries({ status: q.status, from: q.from, to: q.to }).filter(([, v]) => v) as Array<[string, string]>).toString();
  const [d, a] = await Promise.all([getT(), api<{ rows: Row[]; stats: Stats }>(`/quotes/archive${qs ? `?${qs}` : ''}`)]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^qa_/.test(k))) as Record<string, string>;
  const s = a.stats;
  const tab = (st: string | undefined, label: string) => <Link role="tab" aria-selected={(q.status ?? '') === (st ?? '')} className={`button ${(q.status ?? '') === (st ?? '') ? 'primary' : ''}`} href={st ? `/quotes/archive?status=${st}` : '/quotes/archive'}>{label}</Link>;
  return (
    <>
      <div className="page-head"><h1>{t.qa_title}</h1><p dir="auto">{t.qa_intro}</p></div>
      <div data-testid="archive-stats" className="actions" style={{ gap: 12, flexWrap: 'wrap', marginBlockEnd: 16 }}>
        {[['won', t.qa_won, s.won], ['lost', t.qa_lost, s.lost], ['expired', t.qa_expired, s.expired], ['open', t.qa_open, s.open]].map(([k, label, n]) => <Card key={String(k)} className="card-pad" data-stat={k}><div className="small muted">{label}</div><b style={{ fontSize: 24 }}>{n}</b></Card>)}
        <Card className="card-pad" data-stat="rate"><div className="small muted">{t.qa_rate}</div><b style={{ fontSize: 24 }}>{s.winRatePct == null ? '–' : `${s.winRatePct}%`}</b><div className="small muted">{t.qa_rate_note}</div></Card>
        {s.wonValue.map((w) => <Card key={w.currency} className="card-pad"><div className="small muted">{t.qa_value}</div><b style={{ fontSize: 20 }}>{w.currency} {w.total.toLocaleString('en-US')}</b></Card>)}
      </div>
      <div className="actions" role="tablist" style={{ marginBlockEnd: 12 }}>{tab(undefined, t.qa_all!)}{tab('accepted', t.qa_won!)}{tab('rejected', t.qa_lost!)}{tab('expired', t.qa_expired!)}</div>
      <Card className="card-pad">
        {a.rows.length === 0 ? <p data-testid="no-archive">{t.qa_none}</p> : (
          <table><thead><tr><th>{t.qa_job}</th><th>{t.qa_customer}</th><th>{t.qa_status}</th><th>{t.qa_amount}</th>{a.rows.some((r) => r.margin_pct !== undefined) && <th>{t.qa_margin}</th>}<th>{t.qa_reason}</th><th /></tr></thead>
            <tbody>{a.rows.map((r) => <tr key={r.id} data-testid="archive-row" data-status={r.status}><td><Link href={`/jobs/${r.job_id}`}>{r.job_reference}</Link></td><td dir="auto">{r.customer}</td><td>{t[`qa_status_${r.status}`]}</td><td>{r.currency} {r.sell_amount.toLocaleString('en-US')}</td>{r.margin_pct !== undefined && <td>{r.margin_pct}%</td>}<td dir="auto">{r.lost_reason ?? ''}</td><td><a href={`/api/proxy/jobs/${r.job_id}/quote.pdf`} target="_blank" rel="noreferrer">{t.qa_pdf}</a></td></tr>)}</tbody></table>
        )}
      </Card>
      {s.lostReasons.length > 0 && <Card className="card-pad" style={{ marginBlockStart: 16 }}><h2 className="card-title">{t.qa_reasons}</h2><ul style={{ margin: 0 }}>{s.lostReasons.map((r) => <li key={r.reason} dir="auto">{r.reason}: {r.n}</li>)}</ul></Card>}
    </>
  );
}
