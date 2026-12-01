import { withTenant, type Db } from '@marsa/db';

/**
 * What the platform costs on Google Cloud, for the owner's console. Source: the Cloud Billing export to BigQuery (standard usage cost table), read with the service account's own token from the
 * metadata server, so no key and no extra package. Off until GCP_BILLING_TABLE is set (project.dataset.table).
 * The stack is ONE shared stack for every company, so a company's share is an ALLOCATION (the total split by each company's share of the requests MARSA read in the same window), not a measurement.
 * Needs: the export switched on (docs/DEPLOYMENT.md), and the runtime service account to have BigQuery Job User on the project and Data Viewer on the dataset.
 */
export interface ServiceCost { service: string; currency: string; cost: number }
export interface Allocation { tenantId: string; company: string; requests: number; share: number; cost: number }
export type GcpCostReport =
  | { enabled: false; reason: string }
  | { enabled: true; from: string; to: string; currency: string | null; total: number; byService: ServiceCost[]; allocation: Allocation[]; note: string };

const TABLE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const NOTE = 'One shared stack serves every company, so a company\'s figure is the total split by its share of requests read in the same period. It is an allocation, not a measurement. Billing data can lag by a day or more.';

/** Pure: split `total` by each company's request count. A window with no requests allocates nothing (never divides by zero). */
export function allocateByRequests(total: number, companies: Array<{ tenantId: string; company: string; requests: number }>): Allocation[] {
  const all = companies.reduce((n, c) => n + c.requests, 0);
  return companies.map((c) => {
    const share = all > 0 ? c.requests / all : 0;
    return { tenantId: c.tenantId, company: c.company, requests: c.requests, share, cost: Math.round(total * share * 100) / 100 };
  }).sort((a, b) => b.cost - a.cost);
}

type Fetch = typeof fetch;

async function accessToken(f: Fetch, env: NodeJS.ProcessEnv): Promise<string> {
  if (env.GCP_ACCESS_TOKEN) return env.GCP_ACCESS_TOKEN;   // for a test or a laptop; on Cloud Run the metadata server answers
  const r = await f('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`no access token (${r.status})`);
  return String(((await r.json()) as { access_token: string }).access_token);
}

export async function gcpCostReport(db: Db, opts: { from: Date; to: Date; env?: NodeJS.ProcessEnv; fetchImpl?: Fetch }): Promise<GcpCostReport> {
  const env = opts.env ?? process.env, f = opts.fetchImpl ?? fetch;
  const table = env.GCP_BILLING_TABLE?.trim();
  if (!table) return { enabled: false, reason: 'Not set up: turn on the Cloud Billing export to BigQuery and set GCP_BILLING_TABLE (docs/DEPLOYMENT.md).' };
  if (!TABLE.test(table)) return { enabled: false, reason: 'GCP_BILLING_TABLE must look like project.dataset.table.' };
  const project = table.split('.')[0]!;
  const billingProject = env.GCP_BILLING_PROJECT?.trim() || env.GOOGLE_CLOUD_PROJECT?.trim() || project;
  let token: string;
  try { token = await accessToken(f, env); } catch (e) { return { enabled: false, reason: `Could not get a Google token: ${(e as Error).message}` }; }
  // Cost net of credits, per service. The table name is checked above and cannot carry anything but an identifier.
  const sql = `SELECT service.description AS service, currency, SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS cost
               FROM \`${table}\` WHERE usage_start_time >= @from AND usage_start_time < @to GROUP BY service, currency ORDER BY cost DESC`;
  const res = await f(`https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(billingProject)}/queries`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ query: sql, useLegacySql: false, location: env.GCP_BILLING_LOCATION || undefined, queryParameters: [
      { name: 'from', parameterType: { type: 'TIMESTAMP' }, parameterValue: { value: opts.from.toISOString() } },
      { name: 'to', parameterType: { type: 'TIMESTAMP' }, parameterValue: { value: opts.to.toISOString() } },
    ] }),
  });
  if (!res.ok) return { enabled: false, reason: `BigQuery refused the query (${res.status}). Check the service account's BigQuery roles and GCP_BILLING_TABLE.` };
  const body = await res.json() as { jobComplete?: boolean; rows?: Array<{ f: Array<{ v: string | null }> }> };
  if (body.jobComplete === false) return { enabled: false, reason: 'BigQuery is still working on it. Reload in a moment.' };
  const byService: ServiceCost[] = (body.rows ?? []).map((r) => ({ service: r.f[0]!.v ?? 'Other', currency: r.f[1]!.v ?? '', cost: Math.round(Number(r.f[2]!.v ?? 0) * 100) / 100 }));
  const currencies = [...new Set(byService.map((s) => s.currency))];
  const currency = currencies.length === 1 ? currencies[0]! : null;
  // Several currencies cannot be added or split honestly: show the lines, allocate nothing.
  const total = currency ? Math.round(byService.reduce((n, s) => n + s.cost, 0) * 100) / 100 : 0;
  const dirs = (await db.query(`SELECT tenant_id, coalesce(name, tenant_id::text) AS name FROM tenant_directory WHERE status <> 'purged'`)).rows as Array<{ tenant_id: string; name: string }>;
  const counts = [];
  for (const d of dirs) {
    const n = await withTenant(db, d.tenant_id, async (tx) => Number((await tx.query(`SELECT count(*)::int AS n FROM usage_request WHERE counted AND at >= $1 AND at < $2`, [opts.from, opts.to])).rows[0]?.n ?? 0));
    counts.push({ tenantId: d.tenant_id, company: d.name, requests: n });
  }
  return { enabled: true, from: opts.from.toISOString(), to: opts.to.toISOString(), currency, total, byService, allocation: currency ? allocateByRequests(total, counts) : [], note: NOTE };
}
