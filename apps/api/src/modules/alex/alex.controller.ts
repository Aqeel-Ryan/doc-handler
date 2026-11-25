import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { ApprovalError, audit, dbEntitlements } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { approveChange, CONFIG_KINDS, interpretRequest, logChangeRequest, proposeChange, rejectChange, WorkflowError } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { mayViewMargin } from '../../common/margin.ts';
import { Platform } from '../../common/module.guard.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { alexReader, ask } from './alex.service.ts';

/**
 * Alex (Phase 8): ask (fixed tools, as the person, with citations; drafts and tasks, never sends), and Build with Alex (configuration only: preview, plan and price impact, the Owner
 * approves through the ApprovalGate; anything needing code is logged as a change request and never executed).
 */
@Platform()
@Controller()
export class AlexController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private person(req: AuthedRequest) { if (!req.session) throw new ForbiddenException('Only a signed-in person can use the assistant.'); return req.session; }
  private run<T>(req: AuthedRequest, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.deps.db, req.tenantId, fn).catch(workflowHttpError); }

  /** What this company calls its assistant (a company setting; the neutral default is "MARSA Assistant"). */
  @AnyUser()
  @Get('assistant/settings')
  async assistantSettings(@Req() req: AuthedRequest) {
    const r = (await this.run(req, (tx) => tx.query(`SELECT assistant_name FROM company_setting`))).rows[0];
    return { name: (r?.assistant_name as string | null) ?? 'MARSA Assistant', is_default: !r?.assistant_name };
  }

  @Need('team.manage')
  @Post('assistant/settings')
  @HttpCode(200)
  async setAssistantName(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().max(40).nullable() }).strict(), body, messagesOnly);
    const name = b.name && b.name.length ? b.name : null;
    await this.run(req, async (tx) => {
      await tx.query(`INSERT INTO company_setting (tenant_id, assistant_name, updated_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id) DO UPDATE SET assistant_name = EXCLUDED.assistant_name, updated_at = now(), updated_by = EXCLUDED.updated_by`, [name, req.actor]);
      await audit(tx, { actor: req.actor, action: 'settings.assistant_name_changed', entity: 'settings', entityId: 'assistant', data: { name } });
    });
    return { name: name ?? 'MARSA Assistant', is_default: !name };
  }

  @AnyUser()
  @Post('alex/ask')
  @HttpCode(200)
  async ask(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.person(req);
    const b = parse(z.object({ question: z.string().trim().min(2).max(2000) }).strict(), body, messagesOnly);
    try { return await ask(this.deps, req, b.question); } catch (e) { return workflowHttpError(e); }
  }

  @AnyUser()
  @Get('alex/history')
  async history(@Req() req: AuthedRequest) {
    const s = this.person(req);
    return this.run(req, async (tx) => (await tx.query(`SELECT id, question, tool, answer, citations, created_at FROM alex_message WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`, [s.userId])).rows);
  }

  /** Build with Alex: the request is read by fixed rules into one of five kinds of setting, or logged as a change request. Nothing is saved until the Owner approves. */
  @AnyUser()
  @Post('alex/build')
  @HttpCode(200)
  async build(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.person(req);
    const b = parse(z.object({ request: z.string().trim().min(3).max(2000) }).strict(), body, messagesOnly);
    const r = await interpretRequest(alexReader(), b.request);
    if ('unsupported' in r) {
      if (r.whyCode === 'unclear') return { outcome: 'unclear', message: r.why };
      const id = await this.run(req, (tx) => logChangeRequest(tx, req.actor, b.request, r.whyCode));
      return { outcome: 'change_request', id, message: `This needs ${r.why}, which takes a code change. It was logged as a change request and nothing was changed.` };
    }
    const mayMargin = await mayViewMargin(this.deps, req);
    return this.run(req, async (tx) => {
      const modules = await dbEntitlements(tx, this.deps.now).all();
      const p = await proposeChange(tx, { actor: workflowActor(req), label: req.actor, now: this.deps.now(), mayMargin, modules }, b.request, r.plan);
      return { outcome: 'proposed', id: p.id, kind: r.plan.kind, plan: r.plan, by: r.by, preview: p.preview, impact: p.impact, needs: 'The company Owner must approve this before anything is saved.' };
    });
  }

  @AnyUser()
  @Get('alex/changes')
  async changes(@Req() req: AuthedRequest) {
    const s = this.person(req);
    return this.run(req, async (tx) => ({
      changes: (await tx.query(`SELECT id, kind, request, payload, preview, impact, status, requested_by, decided_by, created_at FROM config_change WHERE ($1::boolean OR requested_by = $2) ORDER BY created_at DESC LIMIT 50`, [s.role === 'owner', req.actor])).rows,
      requests: (await tx.query(`SELECT id, request, why_code, status, created_at FROM change_request WHERE ($1::boolean OR requested_by = $2) ORDER BY created_at DESC LIMIT 50`, [s.role === 'owner', req.actor])).rows,
      can_approve: s.role === 'owner',
    }));
  }

  @AnyUser()
  @Post('alex/changes/:id/approve')
  @HttpCode(200)
  async approve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const s = this.person(req);
    try { return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => approveChange(tx, { label: req.actor, userId: s.userId, isAdmin: s.role === 'owner' }, id, this.deps.now))); }
    catch (e) {
      if (e instanceof ApprovalError) throw new ConflictException(`Nothing was changed: ${e.message}.`);
      if (e instanceof WorkflowError && e.code === 'forbidden') throw new ForbiddenException(e.message);
      return workflowHttpError(e);
    }
  }

  @AnyUser()
  @Post('alex/changes/:id/reject')
  @HttpCode(200)
  async reject(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const s = this.person(req);
    try { await this.run(req, (tx) => rejectChange(tx, { label: req.actor, isAdmin: s.role === 'owner' }, id)); } catch (e) { if (e instanceof ForbiddenException) throw e; throw e; }
    return { ok: true };
  }

  // ── what an approved setting gives the screens ──
  @Need('shipment.view')
  @Get('config/custom-fields')
  fields(@Req() req: AuthedRequest, @Query('entity') entity?: string, @Query('entity_id') entityId?: string) {
    return this.run(req, async (tx) => {
      const f = (await tx.query(`SELECT id, entity, key, label_en, label_ar, type, choices FROM custom_field WHERE active AND ($1::text IS NULL OR entity = $1) ORDER BY created_at`, [entity ?? null])).rows;
      const v = entityId && /^[0-9a-f-]{36}$/i.test(entityId) ? (await tx.query(`SELECT field_id, value FROM custom_value WHERE entity_id = $1`, [entityId])).rows : [];
      return f.map((x) => ({ ...x, value: v.find((y) => y.field_id === x.id)?.value ?? null }));
    });
  }

  @Need('job.work')
  @Post('config/custom-values')
  @HttpCode(200)
  async setValue(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ field_id: z.string().uuid(), entity_id: z.string().uuid(), value: z.string().max(500).nullable() }).strict(), body, messagesOnly);
    return this.run(req, async (tx) => {
      const f = (await tx.query(`SELECT entity, type, choices FROM custom_field WHERE id = $1 AND active`, [b.field_id])).rows[0];
      if (!f) throw new NotFoundException('Not found.');
      const visible = (await tx.query(`SELECT 1 FROM ${f.entity === 'job' ? 'job' : f.entity === 'shipment' ? 'shipment' : 'booking'} WHERE id = $1`, [b.entity_id])).rows[0];
      if (!visible) throw new NotFoundException('Not found.');
      const v = b.value?.trim() ?? null;
      if (v) {
        if (f.type === 'number' && !Number.isFinite(Number(v))) throw new BadRequestException('That is not a number.');
        if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('A date looks like 2026-12-31.');
        if (f.type === 'choice' && !(f.choices as string[]).includes(v)) throw new BadRequestException(`Choose one of: ${(f.choices as string[]).join(', ')}.`);
      }
      await tx.query(`INSERT INTO custom_value (tenant_id, field_id, entity_id, value, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4) ON CONFLICT (tenant_id, field_id, entity_id) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [b.field_id, b.entity_id, v, req.actor]);
      return { ok: true };
    });
  }

  @Need('shipment.view')
  @Get('config/saved-views')
  views(@Req() req: AuthedRequest, @Query('page') page?: string) {
    const s = this.person(req);
    return this.run(req, async (tx) => (await tx.query(`SELECT id, page, name, filters FROM saved_view WHERE (owner_user_id IS NULL OR owner_user_id = $1) AND ($2::text IS NULL OR page = $2) ORDER BY created_at`, [s.userId, page ?? null])).rows);
  }

  @Need('shipment.view')
  @Get('insights-snapshots')
  snapshots(@Req() req: AuthedRequest) {
    const s = this.person(req);
    return this.run(req, async (tx) => (await tx.query(`SELECT id, report, data, made_at FROM report_snapshot WHERE for_user = $1 ORDER BY made_at DESC LIMIT 20`, [s.userId])).rows);
  }

  @Need('shipment.view')
  @Get('config/kinds')
  kinds() { return { kinds: CONFIG_KINDS }; }
}
