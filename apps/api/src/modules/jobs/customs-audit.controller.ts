import { ServiceUnavailableException, BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { customsEvalContext, routeAuditFindings } from '@marsa/module-workflow';
import { auditPackPdf, PdfEngineMissing } from '@marsa/module-workflow';
import { AuditDecisionError, AuditInputError, auditDashboard, auditDeclaration, auditDetail, customerAuditPack, decideAuditCheck, getAuditSettings, listAudits, saveAuditSettings } from '@marsa/module-requirements';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Settings = z.object({ sample_percent: z.number().int().min(2).max(100).nullable(), always_customers: z.array(z.string().max(160)).max(200), always_origins: z.array(z.string().length(2)).max(50), value_above: z.number().min(0).max(1e12).nullable(), value_currency: z.string().length(3).nullable(), always_codes: z.array(z.string().max(12)).max(200), new_declarant_filings: z.number().int().min(1).max(1000).nullable() }).strict();
const Decide = z.object({ decision: z.enum(['confirmed', 'overridden']), reason: z.string().max(500).default('') }).strict();

/** The post-filing audit: settings (Owner or Manager), the findings routed to each declarant, the dashboard and a customer's audit pack. */
@InModule('customs')
@Controller()
export class CustomsAuditController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private tx<R>(req: AuthedRequest, fn: Parameters<typeof withTenant<R>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)); }
  private admin(req: AuthedRequest) { if (!['owner', 'manager'].includes(req.session?.role ?? '')) throw new ForbiddenException('Owners and Managers do this.'); return req.session?.userId ? `user:${req.session.userId}` : 'owner'; }

  @Need('job.view')
  @Get('customs/audit/settings')
  settings(@Req() req: AuthedRequest) { this.admin(req); return this.tx(req, (tx) => getAuditSettings(tx)); }

  @Need('job.view')
  @Put('customs/audit/settings')
  async saveSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    const actor = this.admin(req);
    const b = parse(Settings, body, messagesOnly);
    await this.tx(req, (tx) => saveAuditSettings(tx, actor, b)).catch((e) => { if (e instanceof AuditInputError) throw new BadRequestException(e.message); throw e; });
    return { ok: true };
  }

  /** The findings to resolve: mine (the declaration I filed), or all of them for an Owner or Manager. */
  @Need('job.view')
  @Get('customs/audit')
  async list(@Req() req: AuthedRequest, @Query('all') all?: string) {
    const admin = ['owner', 'manager'].includes(req.session?.role ?? '');
    const me = req.session?.userId ? `user:${req.session.userId}` : null;
    return this.tx(req, (tx) => listAudits(tx, { routedTo: admin && all === '1' ? null : me, onlyOpen: all !== '1' }));
  }

  @Need('job.view')
  @Get('customs/audit/dashboard')
  dashboard(@Req() req: AuthedRequest) { this.admin(req); return this.tx(req, (tx) => auditDashboard(tx)); }

  @Need('job.view')
  @Get('customs/audit/pack')
  async pack(@Req() req: AuthedRequest, @Query('customer') customer = '') {
    this.admin(req);
    if (!customer.trim()) throw new NotFoundException('Say which customer.');
    return this.tx(req, (tx) => customerAuditPack(tx, customer));
  }

  @Need('job.view')
  @Get('customs/audit/pack.pdf')
  async packPdf(@Req() req: AuthedRequest, @Query('customer') customer = '') {
    this.admin(req);
    if (!customer.trim()) throw new NotFoundException('Say which customer.');
    const p = await this.tx(req, (tx) => customerAuditPack(tx, customer));
    let bytes: Buffer;
    try { bytes = await auditPackPdf(p.customer, p.rows, this.deps.now(), p.trail); } catch (e) { if (e instanceof PdfEngineMissing) throw new ServiceUnavailableException('The PDF engine is not installed on this server. Use the CSV.'); throw e; }
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: `attachment; filename="audit-pack.pdf"` });
  }

  @Need('job.view')
  @Get('customs/audit/pack.csv')
  async packCsv(@Req() req: AuthedRequest, @Query('customer') customer = '') {
    this.admin(req);
    const p = await this.tx(req, (tx) => customerAuditPack(tx, customer));
    const q = (rows: string[][]) => rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const csv = p.trail.length > 1 ? `${q(p.rows)}\n\n${q(p.trail)}` : q(p.rows);
    return new StreamableFile(Buffer.from(`\uFEFF${csv}`, 'utf8'), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="audit-pack.csv"` });
  }

  @Need('job.view')
  @Get('customs/audit/:id')
  async one(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.tx(req, (tx) => auditDetail(tx, id));
    if (!d) throw new NotFoundException('Not found.');
    const admin = ['owner', 'manager'].includes(req.session?.role ?? '');
    if (!admin && d.declarant !== (req.session?.userId ? `user:${req.session.userId}` : null)) throw new NotFoundException('Not found.');
    return d;
  }

  @Need('job.work')
  @Post('customs/audit/checks/:cid/decide')
  @HttpCode(200)
  async decide(@Req() req: AuthedRequest, @Param('cid', ParseUUIDPipe) cid: string, @Body() body: unknown) {
    if (!can(req.principal, 'declaration.file') && !['owner', 'manager'].includes(req.session?.role ?? '')) throw new ForbiddenException('The declarant who filed it decides an audit finding.');
    const b = parse(Decide, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => decideAuditCheck(tx, { label: actor.label, role: actor.role }, cid, b.decision, b.reason)); return { ok: true }; } catch (e) {
      if (e instanceof AuditDecisionError) { const m = await import('@nestjs/common'); throw e.code === 'forbidden' ? new m.ForbiddenException(e.message) : e.code === 'not_found' ? new m.NotFoundException(e.message) : e.code === 'conflict' ? new m.ConflictException(e.message) : new m.BadRequestException(e.message); }
      throw e;
    }
  }

  /** An Owner or Manager asks for one filed declaration to be audited now, whatever the settings say. */
  @Need('job.view')
  @Post('jobs/:id/audit')
  @HttpCode(200)
  async auditNow(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(req);
    return this.tx(req, async (tx) => {
      const o = await auditDeclaration(tx, id, await customsEvalContext(tx, id), { force: true });
      if (o) await routeAuditFindings(tx, { jobId: id, reference: o.reference, failures: o.failures, routedTo: o.routedTo });
      return o ?? { already: true };
    });
  }
}
