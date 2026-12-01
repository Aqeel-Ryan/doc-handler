import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import { dbEntitlements, MODULE_LABEL, MODULES, type ModuleName } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { recordDenial, Need } from '../../common/permission.guard.ts';
import { Core } from '../../common/module.guard.ts';
import { clocksOf, clearanceTimeline } from '@marsa/module-workflow';
import { loadTasks } from './tasks.controller.ts';

interface Kpi { label: string; value: number; href?: string }
interface Action { label: string; href: string; primary?: boolean }

const ACTIONS: Record<ModuleName, Action[]> = {
  sales: [{ label: 'New enquiry', href: '/jobs/new', primary: true }, { label: 'Freight partners', href: '/partners' }, { label: 'Rate sheets', href: '/rates' }],
  ops_docs: [{ label: 'Add a shipment', href: '/shipments/new', primary: true }, { label: 'Review', href: '/review' }, { label: 'Bookings', href: '/bookings' }, { label: 'Live tracking', href: '/tracking' }, { label: 'All shipment files', href: '/shipments' }],
  customs: [{ label: 'Jobs in Customs', href: '/jobs', primary: true }, { label: 'Destination tariff', href: '/tariff' }],
  transport: [{ label: 'Jobs in Transport', href: '/jobs', primary: true }, { label: 'Hauliers', href: '/hauliers' }],
  accounts: [{ label: 'Receivables', href: '/receivables', primary: true }, { label: 'Jobs in Accounts', href: '/jobs' }],
};

const count = async (tx: { query: (q: string) => Promise<{ rows: Array<{ n: unknown }> }> }, sql: string) => Number((await tx.query(sql)).rows[0]?.n ?? 0);

/** One home page per module: its own numbers, its queue and its main actions. Only for a module the company has. */
@Core()
@Controller()
export class ModuleHomeController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('shipment.view')
  @Get('modules/:code/home')
  async home(@Req() req: AuthedRequest, @Param('code') code: string) {
    if (!(MODULES as readonly string[]).includes(code)) throw new NotFoundException();
    const module = code as ModuleName;
    const on = await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has(module));
    if (!on) {
      await recordDenial(this.deps, req, `module.${module}`, { reason: 'module_not_licensed' });
      throw new ForbiddenException('This is not part of your plan.');
    }
    const { tasks } = await loadTasks(this.deps, req);
    // Document review and Inbox rows are Core; the Operations and Documentation home carries them.
    const mine = tasks.filter((t) => t.module === module || (module === 'ops_docs' && t.module === 'core' && ['finding', 'review', 'triage'].includes(t.source)));
    const kpis = await withTenant(this.deps.db, req.tenantId, async (tx): Promise<Kpi[]> => {
      switch (module) {
        case 'ops_docs': return [
          { label: 'Mail waiting for a person', value: await count(tx, `SELECT count(*) AS n FROM inbound_triage WHERE status = 'open'`), href: '/inbox' },
          { label: 'Open problems', value: await count(tx, `SELECT count(*) AS n FROM finding WHERE state = 'open' AND mode = 'live'`), href: '/today' },
          { label: 'Documents to check', value: await count(tx, `SELECT count(*) AS n FROM review_task WHERE state = 'open'`), href: '/review' },
          { label: 'Shipment files', value: await count(tx, `SELECT count(*) AS n FROM shipment WHERE archived_at IS NULL AND NOT is_retrospective`), href: '/shipments' },
          { label: 'Bookings to review', value: await count(tx, `SELECT count(*) AS n FROM booking WHERE status IN ('draft', 'needs_info')`), href: '/bookings' },
          { label: 'Ready to book', value: await count(tx, `SELECT count(*) AS n FROM booking WHERE status = 'ready'`), href: '/bookings?tab=ready' },
        ];
        case 'sales': return [
          { label: 'Open enquiries and quotes', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'sales'`), href: '/jobs' },
          { label: 'Messages ready to send', value: await count(tx, `SELECT count(*) AS n FROM job_message WHERE status = 'draft'`), href: '/jobs' },
          { label: 'Sent, no reply yet', value: await count(tx, `SELECT count(*) AS n FROM job_message WHERE status = 'sent' AND replied_at IS NULL`), href: '/jobs' },
          { label: 'Quotes accepted', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'won'`) },
        ];
        case 'transport': return [
          { label: 'Jobs in Transport', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'transport'`), href: '/jobs' },
          { label: 'Haulage orders', value: await count(tx, `SELECT count(*) AS n FROM transport_order`) },
        ];
        case 'customs': return [
          { label: 'Jobs in Customs', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'customs'`), href: '/jobs' },
          { label: 'Declarations being prepared', value: await count(tx, `SELECT count(*) AS n FROM customs_declaration WHERE status IN ('draft', 'ready')`) },
          { label: 'Filed, awaiting release', value: await count(tx, `SELECT count(*) AS n FROM customs_declaration WHERE status = 'submitted'`) },
          { label: 'Held for inspection', value: await count(tx, `SELECT count(*) AS n FROM customs_declaration WHERE status = 'inspection'`) },
        ];
        case 'accounts': return [
          { label: 'Jobs in Accounts', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'accounts'`), href: '/jobs' },
          { label: 'Invoices to issue', value: await count(tx, `SELECT count(*) AS n FROM customer_invoice WHERE status = 'draft'`) },
          { label: 'Issued, not paid', value: await count(tx, `SELECT count(*) AS n FROM customer_invoice WHERE status = 'issued'`), href: '/receivables' },
        ];
        default: return [];
      }
    });
    const customs = module === 'customs' ? await withTenant(this.deps.db, req.tenantId, (tx) => customsHome(tx, this.deps.now(), req.session?.userId ?? null)) : undefined;
    return {
      module, label: MODULE_LABEL[module], kpis, customs,
      counts: { needs_you: mine.filter((t) => t.tab === 'needs_you').length, waiting: mine.filter((t) => t.tab === 'waiting').length, ready: mine.filter((t) => t.tab === 'ready').length },
      tasks: mine.slice(0, 12), actions: ACTIONS[module],
    };
  }
}

/** What a declarant opens Customs for: their declarations by status, what is due in the next 48 hours, the audit findings waiting for them, and the clearance board. */
async function customsHome(tx: Parameters<Parameters<typeof withTenant>[2]>[0], now: Date, userId: string | null) {
  const me = userId ? `user:${userId}` : null;
  const byStatus = (await tx.query(`SELECT d.status, count(*)::int AS n FROM customs_declaration d JOIN job j ON j.id = d.job_id WHERE j.status = 'open' AND ($1::text IS NULL OR j.assignee_user_id = $2 OR $1 = ANY(d.prepared_by) OR d.submitted_by = $1) GROUP BY 1`, [me, userId])).rows as Array<{ status: string; n: number }>;
  const soon = new Date(now.getTime() + 48 * 3_600_000);
  const deadlines: Array<{ reference: string; job_id: string; what: string; due: string }> = [];
  for (const r of (await tx.query(`SELECT j.id, j.reference, c.seen FROM customs_check c JOIN job j ON j.id = c.job_id WHERE c.rule_id = 'CUSTOMS.deadline.prefiling' AND c.status = 'fail' AND j.status = 'open'`)).rows) {
    const d = (r.seen as { deadline?: string }).deadline;
    if (d && new Date(d) <= soon) deadlines.push({ reference: r.reference, job_id: r.id, what: 'Pre-filing deadline', due: d });
  }
  for (const r of (await tx.query(`SELECT DISTINCT j.id, j.reference FROM job_free_time f JOIN job j ON j.id = f.job_id WHERE j.status = 'open'`)).rows) {
    for (const c of await clocksOf(tx, r.id, now)) { if (!c.last_free_day) continue; const end = new Date(`${c.last_free_day}T23:59:59Z`); if (end <= soon) deadlines.push({ reference: r.reference, job_id: r.id, what: `Free time: ${c.kind.replace('_', ' ')}`, due: end.toISOString() }); }
  }
  deadlines.sort((a, b) => a.due.localeCompare(b.due));
  const auditOpen = Number((await tx.query(`SELECT count(*) AS n FROM declaration_audit_check WHERE status = 'fail' AND decision IS NULL AND ($1::text IS NULL OR routed_to = $1)`, [me])).rows[0].n);
  // The board: jobs arriving within 7 days and cargo already in port that has not left it, the closest to running out of free time first.
  const jobs = (await tx.query(`SELECT j.id, j.reference, j.stage, j.customer_name, u.display_name AS owner FROM job j LEFT JOIN app_user u ON u.id = j.assignee_user_id
    WHERE j.status = 'open' AND j.current_department IN ('customs', 'operations', 'documentation') AND EXISTS (SELECT 1 FROM customs_declaration d WHERE d.job_id = j.id) ORDER BY j.updated_at DESC LIMIT 60`)).rows;
  const board = [];
  for (const j of jobs) {
    const t = await clearanceTimeline(tx, j.id, now);
    const eta = t.eta ? new Date(t.eta) : null;
    const gone = t.steps.find((x) => x.key === 'gate_out')?.state === 'done';
    const inWindow = eta && eta.getTime() - now.getTime() <= 7 * 86_400_000 && eta.getTime() - now.getTime() >= -14 * 86_400_000;
    if (gone || !inWindow) continue;
    const clocks = await clocksOf(tx, j.id, now);
    const counted = clocks.filter((c) => c.days_left !== null) as Array<{ days_left: number }>;
    const risk = counted.length ? Math.min(...counted.map((c) => c.days_left)) : null;
    const fail = (await tx.query(`SELECT title FROM customs_check WHERE job_id = $1 AND status = 'fail' ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END LIMIT 1`, [j.id])).rows[0]?.title as string | undefined;
    const late = t.steps.find((x) => x.state === 'late');
    const next = late ?? t.steps.find((x) => x.state === 'open' && x.due) ?? t.steps.find((x) => x.state === 'open');
    board.push({ job_id: j.id, reference: j.reference, customer: j.customer_name, stage: j.stage, eta: t.eta, free_days_left: risk, blocker: fail ?? late?.label ?? null, owner: j.owner ?? null, next_action: next?.label ?? null, next_due: next?.due ?? null });
  }
  board.sort((a, b) => (a.free_days_left ?? 9999) - (b.free_days_left ?? 9999) || String(a.eta).localeCompare(String(b.eta)));
  return { by_status: byStatus, deadlines, audit_open: auditOpen, board: board.slice(0, 30) };
}
