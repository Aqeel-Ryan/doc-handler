import { withTenant, type Db } from '@marsa/db';

/**
 * What is happening on the platform right now, per company, for the owner's console. Counts and times only: no job, mail or person is named (a trial company's contents are not the operator's to see).
 * Read through each company's own tenant transaction, as every other cross-company report is. Every query ALSO names the company (tenant_id = app_current_tenant()): auth_session is read by token before a company is known, so it is not protected by row-level security, and without the filter its counts would be the whole platform's, shown against every company.
 */
export interface CompanyActivity {
  tenantId: string; name: string | null; status: string;
  /** People with a live session that did something in the last 15 minutes. */
  activeNow: number;
  lastSeenAt: string | null;
  jobsCreated24h: number; jobsOpen: number;
  requests24h: number; held24h: number;
  mailboxes: number; mailboxesWithProblems: number;
}
export interface PlatformActivity { at: string; windowMinutes: number; totals: { companies: number; activeNow: number; jobsCreated24h: number; requests24h: number; held24h: number; mailboxesWithProblems: number }; companies: CompanyActivity[] }

const ACTIVE_MINUTES = 15;

export async function platformActivity(db: Db, now: Date): Promise<PlatformActivity> {
  const dirs = (await db.query(`SELECT tenant_id, name, status FROM tenant_directory WHERE status <> 'purged' ORDER BY created_at DESC`)).rows as Array<{ tenant_id: string; name: string | null; status: string }>;
  const since15 = new Date(now.getTime() - ACTIVE_MINUTES * 60_000), since24h = new Date(now.getTime() - 86_400_000);
  const companies: CompanyActivity[] = [];
  for (const d of dirs) {
    const a = await withTenant(db, d.tenant_id, async (tx) => {
      const one = async (sql: string, args: unknown[] = []) => (await tx.query(sql, args)).rows[0] as Record<string, unknown>;
      const s = await one(`SELECT count(DISTINCT user_id) FILTER (WHERE last_seen_at >= $1)::int AS active, max(last_seen_at) AS last_seen FROM auth_session WHERE tenant_id = app_current_tenant() AND revoked_at IS NULL AND expires_at > $2`, [since15, now]);
      const j = await one(`SELECT count(*) FILTER (WHERE created_at >= $1)::int AS created, count(*) FILTER (WHERE status = 'open')::int AS open FROM job WHERE tenant_id = app_current_tenant()`, [since24h]);
      const r = await one(`SELECT count(*) FILTER (WHERE counted)::int AS counted, count(*) FILTER (WHERE NOT counted AND reason IN ('held_over_quota', 'trial_ended', 'plan_cancelled'))::int AS held FROM usage_request WHERE tenant_id = app_current_tenant() AND at >= $1`, [since24h]);
      const m = await one(`SELECT count(*)::int AS n, count(*) FILTER (WHERE status <> 'connected' OR failures > 0)::int AS problems FROM mailbox WHERE tenant_id = app_current_tenant()`);
      return { s, j, r, m };
    });
    companies.push({
      tenantId: d.tenant_id, name: d.name, status: d.status,
      activeNow: Number(a.s.active ?? 0), lastSeenAt: a.s.last_seen ? new Date(a.s.last_seen as string).toISOString() : null,
      jobsCreated24h: Number(a.j.created ?? 0), jobsOpen: Number(a.j.open ?? 0),
      requests24h: Number(a.r.counted ?? 0), held24h: Number(a.r.held ?? 0),
      mailboxes: Number(a.m.n ?? 0), mailboxesWithProblems: Number(a.m.problems ?? 0),
    });
  }
  companies.sort((x, y) => y.activeNow - x.activeNow || (y.lastSeenAt ?? '').localeCompare(x.lastSeenAt ?? ''));
  const sum = (f: (c: CompanyActivity) => number) => companies.reduce((n, c) => n + f(c), 0);
  return {
    at: now.toISOString(), windowMinutes: ACTIVE_MINUTES,
    totals: { companies: companies.length, activeNow: sum((c) => c.activeNow), jobsCreated24h: sum((c) => c.jobsCreated24h), requests24h: sum((c) => c.requests24h), held24h: sum((c) => c.held24h), mailboxesWithProblems: sum((c) => c.mailboxesWithProblems) },
    companies,
  };
}
