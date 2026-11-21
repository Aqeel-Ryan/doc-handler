import { operatorApi } from '@/lib/api';
import { Card } from '@/components/ui';

interface Company { tenantId: string; company: string; currency: string | null; calls: number; cost: number; unpricedCalls: number; requests: number; costPerRequest: number | null; overCeiling: boolean }
interface Row { tenantId: string; company: string; task: string; model: string; calls: number; batchCalls: number; inputTokens: number; outputTokens: number; unpricedCalls: number; cost: number; currency: string | null }
interface Report { days: number; from: string; to: string; ceiling: number | null; rows: Row[]; companies: Company[]; alerts: Company[] }

const money = (n: number | null, cur: string | null) => (n === null || !cur ? 'n/a' : `${n.toFixed(4)} ${cur}`);

/** Model cost per company, task and model (from the usage record every model call leaves), and per request against the ceiling. Read-only; the ceiling is LLM_COST_CEILING_PER_REQUEST. */
export default async function LlmCostPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { days } = await searchParams;
  const r = await operatorApi<Report>(`/llm-cost?days=${encodeURIComponent(days ?? '30')}`);
  return (
    <>
      <div className="page-head"><h1>Model cost</h1><p>Last {r.days} days. Cost is from the prices in the environment; a call to a model with no price shows as unpriced, never as zero. Requests are the counted requests of the billing meter.</p></div>
      <div className="stack">
        {r.ceiling === null
          ? <Card className="card-pad"><p className="small muted" data-testid="ceiling-off">No ceiling is set (LLM_COST_CEILING_PER_REQUEST), so no alert is raised.</p></Card>
          : <Card className="card-pad" data-testid="ceiling"><p><b>Ceiling:</b> {r.ceiling} per request. {r.alerts.length ? <span role="alert" data-testid="cost-alert"><b>{r.alerts.length} company{r.alerts.length === 1 ? '' : 'ies'} over it.</b></span> : 'No company is over it.'}</p></Card>}
        <Card className="card-pad">
          <h2 className="card-title">By company</h2>
          <table data-testid="cost-companies"><thead><tr><th>Company</th><th>Calls</th><th>Cost</th><th>Requests</th><th>Cost per request</th><th>Unpriced calls</th></tr></thead>
            <tbody>{r.companies.length ? r.companies.map((c) => (
              <tr key={`${c.tenantId}${c.currency}`} data-testid="cost-company" data-over={c.overCeiling ? 'yes' : 'no'}><td>{c.company}</td><td>{c.calls}</td><td>{money(c.cost, c.currency)}</td><td>{c.requests}</td>
                <td>{money(c.costPerRequest, c.currency)}{c.overCeiling ? ' · over the ceiling' : ''}</td><td>{c.unpricedCalls}</td></tr>)) : <tr><td colSpan={6} className="muted">No model calls in this period.</td></tr>}</tbody></table>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">By company, task and model</h2>
          <table data-testid="cost-rows"><thead><tr><th>Company</th><th>Task</th><th>Model</th><th>Calls</th><th>Batch</th><th>Tokens in / out</th><th>Cost</th></tr></thead>
            <tbody>{r.rows.map((x, i) => (
              <tr key={i}><td>{x.company}</td><td>{x.task}</td><td>{x.model}</td><td>{x.calls}</td><td>{x.batchCalls}</td><td>{x.inputTokens.toLocaleString('en')} / {x.outputTokens.toLocaleString('en')}</td><td>{x.unpricedCalls === x.calls ? 'unpriced' : money(x.cost, x.currency)}</td></tr>))}</tbody></table>
        </Card>
      </div>
    </>
  );
}
