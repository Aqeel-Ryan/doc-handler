import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { DOC_TYPES } from '@marsa/kernel';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import {
  addHoliday, addItem, alsoHolds, changePromise, chaseNow, checklistView, deleteTemplate, draftRequest, ensureChecklist, getJob, listHolidays, listTemplates, loadSettings, markNotNeeded, markReceived,
  pauseItem, removeHoliday, removeItem, resumeItem, saveSettings, saveTemplate,
} from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { InModule } from '../../common/module.guard.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';

/**
 * The job's document checklist and the company's follow-up settings (docs/guides/document-followups.md). The checklist is read by anyone who can see the job and changed by the people who work it;
 * the follow-up settings, the holiday list and the templates are the Owner's. Every change is audit-logged.
 */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Settings = z.object({
  first_after_days: z.number().int().min(1).max(30).optional(), repeat_every_days: z.number().int().min(1).max(30).optional(), max_followups: z.number().int().min(1).max(10).optional(),
  weekend_days: z.array(z.number().int().min(0).max(6)).max(6).optional(), business_start: z.number().int().min(0).max(23).optional(), business_end: z.number().int().min(1).max(24).optional(), timezone: z.string().max(64).optional(),
}).strict();
const Template = z.object({ name: z.string().trim().min(2).max(120), mode: z.string().max(40).nullable().optional(), direction: z.enum(['import', 'export']).nullable().optional(), service: z.string().max(60).nullable().optional(), doc_types: z.array(z.enum(DOC_TYPES)).max(40) }).strict();
const ItemBody = z.object({ doc_type: z.enum(DOC_TYPES) }).strict();
const ItemAction = z.object({ action: z.enum(['received', 'not_needed', 'promise', 'pause', 'resume', 'chase_now']), date: Day.nullable().optional(), document_id: z.string().uuid().nullable().optional() }).strict();

@InModule('documents')
@Controller()
export class FollowupsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private owner(req: AuthedRequest) { if (req.session?.role !== 'owner') throw new ForbiddenException('Only an Owner changes the follow-up settings.'); }
  private async visible(req: AuthedRequest, id: string) {
    const actor = workflowActor(req);
    const j = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!j) throw new NotFoundException();
    return actor;
  }

  /** The checklist of a job: each document with its status and the single line the screen shows, the header counts and the next reminder. */
  @AnyUser()
  @Get('jobs/:id/checklist')
  async checklist(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.visible(req, id);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const j = (await tx.query(`SELECT current_department FROM job WHERE id = $1`, [id])).rows[0];
      if (j && j.current_department !== 'sales') await ensureChecklist(tx, id);
      return checklistView(tx, id);
    }));
  }

  @Need('job.work')
  @Post('jobs/:id/checklist/items')
  @HttpCode(200)
  async add(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = await this.visible(req, id); const b = parse(ItemBody, body, messagesOnly);
    try { await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => addItem(tx, actor, id, b.doc_type))); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }

  @Need('job.work')
  @Delete('jobs/:id/checklist/items/:item')
  @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('item', ParseUUIDPipe) item: string) {
    const actor = await this.visible(req, id);
    try { await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => removeItem(tx, actor, id, item))); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }

  /** The More menu: mark received, not needed, change the promised date, pause (with an optional resume date), resume, chase now. */
  @Need('job.work')
  @Post('jobs/:id/checklist/items/:item')
  @HttpCode(200)
  async act(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('item', ParseUUIDPipe) item: string, @Body() body: unknown) {
    const actor = await this.visible(req, id); const b = parse(ItemAction, body, messagesOnly);
    try {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
        switch (b.action) {
          case 'received': return markReceived(tx, actor, id, item, b.document_id ?? null);
          case 'not_needed': return markNotNeeded(tx, actor, id, item);
          case 'promise': if (!b.date) throw new NotFoundException(); return changePromise(tx, actor, id, item, b.date);
          case 'pause': return pauseItem(tx, actor, id, item, b.date ?? null);
          case 'resume': return resumeItem(tx, actor, id, item, new Date());
          case 'chase_now': return chaseNow(tx, actor, id, item, new Date());
        }
      }));
      return { ok: true };
    } catch (e) { workflowHttpError(e); }
  }

  /** "Request these documents": a draft listing what has not been asked for yet. A person reads it and sends it. */
  @Need('job.work')
  @Post('jobs/:id/checklist/request')
  @HttpCode(200)
  async request(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = await this.visible(req, id);
    try { return { message_id: await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => draftRequest(tx, actor, id))) }; } catch (e) { workflowHttpError(e); }
  }

  /** "This file also holds a packing list": one PDF with several documents ticks several items. */
  @Need('job.work')
  @Post('documents/:id/also')
  @HttpCode(200)
  async also(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req); const b = parse(ItemBody, body, messagesOnly);
    try { await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => alsoHolds(tx, actor, id, b.doc_type))); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }

  // ── the Owner's settings ──
  @AnyUser()
  @Get('settings/followups')
  async settings(@Req() req: AuthedRequest) {
    this.owner(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ ...(await loadSettings(tx)), holidays: await listHolidays(tx), templates: await listTemplates(tx) }));
  }
  @AnyUser()
  @Put('settings/followups')
  @HttpCode(200)
  async saveSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.owner(req); const actor = workflowActor(req); const b = parse(Settings, body, messagesOnly);
    try {
      return await withTenant(this.deps.db, req.tenantId, (tx) => saveSettings(tx, actor, { ...(b.first_after_days ? { firstAfterDays: b.first_after_days } : {}), ...(b.repeat_every_days ? { repeatEveryDays: b.repeat_every_days } : {}), ...(b.max_followups ? { maxFollowups: b.max_followups } : {}),
        ...(b.weekend_days ? { weekendDays: b.weekend_days } : {}), ...(b.business_start !== undefined ? { businessStart: b.business_start } : {}), ...(b.business_end ? { businessEnd: b.business_end } : {}), ...(b.timezone ? { timezone: b.timezone } : {}) }));
    } catch (e) { workflowHttpError(e); }
  }
  @AnyUser()
  @Post('settings/followups/holidays')
  @HttpCode(200)
  async holiday(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.owner(req); const actor = workflowActor(req); const b = parse(z.object({ day: Day, name: z.string().trim().min(1).max(120) }).strict(), body, messagesOnly);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => addHoliday(tx, actor, b.day, b.name)); return { ok: true }; } catch (e) { workflowHttpError(e); }
  }
  @AnyUser()
  @Delete('settings/followups/holidays/:day')
  @HttpCode(200)
  async unholiday(@Req() req: AuthedRequest, @Param('day') day: string) {
    this.owner(req); const actor = workflowActor(req); parse(Day, day, 'Enter the date as year-month-day.');
    await withTenant(this.deps.db, req.tenantId, (tx) => removeHoliday(tx, actor, day)); return { ok: true };
  }
  @AnyUser()
  @Post('settings/followups/templates')
  @HttpCode(200)
  async template(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.owner(req); const actor = workflowActor(req); const b = parse(Template.extend({ id: z.string().uuid().optional() }), body, messagesOnly);
    try { return { id: await withTenant(this.deps.db, req.tenantId, (tx) => saveTemplate(tx, actor, { id: b.id, name: b.name, mode: b.mode, direction: b.direction, service: b.service, docTypes: b.doc_types })) }; } catch (e) { workflowHttpError(e); }
  }
  @AnyUser()
  @Delete('settings/followups/templates/:id')
  @HttpCode(200)
  async untemplate(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    this.owner(req); const actor = workflowActor(req);
    await withTenant(this.deps.db, req.tenantId, (tx) => deleteTemplate(tx, actor, id)); return { ok: true };
  }
}
