import { operatorApi } from '@/lib/api';
import { Card } from '@/components/ui';

interface Service { service: string; currency: string; cost: number }
interface Alloc { tenantId: string; company: string; requests: number; share: number; cost: number }
type Report = { days: number; enabled: false; reason: string } | { days: number; enabled: true; from: string; to: string; currency: string | null; total: number; byService: Service[]; allocation: Alloc[]; note: string };

const money = (n: number, cur: string | null) => `${n.toFixed(2)}${cur ? ` ${cur}` : ''}`;

/** What the platform costs on Google Cloud, from the billing export in BigQuery, and each company's allocated share. Read-only. */
export default async function GcpCostPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { days } = await searchParams;
  const r = await operatorApi<Report>(`/gcp-cost?days=${encodeURIComponent(days ?? '30')}`);
  return (
    <>
      <div className="page-head"><h1>Cloud cost</h1><p>Google Cloud cost for the last {r.days} days, from the billing export. Net of credits.</p></div>
      <div className="stack">
        {!r.enabled ? <Card className="card-pad"><p className="small muted" data-testid="gcp-cost-off">{r.reason}</p></Card> : (
          <>
            <Card className="card-pad" data-testid="gcp-cost-total"><b>Total: {r.currency ? money(r.total, r.currency) : 'several currencies, shown per line below'}</b></Card>
            <Card>
              <div className="table-wrap"><table>
                <thead><tr><th>Service</th><th style={{ textAlign: 'end' }}>Cost</th></tr></thead>
                <tbody>{r.byService.map((s) => <tr key={`${s.service}-${s.currency}`}><td>{s.service}</td><td style={{ textAlign: 'end' }}>{money(s.cost, s.currency)}</td></tr>)}</tbody>
              </table></div>
            </Card>
            {r.allocation.length > 0 && (
              <Card>
                <div className="table-wrap"><table>
                  <thead><tr><th>Company</th><th style={{ textAlign: 'end' }}>Requests</th><th style={{ textAlign: 'end' }}>Share</th><th style={{ textAlign: 'end' }}>Allocated cost</th></tr></thead>
                  <tbody>{r.allocation.map((a) => <tr key={a.tenantId}><td><b>{a.company}</b></td><td style={{ textAlign: 'end' }}>{a.requests}</td><td style={{ textAlign: 'end' }}>{(a.share * 100).toFixed(1)}%</td><td style={{ textAlign: 'end' }}>{money(a.cost, r.currency)}</td></tr>)}</tbody>
                </table></div>
              </Card>
            )}
            <p className="small muted">{r.note}</p>
          </>
        )}
      </div>
    </>
  );
}
