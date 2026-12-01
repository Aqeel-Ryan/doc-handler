import { withTenant, withoutTenant, type Db } from '@marsa/db';

/**
 * Model cost for the platform operator (docs/guides/model-routing.md): per company, per task and model, from llm_usage (the record the LLM port makes of every call),
 * and per request (the billing meter's counted requests, docs/guides/billing.md), with an alert when the cost per request passes a ceiling the operator sets
 * (LLM_COST_CEILING_PER_REQUEST, in the currency of the prices; unset: no alert). Cost is null for a model with no price, and a company with calls but no priced
 * calls shows "n/a", never zero. Rows of different currencies are never added together.
 */
export interface LlmCostRow { tenantId: string; company: string; task: string; module: string; model: string; calls: number; batchCalls: number; inputTokens: number; outputTokens: number; unpricedCalls: number; cost: number; currency: string | null }
export interface LlmCostCompany { tenantId: string; company: string; currency: string | null; calls: number; cost: number; unpricedCalls: number; requests: number; costPerRequest: number | null; overCeiling: boolean }
export interface LlmCostReport { from: string; to: string; ceiling: number | null; rows: LlmCostRow[]; companies: LlmCostCompany[]; alerts: LlmCostCompany[] }

export const ceilingFromEnv = (env: NodeJS.ProcessEnv = process.env): number | null => {
  const n = Number(env.LLM_COST_CEILING_PER_REQUEST);
  return env.LLM_COST_CEILING_PER_REQUEST && Number.isFinite(n) && n > 0 ? n : null;
};

export async function llmCostReport(db: Db, opts: { from: Date; to: Date; ceiling?: number | null }): Promise<LlmCostReport> {
  const ceiling = opts.ceiling === undefined ? ceilingFromEnv() : opts.ceiling;
  const dirs = (await db.query(`SELECT tenant_id, coalesce(name, tenant_id::text) AS name FROM tenant_directory WHERE status <> 'purged' ORDER BY created_at`)).rows as Array<{ tenant_id: string; name: string }>;
  const rows: LlmCostRow[] = [];
  const companies: LlmCostCompany[] = [];
  for (const d of dirs) {
    const { u, requests } = await withTenant(db, d.tenant_id, async (tx) => ({
      u: (await tx.query(
        `SELECT task, coalesce(module, 'core') AS module, model, trim(currency) AS currency, count(*)::int AS calls, count(*) FILTER (WHERE batch)::int AS batch_calls, coalesce(sum(input_tokens), 0)::float8 AS input_tokens, coalesce(sum(output_tokens), 0)::float8 AS output_tokens,
                count(*) FILTER (WHERE cost IS NULL)::int AS unpriced, coalesce(sum(cost), 0)::float8 AS cost
           FROM llm_usage WHERE at >= $1 AND at < $2 GROUP BY task, 2, model, trim(currency) ORDER BY 10 DESC, task`, [opts.from, opts.to])).rows,
      requests: Number((await tx.query(`SELECT count(*)::int AS n FROM usage_request WHERE counted AND at >= $1 AND at < $2`, [opts.from, opts.to])).rows[0]?.n ?? 0),
    }));
    for (const r of u) rows.push({ tenantId: d.tenant_id, company: d.name, task: r.task, module: r.module, model: r.model, calls: r.calls, batchCalls: r.batch_calls, inputTokens: r.input_tokens, outputTokens: r.output_tokens, unpricedCalls: r.unpriced, cost: r.cost, currency: r.currency });
    const byCur = new Map<string | null, { calls: number; cost: number; unpriced: number }>();
    for (const r of u) { const c = byCur.get(r.currency) ?? { calls: 0, cost: 0, unpriced: 0 }; c.calls += r.calls; c.cost += r.cost; c.unpriced += r.unpriced; byCur.set(r.currency, c); }
    for (const [currency, c] of byCur) {
      const costPerRequest = requests > 0 && currency ? c.cost / requests : null;
      companies.push({ tenantId: d.tenant_id, company: d.name, currency, calls: c.calls, cost: c.cost, unpricedCalls: c.unpriced, requests, costPerRequest, overCeiling: ceiling !== null && costPerRequest !== null && costPerRequest > ceiling });
    }
  }
  companies.sort((a, b) => b.cost - a.cost);
  return { from: opts.from.toISOString(), to: opts.to.toISOString(), ceiling, rows, companies, alerts: companies.filter((c) => c.overCeiling) };
}

export interface CostAlertDelivery { channel: string; status: 'sent' | 'failed' | 'skipped'; detail?: string }
/** The text the operator receives: the company, the measure, the ceiling, and nothing from any document. */
export const costAlertText = (a: LlmCostCompany, ceiling: number | null, windowDays: number): { subject: string; body: string } => ({
  subject: `MARSA model cost over the ceiling: ${a.company}`,
  body: `${a.company}: model cost per request is ${a.costPerRequest!.toFixed(4)} ${a.currency}, over the ceiling of ${ceiling} (${a.requests} requests, ${a.cost.toFixed(4)} ${a.currency} in the last ${windowDays} day${windowDays === 1 ? '' : 's'}). See Model cost in the operator console.`,
});

/**
 * Writes one platform_audit row per company per day for a company over the ceiling (so the operator trail shows it and a repeat check does not repeat it); returns the lines to log.
 * With `deliver`, the alert is also sent to the operator (the worker passes the notice email and Telegram). Every attempt is an `llm_cost.alert_delivery` row; the check repeats the
 * delivery on its next pass until one channel has accepted it that day, then stops.
 */
export async function recordCostAlerts(db: Db, now: Date, opts: { windowDays?: number; ceiling?: number | null; deliver?: (m: { subject: string; body: string }, a: LlmCostCompany) => Promise<CostAlertDelivery[]> } = {}): Promise<string[]> {
  const to = now, from = new Date(now.getTime() - (opts.windowDays ?? 1) * 86_400_000);
  const rep = await llmCostReport(db, { from, to, ceiling: opts.ceiling });
  const day = now.toISOString().slice(0, 10);
  const lines: string[] = [];
  for (const a of rep.alerts) {
    const fresh = await withoutTenant(db, async (tx) => {
      const seen = (await tx.query(`SELECT 1 FROM platform_audit WHERE action = 'llm_cost.over_ceiling' AND tenant_id = $1 AND data->>'day' = $2 LIMIT 1`, [a.tenantId, day])).rows[0];
      if (seen) return false;
      await tx.query(`INSERT INTO platform_audit (actor, action, tenant_id, data) VALUES ('system:llm-cost', 'llm_cost.over_ceiling', $1, $2)`,
        [a.tenantId, JSON.stringify({ day, costPerRequest: a.costPerRequest, ceiling: rep.ceiling, currency: a.currency, requests: a.requests, cost: a.cost, windowDays: opts.windowDays ?? 1 })]);
      return true;
    });
    if (fresh) lines.push(`${a.company}: model cost per request ${a.costPerRequest!.toFixed(4)} ${a.currency} is over the ceiling ${rep.ceiling} (${a.requests} requests, ${a.cost.toFixed(4)} ${a.currency})`);
    if (!opts.deliver) continue;
    const done = await withoutTenant(db, async (tx) => (await tx.query(`SELECT 1 FROM platform_audit WHERE action = 'llm_cost.alert_delivery' AND tenant_id = $1 AND data->>'day' = $2 AND data->>'delivered' = 'true' LIMIT 1`, [a.tenantId, day])).rows[0]);
    if (done) continue;
    let results: CostAlertDelivery[];
    try { results = await opts.deliver(costAlertText(a, rep.ceiling, opts.windowDays ?? 1), a); }
    catch (e) { results = [{ channel: 'all', status: 'failed', detail: (e as Error).message }]; }
    const delivered = results.some((r) => r.status === 'sent');
    await withoutTenant(db, (tx) => tx.query(`INSERT INTO platform_audit (actor, action, tenant_id, data) VALUES ('system:llm-cost', 'llm_cost.alert_delivery', $1, $2)`, [a.tenantId, JSON.stringify({ day, delivered, results })]));
    if (!delivered) lines.push(`${a.company}: the alert reached no one (${results.map((r) => `${r.channel} ${r.status}${r.detail ? `: ${r.detail}` : ''}`).join('; ') || 'no channel is set up: OPERATOR_ALERT_EMAIL, OPERATOR_ALERT_TELEGRAM_CHAT'})`);
  }
  return lines;
}
