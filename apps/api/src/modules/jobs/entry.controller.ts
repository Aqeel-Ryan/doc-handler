import { Body, ConflictException, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { DEPARTMENTS } from '@marsa/access';
import { actorNames, trailFor, trailLine } from '@marsa/kernel';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { createEntryJob, createJobForShipment, getJob, HandoverBlocked, handOverOutside, outsideView, recordOutside, STEPS, type JobInput } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Core, InModule } from '../../common/module.guard.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';
import { NewJob } from './jobs.controller.ts';

/**
 * Where a job can start. Each module has its own entry point, in its own department: Sales from an enquiry (POST /jobs), Operations and Documentation from documents or a booking, Customs
 * from a customs request, Transport from a delivery request, Accounts from a charge or supplier invoice. A job that arrives from the company's TMS lands in the connection's entry
 * department (the data hub). Also: the steps the company does not license, and handing a job over outside MARSA.
 */
const Entry = NewJob.extend({ note: z.string().trim().max(500).optional() }).strict();

@Controller()
export class EntryController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private start(req: AuthedRequest, module: 'customs' | 'transport' | 'accounts' | 'ops_docs', body: unknown) {
    const actor = workflowActor(req); const b = parse(Entry, body, messagesOnly) as JobInput & { note?: string };
    return withTenant(this.deps.db, req.tenantId, (tx) => createEntryJob(tx, actor, module, b, this.deps.now())).catch((e) => workflowHttpError(e));
  }

  @InModule('customs')
  @Need('job.create')
  @Post('jobs/customs-request')
  customsRequest(@Req() req: AuthedRequest, @Body() body: unknown) { return this.start(req, 'customs', body); }

  @InModule('transport')
  @Need('job.create')
  @Post('jobs/delivery-request')
  deliveryRequest(@Req() req: AuthedRequest, @Body() body: unknown) { return this.start(req, 'transport', body); }

  @InModule('accounts')
  @Need('job.create')
  @Post('jobs/from-charge')
  fromCharge(@Req() req: AuthedRequest, @Body() body: unknown) { return this.start(req, 'accounts', body); }

  /** Operations and Documentation: from documents already on a shipment file (it opens the job there), or from a booking made by hand. */
  @InModule('ops_docs')
  @Need('job.create')
  @Post('jobs/from-documents')
  async fromDocuments(@Req() req: AuthedRequest, @Body() body: unknown) {
    const shipment = (body as { shipment_id?: unknown } | null)?.shipment_id;
    if (typeof shipment === 'string') {
      const actor = workflowActor(req);
      try { return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => createJobForShipment(tx, actor, shipment))); } catch (e) { workflowHttpError(e); }
    }
    return this.start(req, 'ops_docs', body);
  }

  /**
   * The AI decision trail of a job: every suggestion made for it (tariff codes, Arabic translations, document classification and reading, status reading, mail reading) with what it rested on,
   * how sure it was, and what a person decided. Core: it is part of the job record, whichever modules the company has.
   */
  @Core()
  @Need('job.view')
  @Get('jobs/:id/ai-trail')
  async aiTrail(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      // the same door as the job itself: a person who may not see this job (its department, its scope) gets nothing
      if (!(await getJob(tx, workflowActor(req), id))) return { items: [] };
      const j = (await tx.query(`SELECT shipment_id FROM job WHERE id = $1`, [id])).rows[0];
      if (!j) return { items: [] };
      const rows = (await tx.query(`SELECT id FROM ai_suggestion WHERE job_id = $1 OR ($2::uuid IS NOT NULL AND shipment_id = $2) ORDER BY created_at, id`, [id, j.shipment_id])).rows.map((r) => r.id as string);
      const all = (await trailFor(tx, { jobId: id })).concat(j.shipment_id ? await trailFor(tx, { shipmentId: j.shipment_id }) : []);
      const seen = new Set<string>();
      const items = all.filter((r) => rows.includes(r.id) && !seen.has(r.id) && seen.add(r.id));
      const names = await actorNames(tx, items.map((r) => r.decided_by).filter(Boolean) as string[]);
      return { items: items.map((r) => ({ ...r, decided_by_name: r.decided_by ? names.get(r.decided_by)?.name ?? r.decided_by : null, line: trailLine(r, (a) => names.get(a)?.name ?? a) })) };
    }));
  }

  /** The steps of this job that the company does not license: one line each, from a note a person wrote, the TMS, or "handled outside MARSA". */
  @Core()
  @AnyUser()
  @Get('jobs/:id/outside')
  async outside(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => ((await getJob(tx, actor, id)) ? outsideView(tx, id) : { licensed: [], lines: [] })));
  }

  /**
   * The addresses a person may PICK for an outside handover: the saved contacts of this job's customer and of freight partners, as entered or imported by people. Nothing is ever filled in
   * from an address found in an incoming email or document, and the field starts empty: a person picks one or types one.
   */
  @Core()
  @AnyUser()
  @Get('jobs/:id/outside-contacts')
  async outsideContacts(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const j = await getJob(tx, actor, id);
      if (!j) return [];
      const email = j.customer_email?.toLowerCase() ?? null;
      const customer = (await tx.query(`SELECT name, unnest(emails) AS email FROM client WHERE merged_into IS NULL AND (($1::text IS NOT NULL AND ($1 = ANY(emails) OR split_part($1, '@', 2) = ANY(domains))) OR ($2::text IS NOT NULL AND lower(name) = lower($2)))`, [email, j.customer_name])).rows.map((r) => ({ email: String(r.email).toLowerCase(), name: r.name as string, kind: 'customer' as const }));
      const partners = (await tx.query(`SELECT name, unnest(emails) AS email FROM freight_partner WHERE active ORDER BY name LIMIT 300`)).rows.map((r) => ({ email: String(r.email).toLowerCase(), name: r.name as string, kind: 'partner' as const }));
      const seen = new Set<string>();
      return [...customer, ...partners].filter((c) => (seen.has(c.email) ? false : (seen.add(c.email), true)));
    }));
  }

  @Core()
  @Need('job.work')
  @Post('jobs/:id/outside')
  @HttpCode(200)
  async record(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(z.object({ step: z.enum(STEPS), note: z.string().trim().min(3).max(500), outcome_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), document_id: z.string().uuid().nullable().optional() }).strict(), body, messagesOnly);
    try { await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => { if (!(await getJob(tx, actor, id))) throw new ConflictException('Not found.'); await recordOutside(tx, actor, id, { step: b.step, note: b.note, outcomeOn: b.outcome_on, documentId: b.document_id }); })); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }

  /** Hand over outside MARSA: the department is not part of the plan, so the job goes by email on the customer thread to an external contact (or the company's own address). */
  @Core()
  @Need('job.handoff')
  @Post('jobs/:id/handoff-outside')
  @HttpCode(200)
  async handoffOutside(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(z.object({ to: z.enum(DEPARTMENTS), contacts: z.array(z.string().max(200)).min(1).max(10), note: z.string().trim().max(1000).optional(), start_new_thread: z.boolean().optional() }).strict(), body, messagesOnly);
    try {
      const out = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => handOverOutside(tx, actor, id, { to: b.to, contacts: b.contacts, note: b.note, startNewThread: b.start_new_thread })));
      return { handover_id: out.handoverId, message_id: out.messageId, cc: out.ccAfter, email: 'pending' };
    } catch (e) {
      if (e instanceof HandoverBlocked) throw new ConflictException({ message: e.message, error: 'Conflict', statusCode: 409, problems: e.problems });
      workflowHttpError(e);
    }
  }
}
