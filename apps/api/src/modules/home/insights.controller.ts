import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import { dbEntitlements } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { insight, REPORTS, WorkflowError, type ReportKey } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Platform } from '../../common/module.guard.ts';
import { mayViewMargin } from '../../common/margin.ts';
import { workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { loadTasks } from '../tasks/tasks.controller.ts';

/** Who may open which report. Margin is stricter still (margin.view, checked in the report itself). */
export async function mayOpenReport(deps: Deps, req: AuthedRequest, key: ReportKey): Promise<boolean> {
  const s = req.session;
  if (!s) return false;
  const admin = ['owner', 'manager'].includes(s.role);
  const sales = s.functions.includes('sales') || ['sales_manager', 'sales_coordinator'].includes(s.role);
  switch (key) {
    case 'jobs': return true;
    case 'quotes': return admin || sales || ['finance', 'viewer'].includes(s.role);
    case 'inbox': return admin || sales || s.functions.includes('operations');
    case 'documents': return true;
    case 'automation': return admin;
    case 'accounts': return admin || s.functions.includes('accounts') || s.role === 'finance';
    case 'margin': return mayViewMargin(deps, req);
  }
}

/** Insights (Phase 8): one report per module, from what the person may already see. See module-workflow/src/phase8/insights.ts for what each figure counts. */
@Platform()
@Controller()
export class InsightsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('job.view')
  @Get('insights')
  async index(@Req() req: AuthedRequest) {
    const modules = await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).all());
    const needs: Partial<Record<ReportKey, string>> = { quotes: 'quotes', inbox: 'inbox', accounts: 'invoices', margin: 'quotes', documents: 'documents' };
    const mine: string[] = [];
    if (modules.includes('insights')) for (const k of REPORTS) if (await mayOpenReport(this.deps, req, k) && (!needs[k] || modules.includes(needs[k]! as never))) mine.push(k);
    return { reports: mine };
  }

  /**
   * The Insights dashboard for the Owner and Managers: key figures now with the change since last week, six weeks of trend, and the rankings of the last 30 days. Everything is
   * counted from the records the person may see; each figure's meaning is in `definitions`. Declared before `insights/:report` so "overview" is not read as a report name.
   */
  @Need('job.view')
  @Get('insights/overview')
  async overview(@Req() req: AuthedRequest) {
    if (!['owner', 'manager'].includes(req.session?.role ?? '')) throw new ForbiddenException('Only an Owner or Manager opens the dashboard.');
    if (!(await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has('insights')))) throw new NotFoundException('Not found.');
    const now = this.deps.now();
    const monday = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };
    const thisWeek = monday(now);
    const weeks = Array.from({ length: 6 }, (_, i) => { const d = new Date(thisWeek); d.setUTCDate(d.getUTCDate() - 7 * (5 - i)); return d; });
    const key = (d: Date) => d.toISOString().slice(0, 10);
    const isoWeek = (d: Date) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7); };
    const from = weeks[0]!;
    const month = new Date(now.getTime() - 30 * 86_400_000);
    const series = (rows: Array<{ w: string; v: number | string | null }>) => weeks.map((w) => { const r = rows.find((x) => x.w === key(w)); return { week: isoWeek(w), value: r && r.v != null ? Number(r.v) : null }; });
    const data = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const wk = (col: string) => `to_char(date_trunc('week', ${col} AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`;
      const q = async (sql: string, args: unknown[] = []) => (await tx.query(sql, args)).rows;
      const jobs = await q(`SELECT ${wk('created_at')} AS w, count(*)::int AS v FROM job WHERE created_at >= $1 GROUP BY 1`, [from]);
      const bookings = await q(`SELECT ${wk('created_at')} AS w, count(*)::int AS v FROM booking WHERE status <> 'cancelled' AND created_at >= $1 GROUP BY 1`, [from]);
      const quoteHours = await q(`SELECT ${wk('q.created_at')} AS w, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (q.created_at - j.created_at)) / 3600) AS v
                                  FROM customer_quote q JOIN job j ON j.id = q.job_id WHERE q.status IN ('sent', 'accepted') AND q.created_at >= $1 AND q.created_at >= j.created_at GROUP BY 1`, [from]);
      const booked = await q(`SELECT ${wk('pushed_at')} AS w, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (pushed_at - created_at)) / 3600) AS v FROM booking WHERE pushed_at IS NOT NULL AND status <> 'cancelled' AND pushed_at >= $1 GROUP BY 1`, [from]);
      const toCustoms = await q(`SELECT ${wk('created_at')} AS w, count(*)::int AS v FROM job_handoff WHERE to_department = 'customs' AND created_at >= $1 GROUP BY 1`, [from]);
      const drafts = await q(`SELECT ${wk('created_at')} AS w, count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'cancelled')::int AS discarded FROM job_message WHERE created_by LIKE 'service:%' AND created_at >= $1 GROUP BY 1`, [from]);
      const used = drafts.map((r) => ({ w: r.w as string, v: r.sent + r.discarded > 0 ? Math.round((100 * r.sent) / (r.sent + r.discarded)) : null }));
      const one = async (sql: string, args: unknown[] = []) => (await q(sql, args))[0] ?? {};
      const open = await one(`SELECT count(*)::int AS n, count(*) FILTER (WHERE updated_at < now() - interval '7 days')::int AS idle FROM job WHERE status = 'open'`);
      const quoteStats = await one(`SELECT count(*) FILTER (WHERE status = 'accepted')::int AS accepted, count(*) FILTER (WHERE status IN ('accepted', 'rejected', 'expired'))::int AS decided FROM customer_quote`);
      const flow = await one(`SELECT (SELECT count(*)::int FROM port_event WHERE received_at >= $1) AS changes,
                                     (SELECT count(*)::int FROM booking b WHERE b.status <> 'cancelled' AND b.shipment_id IS NOT NULL AND (SELECT kind FROM shipment_milestone m WHERE m.shipment_id = b.shipment_id ORDER BY occurred_at DESC LIMIT 1) IN ('departed', 'transshipment', 'transshipment_discharged', 'transshipment_loaded', 'hub_departed', 'unrecognised_discharge', 'border_crossed')) AS in_transit,
                                     (SELECT count(*)::int FROM customs_declaration WHERE created_at >= $2) AS declarations_week,
                                     (SELECT count(*)::int FROM booking WHERE missing_message->>'asked_at' IS NOT NULL AND (missing_message->>'asked_at')::timestamptz >= $2) AS asked_week`, [month, thisWeek]);
      const rank = async (expr: string, where: string, limit = 6) => q(`SELECT ${expr} AS label, count(*)::int AS n FROM job WHERE ${where} AND created_at >= $1 GROUP BY 1 HAVING ${expr} IS NOT NULL ORDER BY n DESC, label LIMIT ${limit}`, [month]);
      const modes = await rank('mode', 'mode IS NOT NULL', 5);
      const origins = await rank('origin_country', 'origin_country IS NOT NULL');
      const customers = await rank('customer_name', 'customer_name IS NOT NULL', 5);
      const departments = await q(`SELECT current_department AS label, count(*)::int AS n FROM job WHERE status = 'open' GROUP BY 1 ORDER BY n DESC`);
      const asks = await q(`SELECT m->>'label' AS label, count(*)::int AS n FROM booking b, jsonb_array_elements(b.missing) m WHERE b.created_at >= $1 AND m->>'who' = 'client' AND m->>'label' IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 5`, [month]);
      const activity = await q(`SELECT at, summary, href FROM (SELECT e.created_at AS at, e.summary, '/jobs/' || j.id AS href FROM job_event e JOIN job j ON j.id = e.job_id UNION ALL SELECT e.at, e.summary, '/bookings/' || b.id FROM booking_event e JOIN booking b ON b.id = e.booking_id) x ORDER BY at DESC LIMIT 8`);
      return { jobs, bookings, quoteHours, booked, toCustoms, used, open, quoteStats, flow, modes, origins, customers, departments, asks, activity };
    });
    const tasks = (await loadTasks(this.deps, req)).tasks as Array<{ title: string; title_code?: string; title_params?: Record<string, string> }>;
    // A task's title is composed from a template and its values; count by the template so the screen can show it in the reader's language.
    const byTitle = new Map<string, { label: string; code: string | null; params: Record<string, string> | null; n: number }>();
    for (const t of tasks) { const k = t.title_code ?? t.title; const e = byTitle.get(k); if (e) e.n++; else byTitle.set(k, { label: t.title, code: t.title_code ?? null, params: t.title_params ?? null, n: 1 }); }
    const commonTasks = [...byTitle.values()].sort((a, b) => b.n - a.n).slice(0, 5);
    const jobsS = series(data.jobs), bookingsS = series(data.bookings), quoteS = series(data.quoteHours), bookedS = series(data.booked), customsS = series(data.toCustoms), usedS = series(data.used);
    const last = (s: Array<{ value: number | null }>) => s[5]!.value, prev = (s: Array<{ value: number | null }>) => s[4]!.value;
    const latest = (s: Array<{ value: number | null }>) => [...s].reverse().find((x) => x.value != null)?.value ?? null;
    const delta = (s: Array<{ value: number | null }>) => (last(s) != null && prev(s) != null ? Math.round((last(s)! - prev(s)!) * 10) / 10 : null);
    const median = (s: Array<{ value: number | null }>) => { const v = s.map((x) => x.value).filter((x): x is number => x != null).sort((a, b) => a - b); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2) : null; };
    const qs = data.quoteStats as { accepted: number; decided: number }, fl = data.flow as { changes: number; in_transit: number; declarations_week: number; asked_week: number }, op = data.open as { n: number; idle: number };
    return {
      headline: {
        draftsUsed: { value: latest(usedS), delta: delta(usedS) },
        timeToQuote: { value: median(quoteS), delta: delta(quoteS) },
        openJobs: { value: op.n, idle: op.idle },
        newJobs: { value: last(jobsS) ?? 0, delta: last(jobsS) != null || prev(jobsS) != null ? (last(jobsS) ?? 0) - (prev(jobsS) ?? 0) : null },
      },
      quotes: { requestsWeek: last(jobsS) ?? 0, acceptedPct: qs.decided ? Math.round((100 * qs.accepted) / qs.decided) : null, timeToQuote: median(quoteS), trend: quoteS },
      bookings: { newWeek: last(bookingsS) ?? 0, changes: fl.changes, inTransit: fl.in_transit, trend: bookingsS },
      customs: { declarationsWeek: fl.declarations_week, handedWeek: last(customsS) ?? 0, askedWeek: fl.asked_week, trend: customsS },
      booked: { median: median(bookedS), trend: bookedS },
      drafts: { trend: usedS },
      rankings: { modes: data.modes, origins: data.origins, departments: data.departments, customers: data.customers, asks: data.asks },
      commonTasks, activity: data.activity,
      weeks: weeks.map(isoWeek),
      definitions: {
        draftsUsed: 'drafts the automation wrote that a person then sent, over those sent or discarded; an edit before sending is not tracked',
        timeToQuote: 'hours from the request to the customer quotation, median of the quotations made in the week',
        newJobs: 'jobs created this week (Monday to now), against last week',
        booked: 'hours from the booking being made to it being booked, median per week',
        window: 'rankings count the last 30 days',
      },
    };
  }

  @Need('job.view')
  @Get('insights/:report')
  async report(@Req() req: AuthedRequest, @Param('report') report: string, @Query('month') month?: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!(REPORTS as readonly string[]).includes(report)) throw new NotFoundException('Not found.');
    const key = report as ReportKey;
    if (!(await mayOpenReport(this.deps, req, key))) { await recordDenial(this.deps, req, 'job.view', { reason: 'insight', report }); throw key === 'margin' ? new NotFoundException('Not found.') : new ForbiddenException('This report is not for your role.'); }
    const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const mayMargin = await mayViewMargin(this.deps, req);
    if (!(await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has('insights')))) throw new NotFoundException('Not found.');
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => insight(tx, key, { actor: workflowActor(req), now: this.deps.now(), mayMargin, modules: await dbEntitlements(tx, this.deps.now).all(), month: month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined, from: day(from), to: day(to) }));
    } catch (e) { if (e instanceof WorkflowError && e.code === 'not_found') throw new NotFoundException('Not found.'); return workflowHttpError(e); }
  }
}
