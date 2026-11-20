import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { can } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { confirmRules, importRules, listRules, listRuleSets, parseRulesFile, sanctions, WorkflowError } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const UPLOAD = { limits: { fileSize: 40 * 1024 * 1024 } };
type Upload = { buffer: Buffer; originalname: string } | undefined;
const ListMeta = z.object({ name: z.string().max(120), version: z.string().max(60), list_date: z.string().max(10), source_note: z.string().max(300).optional() }).strict();
const RuleMeta = z.object({ name: z.string().max(120), version: z.string().max(60), source_note: z.string().max(300).optional() }).strict();
const Decide = z.object({ decision: z.enum(['false_positive', 'released']), note: z.string().max(500) }).strict();
const Threshold = z.object({ threshold: z.number().min(0.5).max(1) }).strict();

/**
 * Sanctions screening and the company's customs rule uploads. MARSA chooses no list and ships no rule: the company imports both. An open hit blocks outbound on its shipment
 * (the ApprovalGate refuses: see packages/module-workflow/src/sanctions/guard.ts) until a named person with sanctions.release decides it, in writing.
 */
@InModule('customs')
@Controller()
export class SanctionsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private person(req: AuthedRequest) { if (!req.session) throw new ForbiddenException('Only a person can do this.'); return req.session; }
  private file(f: Upload, what: string) {
    if (!f) throw new BadRequestException('Choose a file.');
    if (!/\.(csv|txt|json|xml)$/i.test(f.originalname)) throw new BadRequestException(`Upload ${what} as a CSV, JSON or XML file.`);
    return f;
  }

  // ── lists ──
  @Need('shipment.view')
  @Get('sanctions/lists')
  async lists(@Req() req: AuthedRequest) {
    const settings = await withTenant(this.deps.db, req.tenantId, async (tx) => Number((await tx.query(`SELECT sanctions_review_threshold AS t FROM company_setting`)).rows[0]?.t ?? 0.88));
    return { lists: await withTenant(this.deps.db, req.tenantId, (tx) => sanctions.listLists(tx)), threshold: settings };
  }

  /** What a file would import: counts, the first rows, and every row that has a problem. Nothing is saved. */
  @Need('sanctions.manage')
  @Post('sanctions/lists/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  preview(@UploadedFile() file: Upload) {
    const f = this.file(file, 'a list');
    const p = sanctions.parseListFile(f.originalname, f.buffer);
    return { format: p.format, detected: p.detected, entries: p.entries.length, sample: p.entries.slice(0, 5), problems: p.problems.slice(0, 100), problem_count: p.problems.length };
  }

  @Need('sanctions.manage')
  @Post('sanctions/lists/import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  async import(@Req() req: AuthedRequest, @UploadedFile() file: Upload, @Body() body: unknown) {
    this.person(req);
    const m = parse(ListMeta, body, messagesOnly);
    const f = this.file(file, 'a list');
    const p = sanctions.parseListFile(f.originalname, f.buffer);
    try {
      const r = await sanctions.importList(this.deps.db, req.tenantId, { name: m.name, version: m.version, listDate: m.list_date, sourceNote: m.source_note ?? null, sha256: p.sha256, entries: p.entries }, req.actor);
      // The new version is screened against every live shipment at once.
      const screened = await withoutViewer(() => sanctions.rescreenAll(this.deps.db, req.tenantId, 'system:list-import', this.deps.now()));
      return { ...r, format: p.format, problems: p.problems.slice(0, 100), problem_count: p.problems.length, rescreened: screened };
    } catch (e) { return workflowHttpError(e); }
  }

  @Need('sanctions.manage')
  @Post('sanctions/settings')
  @HttpCode(200)
  async settings(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Threshold, body, messagesOnly);
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`INSERT INTO company_setting (tenant_id, sanctions_review_threshold, updated_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id) DO UPDATE SET sanctions_review_threshold = EXCLUDED.sanctions_review_threshold, updated_at = now(), updated_by = EXCLUDED.updated_by`, [b.threshold.toFixed(2), req.actor]);
      await audit(tx, { actor: req.actor, action: 'settings.sanctions_threshold', entity: 'settings', entityId: null, data: { threshold: b.threshold } });
    });
    return { threshold: b.threshold };
  }

  // ── hits and shipments ──
  @Need('shipment.view')
  @Get('sanctions/hits')
  hits(@Req() req: AuthedRequest) { return withTenant(this.deps.db, req.tenantId, (tx) => sanctions.openHits(tx)); }

  @Need('shipment.view')
  @Get('shipments/:id/sanctions')
  async shipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const [hits, last, lists, block] = [await sanctions.shipmentHits(tx, id), await sanctions.lastScreening(tx, id), await sanctions.listLists(tx), await sanctions.shipmentBlock(tx, id)];
      return { blocked: !!block, reason: block, hits, last, lists_configured: lists.filter((l) => l.status === 'active').length, can_release: can(req.principal, 'sanctions.release') };
    });
  }

  @Need('finding.resolve')
  @Post('shipments/:id/sanctions/screen')
  @HttpCode(200)
  async screen(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => sanctions.screenShipment(this.deps.db, req.tenantId, id, req.actor, this.deps.now(), { force: true })).catch(workflowHttpError);
  }

  /** The named person decides one hit: not the same party, or released, with a written reason. Kept with their name. */
  @Need('shipment.view')
  @Post('sanctions/hits/:id/decide')
  @HttpCode(200)
  async decide(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.person(req);
    const b = parse(Decide, body, messagesOnly);
    if (!can(req.principal, 'sanctions.release')) {
      await recordDenial(this.deps, req, 'sanctions.release', { hit: id });
      throw new ForbiddenException('Only the Owner, or a person the Owner named a sanctions officer, can decide a sanctions hit.');
    }
    const actor = workflowActor(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const h = (await tx.query(`SELECT id FROM sanction_hit WHERE id = $1`, [id])).rows[0]; // the person's own view of shipments applies
      if (!h) throw new NotFoundException('Not found.');
      try { return await sanctions.decideHit(tx, actor, id, b.decision, b.note); } catch (e) { if (e instanceof WorkflowError && e.code === 'conflict') throw new ConflictException(e.message); return workflowHttpError(e); }
    });
  }

  // ── the company's customs rule uploads ──
  @Need('shipment.view')
  @Get('customs/rules')
  ruleSets(@Req() req: AuthedRequest) { return withTenant(this.deps.db, req.tenantId, (tx) => listRuleSets(tx)); }

  @Need('shipment.view')
  @Get('customs/rules/:id')
  rulesOf(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return withTenant(this.deps.db, req.tenantId, (tx) => listRules(tx, id)); }

  /** A person confirms the unverified rules of a set (the migrated Qatar rules, for one). Kept with their name and the time. */
  @Need('customs.rules')
  @Post('customs/rules/:id/confirm')
  @HttpCode(200)
  async confirmSet(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    this.person(req);
    try { return { confirmed: await withTenant(this.deps.db, req.tenantId, (tx) => confirmRules(tx, workflowActor(req), { setId: id })) }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('customs.rules')
  @Post('customs/rules/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  rulesPreview(@UploadedFile() file: Upload) {
    const f = this.file(file, 'the rules');
    const p = parseRulesFile(f.buffer);
    return { rules: p.rules.length, sample: p.rules.slice(0, 5), problems: p.problems.slice(0, 100), problem_count: p.problems.length };
  }

  @Need('customs.rules')
  @Post('customs/rules/import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  async rulesImport(@Req() req: AuthedRequest, @UploadedFile() file: Upload, @Body() body: unknown) {
    this.person(req);
    const m = parse(RuleMeta, body, messagesOnly);
    const f = this.file(file, 'the rules');
    const p = parseRulesFile(f.buffer);
    try { return { ...(await importRules(this.deps.db, req.tenantId, { name: m.name, version: m.version, sourceNote: m.source_note ?? null, sha256: p.sha256, rules: p.rules }, req.actor)), problems: p.problems.slice(0, 100), problem_count: p.problems.length }; } catch (e) { return workflowHttpError(e); }
  }
}
