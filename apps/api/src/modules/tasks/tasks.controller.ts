import { Controller, Get, Inject, Req } from '@nestjs/common';
import { visibleDepartments } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { countByTab, dbEntitlements, entitledTasks, sortTasks, type ModuleName, type TaskItem } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Platform } from '../../common/module.guard.ts';
import { Need } from '../../common/permission.guard.ts';

const DEPT_MODULE: Record<string, ModuleName> = { sales: 'quotes', documentation: 'documents', operations: 'documents', customs: 'customs', transport: 'bookings', accounts: 'invoices' };
const route = (o: string | null, d: string | null) => (o || d ? { origin: o, destination: d } : null);

/**
 * One list across modules: problems and review items on shipment files (Documents), mail a person must look at (Inbox), and jobs
 * (Sales, Operations, Customs, Transport, Accounts). Nothing is stored here; each row belongs to the module that owns it. The
 * database applies the person's shipment visibility, and a module the company lacks contributes nothing.
 */
@Platform()
@Controller()
export class TasksController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('shipment.view')
  @Get('tasks')
  tasks(@Req() req: AuthedRequest) { return loadTasks(this.deps, req); }
}

/** The person's tasks across the modules the company has. Shared by the task list and the module home pages. */
export async function loadTasks(deps: Deps, req: AuthedRequest) {
  {
    const now = deps.now();
    const s = req.session;
    const depts = s ? visibleDepartments({ role: s.role, functions: s.functions }) : [];
    const { modules, items } = await withTenant(deps.db, req.tenantId, async (tx) => {
      const modules = await dbEntitlements(tx, deps.now).all();
      const items: TaskItem[] = [];
      if (modules.includes('documents')) {
        for (const f of (await tx.query(
          `SELECT f.id, f.title, f.detail, f.deadline_at, f.opened_at AS created_at, s.id AS shipment_id, s.reference, s.origin_country, s.destination_country,
                  EXISTS (SELECT 1 FROM outbound_message o WHERE o.finding_id = f.id AND o.status = 'sent') AS chased
           FROM finding f JOIN shipment s ON s.id = f.shipment_id
           WHERE f.state = 'open' AND f.mode = 'live' AND NOT s.is_retrospective AND s.archived_at IS NULL`)).rows) {
          items.push({ id: `finding:${f.id}`, source: 'finding', module: 'documents', tab: f.chased ? 'waiting' : 'needs_you', reference: f.reference, client: null, title: f.title,
            explanation: f.chased ? 'A message was sent. No reply yet.' : String(f.detail ?? '').slice(0, 240), route: route(f.origin_country, f.destination_country), owner: null,
            since: new Date(f.created_at).toISOString(), deadline: f.deadline_at ? new Date(f.deadline_at).toISOString() : null, href: `/shipments/${f.shipment_id}` });
        }
        for (const r of (await tx.query(
          `SELECT t.id, t.created_at, d.id AS document_id, s.reference, s.origin_country, s.destination_country
           FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id WHERE t.state = 'open' AND s.archived_at IS NULL`)).rows) {
          items.push({ id: `review:${r.id}`, source: 'review', module: 'documents', tab: 'needs_you', reference: r.reference, client: null, title: 'Check extracted data',
            explanation: 'Some values on this document need a person to confirm them.', route: route(r.origin_country, r.destination_country), owner: null,
            since: new Date(r.created_at).toISOString(), deadline: null, href: `/review/${r.document_id}` });
        }
      }
      if (modules.includes('inbox')) {
        for (const m of (await tx.query(`SELECT id, kind, from_addr, subject, reason, created_at, job_id FROM inbound_triage WHERE status = 'open'`)).rows) {
          items.push({ id: `triage:${m.id}`, source: 'triage', module: 'inbox', tab: 'needs_you', reference: m.subject ?? 'Mail', client: m.from_addr,
            title: m.kind === 'unreadable' ? 'Read this mail yourself' : m.kind === 'forwarded' ? 'Check a forwarded mail' : 'New request or a change to one', explanation: String(m.reason).slice(0, 240),
            route: null, owner: null, since: new Date(m.created_at).toISOString(), deadline: null, href: '/jobs' });
        }
      }
      const jobModules = depts.filter((d) => modules.includes(DEPT_MODULE[d]!));
      if (jobModules.length) {
        for (const j of (await tx.query(
          `SELECT j.id, j.reference, j.customer_name, j.stage, j.current_department, j.origin_port, j.destination_port, j.assignee_user_id, j.created_at, j.updated_at, j.details, (SELECT u.display_name FROM app_user u WHERE u.id = j.assignee_user_id) AS assignee_name,
                  EXISTS (SELECT 1 FROM job_message m WHERE m.job_id = j.id AND m.status = 'draft') AS has_draft,
                  EXISTS (SELECT 1 FROM job_message m WHERE m.job_id = j.id AND m.status = 'sent' AND m.replied_at IS NULL) AS awaiting_reply
           FROM job j WHERE j.status = 'open' AND j.current_department = ANY($1)`, [jobModules])).rows) {
          const paused = !!(j.details as Record<string, unknown> | null)?.paused;
          const tab = j.has_draft ? 'ready' : j.awaiting_reply || paused ? 'waiting' : 'needs_you';
          items.push({ id: `job:${j.id}`, source: 'job', module: DEPT_MODULE[j.current_department]!, tab, reference: j.reference, client: j.customer_name,
            title: tab === 'ready' ? 'A message is ready to send' : tab === 'waiting' ? 'Waiting for a reply' : `Next step: ${j.stage}`,
            explanation: tab === 'ready' ? 'A draft is written. Read it, then send it yourself.' : tab === 'waiting' ? 'Nothing to do until they answer.' : 'This job is in your department.',
            route: route(j.origin_port, j.destination_port), owner: j.assignee_user_id ? { user_id: j.assignee_user_id, name: j.assignee_name ?? null } : { user_id: null, name: null },
            since: new Date(j.updated_at ?? j.created_at).toISOString(), deadline: null, href: `/jobs/${j.id}` });
        }
      }
      return { modules, items };
    });
    const tasks = sortTasks(entitledTasks(items, modules), now);
    return { counts: countByTab(tasks), tasks };
  }
}
