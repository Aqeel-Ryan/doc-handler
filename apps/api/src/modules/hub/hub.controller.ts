import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { isModule } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import {
  ADAPTERS, approveAndPush, moduleOverview, startModuleTrial, switchModuleOff, fetchRecords, FIELD_GROUPS, fieldSources, getConnection, getJob, listConnections, openConflicts, outboundView, previewMapping, pullConnection, resolveConflict, retryOutbound,
  saveConnection, SOURCE_KINDS, setSourceRule, sourceRules, type Connection,
} from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Core } from '../../common/module.guard.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';

/**
 * The data hub: connections to the company's TMS / ERP, the conflicts between sources, and what MARSA wants to write to them. Core: the job record belongs to every company. The Owner sets
 * connections up; whoever may push to a booking system approves a write (always through the ApprovalGate); a person settles a conflict. Every change is audit-logged.
 */
const Mapping = z.object({ id: z.string().max(120).optional(), list: z.string().max(120).optional(), since_param: z.string().max(60).optional(), fields: z.record(z.string(), z.string().max(120)).optional() }).strict();
const Settings = z.object({ url: z.string().max(400).optional(), secret_env: z.string().max(80).optional(), header: z.string().max(60).optional(), username_env: z.string().max(80).optional(), password_env: z.string().max(80).optional(),
  query_template: z.string().max(20_000).optional(), push_url: z.string().max(400).optional(), push_template: z.string().max(20_000).optional() }).strict();
const Conn = z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(2).max(80), adapter: z.enum(ADAPTERS), settings: Settings.optional(), mapping: Mapping.optional(), auto_approve: z.array(z.string()).max(6).optional(),
  entry_department: z.enum(['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts']).optional(), enabled: z.boolean().optional() }).strict();
const Text = z.object({ text: z.string().max(5_000_000).optional() }).strict();

@Core()
@Controller()
export class HubController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private owner(req: AuthedRequest) { if (req.session?.role !== 'owner') throw new ForbiddenException('Only an Owner sets up connections.'); }
  private admin(req: AuthedRequest) { if (!['owner', 'manager'].includes(req.session?.role ?? '')) throw new ForbiddenException('Owners and Managers do this.'); }
  private tx<R>(req: AuthedRequest, fn: Parameters<typeof withTenant<R>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)); }
  private ctx = () => ({ env: process.env, fetch, now: this.deps.now });

  /** Settings > Modules (Owner): what is on, in which state, until when, and what else exists. No upsell in the daily screens: this page is the one place. */
  @AnyUser()
  @Get('settings/modules')
  async modules(@Req() req: AuthedRequest) {
    this.owner(req);
    return this.tx(req, (tx) => moduleOverview(tx, this.deps.now()));
  }

  /** The Owner starts a module's trial (once each) or switches a module off. Making a module active is a purchase and goes through the platform operator. */
  @AnyUser()
  @Post('settings/modules/:module')
  @HttpCode(200)
  async switchModule(@Req() req: AuthedRequest, @Param('module') module: string, @Body() body: unknown) {
    this.owner(req);
    const b = parse(z.object({ action: z.enum(['trial', 'off']), reason: z.string().trim().max(300).nullish() }).strict(), body, messagesOnly);
    if (!isModule(module)) throw new NotFoundException('There is no such module.');
    try {
      await this.tx(req, async (tx) => { if (b.action === 'trial') await startModuleTrial(tx, req.actor, module, this.deps.now()); else await switchModuleOff(tx, req.actor, module, this.deps.now(), b.reason); });
      return { ok: true };
    } catch (e) { return workflowHttpError(e); }
  }

  @AnyUser()
  @Get('hub/connections')
  async connections(@Req() req: AuthedRequest) { this.admin(req); return this.tx(req, (tx) => listConnections(tx)); }

  @AnyUser()
  @Post('hub/connections')
  @HttpCode(200)
  async save(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.owner(req); const b = parse(Conn, body, messagesOnly);
    try { return { id: await this.tx(req, (tx) => saveConnection(tx, req.actor, { id: b.id, name: b.name, adapter: b.adapter, settings: b.settings, mapping: b.mapping, autoApprove: b.auto_approve, entryDepartment: b.entry_department, enabled: b.enabled })) }; } catch (e) { workflowHttpError(e); }
  }

  /** The test run before saving: what the mapping makes of the first records, without writing anything. */
  @AnyUser()
  @Post('hub/connections/:id/preview')
  @HttpCode(200)
  async preview(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.owner(req); const b = parse(Text, body, messagesOnly);
    try {
      return await this.tx(req, async (tx) => { const c = await getConnection(tx, id); return { records: previewMapping(await fetchRecords(c, { ...this.ctx(), now: this.deps.now(), text: b.text }), c.mapping) }; });
    } catch (e) { return workflowHttpError(e); }
  }

  /** "Refresh from TMS": pull now (a file connection reads the file uploaded with the request). */
  @AnyUser()
  @Post('hub/connections/:id/refresh')
  @HttpCode(200)
  async refresh(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.admin(req); const b = parse(Text, body, messagesOnly);
    try {
      return await this.tx(req, async (tx) => { const c: Connection = await getConnection(tx, id); return pullConnection(tx, c, { ...this.ctx(), now: this.deps.now(), text: b.text, since: c.last_sync_at ? new Date(c.last_sync_at) : null }); });
    } catch (e) { return workflowHttpError(e); }
  }

  @AnyUser()
  @Get('hub/source-rules')
  async rules(@Req() req: AuthedRequest) { this.owner(req); return { groups: FIELD_GROUPS, sources: SOURCE_KINDS, rules: await this.tx(req, (tx) => sourceRules(tx)) }; }

  @AnyUser()
  @Put('hub/source-rules/:group')
  @HttpCode(200)
  async setRule(@Req() req: AuthedRequest, @Param('group') group: string, @Body() body: unknown) {
    this.owner(req); const b = parse(z.object({ priority: z.array(z.enum(SOURCE_KINDS)).length(SOURCE_KINDS.length) }).strict(), body, messagesOnly);
    try { await this.tx(req, (tx) => setSourceRule(tx, req.actor, group as never, b.priority)); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }

  /** Where each field of a job came from, and when. */
  @AnyUser()
  @Get('jobs/:id/sources')
  async sources(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return this.tx(req, async (tx) => { if (!(await getJob(tx, actor, id))) return { sources: [], conflicts: [] }; return { sources: await fieldSources(tx, id), conflicts: await openConflicts(tx, id) }; });
  }

  /**
   * The job's charges summary as CSV, for a company whose invoicing is outside MARSA (Accounts off): what was paid and what is owed on this job, from whichever module recorded it
   * (duties from Customs, haulage from Transport, freight from Sales). The same rows Accounts would invoice from.
   */
  @AnyUser()
  @Get('jobs/:id/charges.csv')
  async chargesCsv(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: { setHeader(k: string, v: string): void }) {
    const actor = workflowActor(req);
    const out = await this.tx(req, async (tx) => {
      const j = await getJob(tx, actor, id);
      if (!j) return null;
      const rows = (await tx.query(`SELECT kind, direction, description, counterparty, amount::float8 AS amount, currency, source_dept AS dept, created_at FROM job_charge WHERE job_id = $1 ORDER BY created_at`, [id])).rows;
      return { reference: j.reference, rows };
    });
    if (!out) throw new NotFoundException();
    const q = (v: unknown) => { const t = String(v ?? ''); return /^[=+\-@]/.test(t) ? `"'${t.replace(/"/g, '""')}"` : `"${t.replace(/"/g, '""')}"`; };
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${out.reference}-charges.csv"`);
    return ['kind,direction,description,counterparty,amount,currency,department,recorded', ...out.rows.map((r) => [r.kind, r.direction, r.description, r.counterparty, r.amount, r.currency, r.dept, new Date(r.created_at).toISOString()].map(q).join(','))].join('\n');
  }

  @Need('job.work')
  @Get('hub/conflicts')
  async conflicts(@Req() req: AuthedRequest) { return this.tx(req, (tx) => openConflicts(tx)); }

  @Need('job.work')
  @Post('hub/conflicts/:id/resolve')
  @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ take: z.enum(['current', 'proposed', 'edit']), reason: z.string().trim().max(300).nullish(), value: z.string().trim().max(300).nullish() }).strict(), body, messagesOnly);
    try { await this.tx(req, (tx) => resolveConflict(tx, { label: req.actor }, id, b.take, b.reason, b.value)); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }

  @Need('booking.push')
  @Get('hub/outbound')
  async outbound(@Req() req: AuthedRequest) { return this.tx(req, async (tx) => ({ waiting: await outboundView(tx, 'pending_approval'), failed: await outboundView(tx, 'dead') })); }

  /** A person approves exactly what will be written to the TMS (the ApprovalGate records it against its content hash) and it is sent. */
  @Need('booking.push')
  @Post('hub/outbound/:id/approve')
  @HttpCode(200)
  async approve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try { return await this.tx(req, (tx) => approveAndPush(tx, req.actor, id, this.ctx())); } catch (e) { return workflowHttpError(e); }
  }

  @Need('booking.push')
  @Post('hub/outbound/:id/retry')
  @HttpCode(200)
  async retry(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try { return await this.tx(req, (tx) => retryOutbound(tx, req.actor, id, this.ctx())); } catch (e) { return workflowHttpError(e); }
  }
}
