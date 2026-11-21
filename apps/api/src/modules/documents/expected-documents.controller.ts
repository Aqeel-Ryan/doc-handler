import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { DOC_TYPES, DOC_TYPE_LABEL } from '@marsa/kernel';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { createDocDeadlineRule, listDocDeadlineRules, updateDocDeadlineRule } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { InModule } from '../../common/module.guard.ts';
import { AnyUser } from '../../common/permission.guard.ts';

/** Expected-document deadlines (docs/guides/expected-documents.md): configured per company by an Owner or Manager; rules start disabled. */
const Rule = z.object({ name: z.string().trim().min(2).max(120), doc_type: z.enum(DOC_TYPES), anchor_kind: z.string().max(60), hours_before: z.number().int().min(0).max(2160), direction: z.enum(['any', 'import', 'export']).optional(), chase: z.boolean().optional() }).strict();
const Patch = Rule.partial().extend({ enabled: z.boolean().optional() }).strict();

@InModule('documents')
@Controller()
export class ExpectedDocumentsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private who(req: AuthedRequest) { const s = req.session; if (!s || !['owner', 'manager'].includes(s.role)) throw new ForbiddenException('Owners and Managers set up expected documents.'); return s; }

  @AnyUser()
  @Get('doc-deadlines')
  async list(@Req() req: AuthedRequest) { this.who(req); return withTenant(this.deps.db, req.tenantId, (tx) => listDocDeadlineRules(tx)); }

  /** The document types a rule can name, with their labels. */
  @AnyUser()
  @Get('doc-deadlines/types')
  types(@Req() req: AuthedRequest) { this.who(req); return DOC_TYPES.map((k) => [k, DOC_TYPE_LABEL[k]]); }

  @AnyUser()
  @Post('doc-deadlines')
  @HttpCode(200)
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.who(req);
    const b = parse(Rule, body, messagesOnly);
    try { return { id: await withTenant(this.deps.db, req.tenantId, (tx) => createDocDeadlineRule(tx, req.actor, { name: b.name, docType: b.doc_type, anchorKind: b.anchor_kind, hoursBefore: b.hours_before, direction: b.direction, chase: b.chase })) }; } catch (e) { return workflowHttpError(e); }
  }

  @AnyUser()
  @Post('doc-deadlines/:id')
  @HttpCode(200)
  async update(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.who(req);
    const b = parse(Patch, body, messagesOnly);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => updateDocDeadlineRule(tx, req.actor, id, { name: b.name, docType: b.doc_type, anchorKind: b.anchor_kind, hoursBefore: b.hours_before, direction: b.direction, chase: b.chase, enabled: b.enabled })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }
}
