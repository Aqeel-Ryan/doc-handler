import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can, canRestoreDeleted, mayWorkIn, visibleDepartments, type Department } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit, countByTab, countBySegment, defaultSegment, segmentOf, dbEntitlements, entitledTasks, needsAction, pickOwner, sortTasks, type Declared, type ModuleName, type TaskItem, codify } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { STAGES } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Core } from '../../common/module.guard.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { parse } from '../../common/http.ts';
import { jobMessageView } from '../jobs/message-view.ts';
import { openConflicts, outboundView, rulesForJob, workingDaysAfter } from '@marsa/module-workflow';

const DEPT_MODULE: Record<string, ModuleName> = { sales: 'sales', documentation: 'ops_docs', operations: 'ops_docs', customs: 'customs', transport: 'transport', accounts: 'accounts' };
const ALERT_TITLE: Record<string, string> = {
  shipment_deleted: 'A shipment file was deleted', arrival_moved: 'An arrival moved', late_change: 'A late change was asked for', late_change_escalated: 'A late change needs attention', mail_handed_over: 'A mail was handed to you',
  chase_escalated: 'A customer has not answered', customs_hold: 'Customs is holding cargo', milestone: 'A milestone was recorded', sanctions_hit: 'A sanctions screening hit', bonded_due: 'A bonded period is ending',
  rate_expiring: 'A rate sheet is expiring', rule_alert: 'An alert rule fired', report_ready: 'A report is ready',
};
const DRAFT_KIND: Record<string, string> = { rfq: 'A rate request', customer_quote: 'A quotation', booking_confirmation: 'A booking confirmation', document_request: 'A request for documents', arrival_notice: 'An arrival notice', delivery_request: 'A request for delivery details', truck_request: 'A truck request', truck_booking: 'A truck booking', invoice: 'An invoice', payment_reminder: 'A payment reminder', status_update: 'A status update', questions: 'Questions for the customer' };
const route = (o: string | null, d: string | null) => (o || d ? { origin: o, destination: d } : null);

/**
 * One list across modules: problems and review items on shipment files (Documents), mail a person must look at (Inbox), and jobs
 * (Sales, Operations, Customs, Transport, Accounts). Nothing is stored here; each row belongs to the module that owns it. The
 * database applies the person's shipment visibility, and a module the company lacks contributes nothing.
 */
@Core()
@Controller()
export class TasksController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('shipment.view')
  @Get('tasks')
  tasks(@Req() req: AuthedRequest) { return loadTasks(this.deps, req); }

  /** What the sidebar needs: how many rows need action, and per segment how many there are, so the badge never counts what only waits on others. */
  @Need('shipment.view')
  @Get('tasks/counts')
  async counts(@Req() req: AuthedRequest) {
    const r = await loadTasks(this.deps, req);
    return { actionable: r.actionable, segments: r.segments, default_segment: r.default_segment };
  }

  /** The person marks a task made for them as done. Only their own. */
  @Need('shipment.view')
  @Post('tasks/:id/done')
  @HttpCode(200)
  async done(@Req() req: AuthedRequest, @Param('id') id: string) {
    const m = /^task:([0-9a-f-]{36})$/i.exec(id);
    if (!m || !req.session) throw new NotFoundException();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`UPDATE user_task SET status = 'done', done_at = now() WHERE id = $1 AND user_id = $2 AND status = 'open'`, [m[1], req.session!.userId]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(tx, { actor: req.actor, action: 'task.done', entity: 'task', entityId: m[1]!, data: {} });
      return { ok: true };
    });
  }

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
    { // document review, problems and unlinked files are Core: every company has them
      for (const f of (await tx.query(
        `SELECT f.id, f.title, f.detail, f.deadline_at, f.opened_at AS created_at, f.assignee_user_id AS assignee, s.id AS shipment_id, s.reference, s.origin_country, s.destination_country, ${SHIP_CANDS},
                EXISTS (SELECT 1 FROM outbound_message o WHERE o.finding_id = f.id AND o.status = 'sent') AS chased
         FROM finding f JOIN shipment s ON s.id = f.shipment_id
         WHERE f.state = 'open' AND f.mode = 'live' AND NOT s.is_retrospective AND s.archived_at IS NULL`)).rows) {
        items.push({ id: `finding:${f.id}`, source: 'finding', module: 'core', tab: f.chased ? 'waiting' : 'needs_you', reference: f.reference, client: null, title: f.title,
          explanation: f.chased ? 'A message was sent. No reply yet.' : String(f.detail ?? '').slice(0, 240), route: route(f.origin_country, f.destination_country),
          owner: ownerOf(f.assignee, f.ops_owner, f.job_assignee, f.first_participant),
          since: new Date(f.created_at).toISOString(), deadline: f.deadline_at ? new Date(f.deadline_at).toISOString() : null, href: `/shipments/${f.shipment_id}` });
      }
      for (const r of (await tx.query(
        `SELECT t.id, t.created_at, t.assignee_user_id AS assignee, d.id AS document_id, s.reference, s.origin_country, s.destination_country, ${SHIP_CANDS}
         FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id WHERE t.state = 'open' AND s.archived_at IS NULL`)).rows) {
        items.push({ id: `review:${r.id}`, source: 'review', module: 'core', tab: 'needs_you', reference: r.reference, client: null, title: 'Check extracted data',
          explanation: 'Some values on this document need a person to confirm them.', route: route(r.origin_country, r.destination_country),
          owner: ownerOf(r.assignee, r.ops_owner, r.job_assignee, r.first_participant),
          since: new Date(r.created_at).toISOString(), deadline: null, href: `/review/${r.document_id}` });
      }
      // A file with documents but no job (a plain upload): it needs to be linked to a job, or a job made for it.
      if (s && can(req.principal, 'finding.resolve')) {
        for (const u of (await tx.query(
          `SELECT s.id, s.reference, s.created_at, s.origin_country, s.destination_country, ${SHIP_CANDS}
           FROM shipment s WHERE s.archived_at IS NULL AND s.deleted_at IS NULL AND NOT s.is_retrospective AND NOT EXISTS (SELECT 1 FROM job j WHERE j.shipment_id = s.id)
             AND EXISTS (SELECT 1 FROM document d WHERE d.shipment_id = s.id)`)).rows) {
          items.push({ id: `unlinked:${u.id}`, source: 'review', segment: 'review', module: 'core', tab: 'needs_you', reference: u.reference, client: null, title: 'Documents not linked to a job',
            explanation: 'These documents belong to no job yet. Link them to a job, or create one.', route: route(u.origin_country, u.destination_country),
            owner: ownerOf(u.ops_owner, u.job_assignee, u.first_participant), since: new Date(u.created_at).toISOString(), deadline: null, href: `/shipments/${u.id}` });
        }
      }
    }
    { // the Inbox is Core
      for (const m of (await tx.query(
        `SELECT t.id, t.kind, t.summary, t.from_addr, t.subject, t.reason, t.created_at, t.assignee_user_id AS assignee, (SELECT mb.user_id FROM mailbox mb WHERE mb.id::text = t.data->>'mailbox_id') AS mailbox_user
         FROM inbound_triage t WHERE t.status = 'open'`)).rows) {
        items.push({ id: `triage:${m.id}`, source: 'triage', module: 'core', tab: 'needs_you', reference: m.subject ?? 'Mail', client: m.from_addr,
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
      const firstModule: Declared = 'core';
      for (const t of (await tx.query(`SELECT id, title, detail, due_on, link, created_at FROM user_task WHERE user_id = $1 AND status = 'open'`, [s.userId])).rows) {
        items.push({ id: `task:${t.id}`, source: 'task', module: String(t.link ?? '').startsWith('/invoices') && modules.includes('accounts') ? 'accounts' : /^New customs request|the audit found/.test(String(t.title)) && modules.includes('customs') ? 'customs' : firstModule, segment: /^New customs request|the audit found/.test(String(t.title)) ? 'review' : undefined, tab: 'needs_you', reference: 'Task', client: null, title: t.title, explanation: String(t.detail ?? '').slice(0, 240), route: null,
          owner: { user_id: s.userId, name: active.get(s.userId) ?? 'You', explicit: true }, since: new Date(t.created_at).toISOString(), deadline: t.due_on ? new Date(`${t.due_on instanceof Date ? `${t.due_on.getFullYear()}-${String(t.due_on.getMonth() + 1).padStart(2, '0')}-${String(t.due_on.getDate()).padStart(2, '0')}` : String(t.due_on).slice(0, 10)}T12:00:00Z`).toISOString() : null, href: t.link ?? '/tasks' });
      }
    }
    // ── Alerts, drafts waiting for permission, and failures: what the Alerts page and several other screens used to hold, now rows of the same list ──
    const firstMod: Declared = 'core';
    if (s) {
      const me = { userId: s.userId, role: s.role };
      const mine = { role: s.role, functions: s.functions };
      const workDepts = depts.filter((d) => mayWorkIn(mine, d as Department));
      const mayResolve = can(req.principal, 'finding.resolve');
      // Alerts. `task_assigned` and `draft_ready` only repeat a task and a draft that are already rows here, so they are not listed twice (the alert is still kept and still delivered to the person's own channels).
      const ACTION = new Set(['customs_hold', 'sanctions_hit', 'late_change', 'late_change_escalated', 'chase_escalated', 'mail_handed_over', 'bonded_due', 'shipment_deleted']);
      for (const a of (await tx.query(
        `SELECT n.id, n.kind, n.shipment_id, n.job_id, n.data, n.created_at, n.read_at, s.deleted_at IS NOT NULL AS still_deleted, s.deleted_by_user, s.deleted_by_role, s.reference
         FROM user_alert n LEFT JOIN shipment s ON s.id = n.shipment_id
         WHERE n.user_id = $1 AND n.kind NOT IN ('task_assigned', 'draft_ready') AND (n.read_at IS NULL OR n.read_at > now() - interval '14 days') ORDER BY n.created_at DESC LIMIT 300`, [me.userId])).rows) {
        const restore = !!a.still_deleted && canRestoreDeleted({ userId: me.userId, role: me.role }, { byUserId: a.deleted_by_user, byRole: a.deleted_by_role });
        const unread = !a.read_at;
        items.push({
          id: `alert:${a.id}`, source: 'alert', module: firstMod, tab: 'needs_you', segment: 'other', actionable: unread && ACTION.has(a.kind) && (a.kind !== 'shipment_deleted' || restore),
          reference: a.reference ?? (a.data as { reference?: string })?.reference ?? '—', client: null, title: ALERT_TITLE[a.kind] ?? 'Alert', explanation: '', route: null,
          owner: { user_id: me.userId, name: active.get(me.userId) ?? 'You', explicit: true }, since: new Date(a.created_at).toISOString(), deadline: null,
          href: a.kind === 'mail_handed_over' ? '/inbox?scope=mine' : a.job_id ? `/jobs/${a.job_id}` : a.shipment_id ? `/shipments/${a.shipment_id}` : '/tasks',
          alert: { id: a.id, kind: a.kind, shipment_id: a.shipment_id, job_id: a.job_id, data: a.data, created_at: new Date(a.created_at).toISOString(), read_at: a.read_at ? new Date(a.read_at).toISOString() : null, can_restore: restore },
        });
      }
      // Drafts waiting for a person's permission to send (the ApprovalGate): only people who may approve a send, only jobs in departments they work in.
      if (can(req.principal, 'message.approve_send') && workDepts.length) {
        for (const m of (await tx.query(
          `SELECT m.*, j.reference, j.customer_name, j.assignee_user_id, j.created_by, j.origin_port, j.destination_port
           FROM job_message m JOIN job j ON j.id = m.job_id WHERE m.status = 'draft' AND m.channel = 'email' AND j.status = 'open' AND j.current_department = ANY($1) ORDER BY m.created_at`, [workDepts])).rows) {
          const creator = /^user:([0-9a-f-]{36})$/i.exec(String(m.created_by))?.[1];
          items.push({ id: `draft:${m.id}`, source: 'draft', module: firstMod, tab: 'ready', segment: 'send', actionable: true, reference: m.reference, client: m.customer_name,
            title: `${DRAFT_KIND[m.kind] ?? 'Message'} is waiting for your permission to send`, explanation: String(m.subject).slice(0, 240), route: route(m.origin_port, m.destination_port),
            owner: ownerOf(m.assignee_user_id, creator), since: new Date(m.created_at).toISOString(), deadline: null, href: `/jobs/${m.job_id}`,
            draft: { id: m.id, job_id: m.job_id, kind: m.kind, to: m.to_addrs, subject: m.subject, body: String(m.body).slice(0, 6000), content_hash: jobMessageView(m).content_hash } });
        }
      }
      // A booking that is ready to push waits for an approval too.
      if (can(req.principal, 'booking.push') && modules.includes('ops_docs')) {
        for (const b of (await tx.query(`SELECT id, reference, client_name, created_at, updated_at FROM booking WHERE status = 'ready' ORDER BY created_at`)).rows) {
          items.push({ id: `booking:${b.id}`, source: 'booking', module: 'ops_docs', tab: 'ready', segment: 'send', actionable: true, reference: b.reference, client: b.client_name, title: 'A booking is ready to push: it needs your approval',
            explanation: 'Read it once more, then approve the push.', route: null, owner: ownerOf(null), since: new Date(b.updated_at ?? b.created_at).toISOString(), deadline: null, href: `/bookings/${b.id}` });
        }
      }
      // Failures. Each says why; a retry is offered only where repeating it cannot do harm (reading a document again).
      if (can(req.principal, 'document.upload') || mayResolve) {
        for (const d of (await tx.query(
          `SELECT d.id, d.status_detail, d.created_at, d.shipment_id, sh.reference, v.filename FROM document d JOIN shipment sh ON sh.id = d.shipment_id
           LEFT JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true WHERE d.status = 'failed' AND sh.archived_at IS NULL ORDER BY d.created_at`)).rows) {
          items.push({ id: `failure:doc:${d.id}`, source: 'failure', module: firstMod, tab: 'needs_you', segment: 'errors', actionable: true, reference: d.reference, client: null, title: `Reading failed: ${d.filename ?? 'a document'}`,
            explanation: String(d.status_detail ?? 'The document could not be read.').slice(0, 240), route: null, owner: ownerOf(null), since: new Date(d.created_at).toISOString(), deadline: null, href: `/shipments/${d.shipment_id}`,
            failure: { reason: String(d.status_detail ?? 'The document could not be read.'), retry: { method: 'POST', path: `/documents/${d.id}/retry-extraction` } } });
        }
      }
      if (workDepts.length) {
        for (const m of (await tx.query(
          `SELECT m.id, m.job_id, m.kind, m.subject, m.error, m.created_at, j.reference, j.customer_name FROM job_message m JOIN job j ON j.id = m.job_id
           WHERE m.status = 'failed' AND j.status = 'open' AND j.current_department = ANY($1) ORDER BY m.created_at`, [workDepts])).rows) {
          items.push({ id: `failure:msg:${m.id}`, source: 'failure', module: firstMod, tab: 'needs_you', segment: 'errors', actionable: true, reference: m.reference, client: m.customer_name, title: `Not sent: ${String(m.subject).slice(0, 120)}`,
            explanation: String(m.error ?? 'The message could not be sent.').slice(0, 240), route: null, owner: ownerOf(null), since: new Date(m.created_at).toISOString(), deadline: null, href: `/jobs/${m.job_id}`,
            failure: { reason: String(m.error ?? 'The message could not be sent.'), retry: null } });
        }
      }
      for (const b of (await tx.query(
        `SELECT mb.id, mb.address, mb.status, mb.last_error, mb.last_sync_at FROM mailbox mb WHERE mb.status <> 'disconnected' AND (mb.status = 'reconnect_needed' OR mb.failures >= 3) AND ($1::uuid = mb.user_id OR $2::boolean)`,
        [me.userId, can(req.principal, 'team.manage')])).rows) {
        items.push({ id: `failure:mailbox:${b.id}`, source: 'failure', module: firstMod, tab: 'needs_you', segment: 'errors', actionable: true, reference: b.address, client: null,
          title: b.status === 'reconnect_needed' ? `Mailbox ${b.address} needs to be connected again` : `Mailbox ${b.address} is failing to sync`, explanation: String(b.last_error ?? 'Mail is not being read until this is fixed.').slice(0, 240), route: null, owner: ownerOf(null),
          since: new Date(b.last_sync_at ?? Date.now()).toISOString(), deadline: null, href: '/account', failure: { reason: String(b.last_error ?? b.status), retry: null } });
      }
      if (can(req.principal, 'booking.push') && modules.includes('ops_docs')) {
        for (const p of (await tx.query(`SELECT p.id, p.booking_id, p.last_error, p.status, p.created_at, b.reference FROM tms_push p JOIN booking b ON b.id = p.booking_id WHERE p.status IN ('failed', 'dead') ORDER BY p.created_at DESC LIMIT 50`)).rows) {
          items.push({ id: `failure:push:${p.id}`, source: 'failure', module: 'ops_docs', tab: 'needs_you', segment: 'errors', actionable: true, reference: p.reference, client: null, title: p.status === 'dead' ? 'A booking push gave up' : 'A booking push failed',
            explanation: String(p.last_error ?? 'The booking system did not accept it.').slice(0, 240), route: null, owner: ownerOf(null), since: new Date(p.created_at).toISOString(), deadline: null, href: `/bookings/${p.booking_id}`,
            failure: { reason: String(p.last_error ?? p.status), retry: null } });
        }
      }
      // What MARSA wants to write to the company's TMS: waiting for a person's approval (Needs permission to send), and what gave up (Errors, with Retry).
      if (can(req.principal, 'booking.push')) {
        for (const o of await outboundView(tx, 'pending_approval')) {
          items.push({ id: `hub:${o.id}`, source: 'booking', module: 'core', tab: 'ready', segment: 'send', actionable: true, reference: o.reference, client: null, title: `Send ${o.field_group} details to ${o.connection}`,
            explanation: `${Object.keys(o.payload).length} field${Object.keys(o.payload).length === 1 ? '' : 's'}: ${Object.keys(o.payload).join(', ')}. Read them, then approve.`.slice(0, 240), route: null, owner: ownerOf(null), since: new Date(o.created_at).toISOString(), deadline: null, href: `/settings/connections` });
        }
        for (const o of await outboundView(tx, 'dead')) {
          items.push({ id: `failure:hub:${o.id}`, source: 'failure', module: 'core', tab: 'needs_you', segment: 'errors', actionable: true, reference: o.reference, client: null, title: `Sync to ${o.connection} failed`,
            explanation: String(o.error ?? 'The system did not accept it.').slice(0, 240), route: null, owner: ownerOf(null), since: new Date(o.created_at).toISOString(), deadline: null, href: `/settings/connections`,
            failure: { reason: String(o.error ?? 'failed'), retry: { method: 'POST', path: `/hub/outbound/${o.id}/retry` } } });
        }
      }
      // Two sources disagree (the TMS and a document, say): a problem with both values and where each came from, until a person decides. Nothing is overwritten meanwhile.
      // Its owner is the job's owner, else an Owner or Manager; it is due one working day after it was raised (the country's weekend, the company's holidays); one click keeps A, keeps B or edits.
      const managers = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role = 'manager' ORDER BY created_at`)).rows.map((r) => r.id as string);
      for (const c of await openConflicts(tx)) {
        const rules = await rulesForJob(tx, c.job_id).catch(() => null);
        const due = await workingDaysAfter(tx, rules && rules.status === 'ok' ? rules.profile.fields : null, new Date(c.created_at), 1);
        const field = String(c.field).replace(/_/g, ' ');
        items.push({ id: `conflict:${c.id}`, source: 'finding', module: 'core', tab: 'needs_you', segment: 'review', actionable: true, reference: c.reference, client: null, title: `The sources disagree on ${field}`,
          explanation: `${c.current_source}: ${c.current_value ?? 'empty'} · ${c.proposed_source}: ${c.proposed_value ?? 'empty'}. Choose which one is right.`.slice(0, 240), route: null,
          owner: ownerOf(c.assignee_user_id, c.handed_to_user_id, ...managers), since: new Date(c.created_at).toISOString(), deadline: due.toISOString(), href: `/jobs/${c.job_id}`,
          conflict: { id: c.id, field: c.field, label: field, a: { value: c.current_value, source: c.current_source }, b: { value: c.proposed_value, source: c.proposed_source } } });
      }
      // A pull from the company's TMS that failed: an error with the reason, and Retry where pulling again is harmless (a file connection waits for a file, so it has none).
      for (const k of (await tx.query(`SELECT id, name, adapter, last_error, last_sync_at FROM hub_connection WHERE enabled AND status = 'error'`)).rows) {
        items.push({ id: `failure:pull:${k.id}`, source: 'failure', module: 'core', tab: 'needs_you', segment: 'errors', actionable: true, reference: k.name, client: null, title: `Pulling from ${k.name} failed`,
          explanation: String(k.last_error ?? 'The system did not answer.').slice(0, 240), route: null, owner: ownerOf(null), since: new Date(k.last_sync_at ?? Date.now()).toISOString(), deadline: null, href: `/settings/connections`,
          failure: { reason: String(k.last_error ?? 'The system did not answer.'), retry: k.adapter === 'file' ? null : { method: 'POST', path: `/hub/connections/${k.id}/refresh` } } });
      }
      // The people who may not decide a problem still see it (read-only, in Everything else); those who may decide see it in Needs review.
      for (const it of items) if ((it.source === 'finding' || it.source === 'review') && !mayResolve) { it.segment = 'other'; it.actionable = false; }
      // A task made for the person about a port nobody recognised is an error, not a to-do.
      for (const it of items) if (it.source === 'task' && /Unrecognised port/.test(it.title)) { it.segment = 'errors'; it.actionable = true; }
    }
    // A job whose draft is its own row (waiting for permission to send) is not listed a second time as "a message is ready".
    const draftJobs = new Set(items.filter((i) => i.source === 'draft').map((i) => i.draft!.job_id));
    for (let i = items.length - 1; i >= 0; i--) if (items[i]!.source === 'job' && draftJobs.has(items[i]!.id.slice(4))) items.splice(i, 1);
    return { modules, items };
  });
  const tasks = sortTasks(entitledTasks(items, modules), now);
  // The templates the title and explanation were composed from, so the web can show them in the reader's language (D-63).
  const coded = tasks.map((t) => { const a = codify(t.title), b = codify(t.explanation); return { ...t, segment: segmentOf(t), ...(a ? { title_code: a.code, title_params: a.params } : {}), ...(b ? { explanation_code: b.code, explanation_params: b.params } : {}) }; });
  const segments = countBySegment(tasks, now);
  return { counts: countByTab(tasks), tasks: coded, segments, default_segment: defaultSegment(segments), actionable: tasks.filter(needsAction).length };
}
