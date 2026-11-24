import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can, visibleDepartments } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit, countByTab, dbEntitlements, entitledTasks, pickOwner, sortTasks, type ModuleName, type TaskItem, codify } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { STAGES } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Platform } from '../../common/module.guard.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { parse } from '../../common/http.ts';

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

  /** The latest things that happened on jobs and bookings, for the Recent activity panel of the Tasks screen. Read as the person: row-level security hides what they may not see. */
  @Need('shipment.view')
  @Get('tasks/activity')
  activity(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT at, summary, href FROM (
         SELECT e.created_at AS at, e.summary, '/jobs/' || j.id AS href FROM job_event e JOIN job j ON j.id = e.job_id
         UNION ALL
         SELECT e.at, e.summary, '/bookings/' || b.id FROM booking_event e JOIN booking b ON b.id = e.booking_id
       ) x ORDER BY at DESC LIMIT 12`)).rows);
  }

  /**
   * Reassign a task to another active person. The default owner (see pickOwner) stays until someone does this; reassigning a problem, a review
   * item or a mail item stores the choice, a job takes it as its assignee. Only people who may manage assignments (Owner, Manager, Operations,
   * team members), and only on tasks they can see.
   */
  @Need('assignment.manage')
  @Post('tasks/:id/assign')
  @HttpCode(200)
  async assign(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.principal, 'assignment.manage')) {
      await recordDenial(this.deps, req, 'assignment.manage', { reason: 'task_assign' });
      throw new BadRequestException('Your role cannot reassign tasks.');
    }
    const b = parse(Assign, body);
    const m = /^(finding|review|triage|job):([0-9a-f-]{36})$/i.exec(id);
    if (!m) throw new NotFoundException();
    const table = { finding: 'finding', review: 'review_task', triage: 'inbound_triage', job: 'job' }[m[1]!.toLowerCase() as 'finding'];
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const who = (await tx.query(`SELECT display_name FROM app_user WHERE id = $1 AND status = 'active'`, [b.user_id])).rows[0];
      if (!who) throw new BadRequestException('That person is not an active member of your team.');
      const r = await tx.query(`UPDATE ${table} SET assignee_user_id = $2 WHERE id = $1`, [m[2], b.user_id]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(tx, { actor: req.actor, action: 'task.reassigned', entity: m[1]!.toLowerCase(), entityId: m[2]!, data: { to: b.user_id } });
      return { id, owner: { user_id: b.user_id, name: who.display_name, explicit: true } };
    });
  }

  /** Sets the person responsible for a shipment file: the default owner of its problems and review items. */
  @Need('assignment.manage')
  @Post('shipments/:id/ops-owner')
  @HttpCode(200)
  async opsOwner(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.principal, 'assignment.manage')) throw new BadRequestException('Your role cannot do this.');
    const b = parse(Assign, body);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active'`, [b.user_id])).rows[0]) throw new BadRequestException('That person is not an active member of your team.');
      const r = await tx.query(`UPDATE shipment SET ops_owner_user_id = $2 WHERE id = $1`, [id, b.user_id]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(tx, { actor: req.actor, action: 'shipment.ops_owner_set', entity: 'shipment', entityId: id, data: { to: b.user_id } });
      return { ok: true };
    });
  }
}

const Assign = z.object({ user_id: z.string().uuid() }).strict();


/** The person's tasks across the modules the company has. Shared by the task list and the module home pages. Every task has an owner. */
export async function loadTasks(deps: Deps, req: AuthedRequest) {
  const now = deps.now();
  const s = req.session;
  const depts = s ? visibleDepartments({ role: s.role, functions: s.functions }) : [];
  const { modules, items } = await withTenant(deps.db, req.tenantId, async (tx) => {
    const modules = await dbEntitlements(tx, deps.now).all();
    const active = new Map((await tx.query(`SELECT id, display_name FROM app_user WHERE status = 'active'`)).rows.map((r) => [r.id as string, r.display_name as string]));
    const companyOwner = (await tx.query(`SELECT id FROM app_user WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id as string | undefined;
    const ownerOf = (...c: Array<string | null | undefined>) => pickOwner([...c, companyOwner], active) ?? { user_id: companyOwner ?? '', name: 'Owner', explicit: false };
    // The shipment's own candidates, in order: its operations owner, the assignee of a job on it, its first active participant.
    const SHIP_CANDS = `s.ops_owner_user_id AS ops_owner,
      (SELECT j.assignee_user_id FROM job j WHERE j.shipment_id = s.id AND j.assignee_user_id IS NOT NULL ORDER BY j.updated_at DESC LIMIT 1) AS job_assignee,
      (SELECT p.user_id FROM shipment_participant p WHERE p.shipment_id = s.id AND p.removed_at IS NULL ORDER BY p.added_at LIMIT 1) AS first_participant`;
    const items: TaskItem[] = [];
    if (modules.includes('documents')) {
      for (const f of (await tx.query(
        `SELECT f.id, f.title, f.detail, f.deadline_at, f.opened_at AS created_at, f.assignee_user_id AS assignee, s.id AS shipment_id, s.reference, s.origin_country, s.destination_country, ${SHIP_CANDS},
                EXISTS (SELECT 1 FROM outbound_message o WHERE o.finding_id = f.id AND o.status = 'sent') AS chased
         FROM finding f JOIN shipment s ON s.id = f.shipment_id
         WHERE f.state = 'open' AND f.mode = 'live' AND NOT s.is_retrospective AND s.archived_at IS NULL`)).rows) {
        items.push({ id: `finding:${f.id}`, source: 'finding', module: 'documents', tab: f.chased ? 'waiting' : 'needs_you', reference: f.reference, client: null, title: f.title,
          explanation: f.chased ? 'A message was sent. No reply yet.' : String(f.detail ?? '').slice(0, 240), route: route(f.origin_country, f.destination_country),
          owner: ownerOf(f.assignee, f.ops_owner, f.job_assignee, f.first_participant),
          since: new Date(f.created_at).toISOString(), deadline: f.deadline_at ? new Date(f.deadline_at).toISOString() : null, href: `/shipments/${f.shipment_id}` });
      }
      for (const r of (await tx.query(
        `SELECT t.id, t.created_at, t.assignee_user_id AS assignee, d.id AS document_id, s.reference, s.origin_country, s.destination_country, ${SHIP_CANDS}
         FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id WHERE t.state = 'open' AND s.archived_at IS NULL`)).rows) {
        items.push({ id: `review:${r.id}`, source: 'review', module: 'documents', tab: 'needs_you', reference: r.reference, client: null, title: 'Check extracted data',
          explanation: 'Some values on this document need a person to confirm them.', route: route(r.origin_country, r.destination_country),
          owner: ownerOf(r.assignee, r.ops_owner, r.job_assignee, r.first_participant),
          since: new Date(r.created_at).toISOString(), deadline: null, href: `/review/${r.document_id}` });
      }
    }
    if (modules.includes('inbox')) {
      for (const m of (await tx.query(
        `SELECT t.id, t.kind, t.summary, t.from_addr, t.subject, t.reason, t.created_at, t.assignee_user_id AS assignee, (SELECT mb.user_id FROM mailbox mb WHERE mb.id::text = t.data->>'mailbox_id') AS mailbox_user
         FROM inbound_triage t WHERE t.status = 'open'`)).rows) {
        items.push({ id: `triage:${m.id}`, source: 'triage', module: 'inbox', tab: 'needs_you', reference: m.subject ?? 'Mail', client: m.from_addr,
          title: m.kind === 'inbox' ? String(m.summary ?? 'Mail for a person') : m.kind === 'unreadable' ? 'Read this mail yourself' : m.kind === 'forwarded' ? 'Check a forwarded mail' : 'New request or a change to one', explanation: String(m.reason).slice(0, 240),
          route: null, owner: ownerOf(m.assignee, m.mailbox_user), since: new Date(m.created_at).toISOString(), deadline: null, href: m.kind === 'inbox' ? '/inbox' : '/jobs' });
      }
    }
    const jobModules = depts.filter((d) => modules.includes(DEPT_MODULE[d]!));
    if (jobModules.length) {
      for (const j of (await tx.query(
        `SELECT j.id, j.reference, j.customer_name, j.stage, j.current_department, j.origin_port, j.destination_port, j.assignee_user_id, j.created_by, j.created_at, j.updated_at, j.details,
                EXISTS (SELECT 1 FROM job_message m WHERE m.job_id = j.id AND m.status = 'draft') AS has_draft,
                EXISTS (SELECT 1 FROM job_message m WHERE m.job_id = j.id AND m.status = 'sent' AND m.replied_at IS NULL) AS awaiting_reply
         FROM job j WHERE j.status = 'open' AND j.current_department = ANY($1)`, [jobModules])).rows) {
        const paused = !!(j.details as Record<string, unknown> | null)?.paused;
        // The stage as people know it ("Preparing declaration"), not its code (declaration_prep).
        const stage = STAGES[j.current_department as keyof typeof STAGES]?.find((x) => x.key === j.stage)?.label ?? j.stage;
        const tab = j.has_draft ? 'ready' : j.awaiting_reply || paused ? 'waiting' : 'needs_you';
        const creator = /^user:([0-9a-f-]{36})$/i.exec(String(j.created_by))?.[1];
        items.push({ id: `job:${j.id}`, source: 'job', module: DEPT_MODULE[j.current_department]!, tab, reference: j.reference, client: j.customer_name,
          title: tab === 'ready' ? 'A message is ready to send' : tab === 'waiting' ? 'Waiting for a reply' : `Next step: ${stage}`,
          explanation: tab === 'ready' ? 'A draft is written. Read it, then send it yourself.' : tab === 'waiting' ? 'Nothing to do until they answer.' : 'This job is in your department.',
          route: route(j.origin_port, j.destination_port), owner: ownerOf(j.assignee_user_id, creator),
          since: new Date(j.updated_at ?? j.created_at).toISOString(), deadline: null, href: `/jobs/${j.id}` });
      }
    }
    // Tasks made for this person (a difference on a supplier invoice, something Alex was asked to remember): theirs only.
    if (s) {
      const firstModule = (modules.includes('invoices') ? 'invoices' : modules[0]) as ModuleName | undefined;
      for (const t of (await tx.query(`SELECT id, title, detail, due_on, link, created_at FROM user_task WHERE user_id = $1 AND status = 'open'`, [s.userId])).rows) {
        if (!firstModule) break;
        items.push({ id: `task:${t.id}`, source: 'task', module: String(t.link ?? '').startsWith('/invoices') && modules.includes('invoices') ? 'invoices' : firstModule, tab: 'needs_you', reference: 'Task', client: null, title: t.title, explanation: String(t.detail ?? '').slice(0, 240), route: null,
          owner: { user_id: s.userId, name: active.get(s.userId) ?? 'You', explicit: true }, since: new Date(t.created_at).toISOString(), deadline: t.due_on ? new Date(`${t.due_on.toISOString?.().slice(0, 10) ?? String(t.due_on).slice(0, 10)}T12:00:00Z`).toISOString() : null, href: t.link ?? '/tasks' });
      }
    }
    return { modules, items };
  });
  const tasks = sortTasks(entitledTasks(items, modules), now);
  // The templates the title and explanation were composed from, so the web can show them in the reader's language (D-63).
  const coded = tasks.map((t) => { const a = codify(t.title), b = codify(t.explanation); return { ...t, ...(a ? { title_code: a.code, title_params: a.params } : {}), ...(b ? { explanation_code: b.code, explanation_params: b.params } : {}) }; });
  return { counts: countByTab(tasks), tasks: coded };
}
