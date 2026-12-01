import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@marsa/db';
import { dbEntitlements } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import {
  EMAIL_KINDS, emailLayersOf, emailTemplateHistory, peopleWithTemplates, personalTemplateOf, previewTemplate, templateWarnings, redraftWithLayer, resetEmailTemplate, saveEmailSignature, saveEmailTemplate, setEmailLocked, userSignature,
  type Who,
} from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { workflowHttpError, parse } from '../../common/http.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';
import { assertModuleFor, Core } from '../../common/module.guard.ts';

const Save = z.object({ subject: z.string().max(300), body: z.string().max(20000), signature: z.string().max(2000).nullish(), default_cc: z.array(z.string().max(200)).max(10).optional() }).strict();
const Preview = z.object({ subject: z.string().max(300), body: z.string().max(20000), job_id: z.string().uuid().nullish() }).strict();

/**
 * Email templates: a person's own, the company's (an Owner or Manager's, lockable) and the system default. These routes only change WORDS; every email is still a draft a person approves on the Send route,
 * from their own mailbox, in its thread. A template of an email type is available only to a company that has the module that sends it (checked here for each type, the same 403 as every route).
 */
@Core()
@Controller()
export class EmailTemplatesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private who(req: AuthedRequest): Who {
    if (!req.session) throw new ForbiddenException('Only a person has email templates.');
    return { label: req.actor, userId: req.session.userId, role: req.session.role };
  }
  private async kind(req: AuthedRequest, key: string) {
    const k = EMAIL_KINDS[key];
    if (!k) throw new ForbiddenException('This action is not available.');
    if (k.module !== 'core') await assertModuleFor(this.deps, req, k.module);
    return k;
  }
  private tx<R>(req: AuthedRequest, fn: Parameters<typeof withTenant<R>>[2]) { return withTenant(this.deps.db, req.tenantId, fn); }
  private async run<R>(fn: () => Promise<R>): Promise<R> { try { return await fn(); } catch (e) { return workflowHttpError(e); } }

  /** The email types this company can template (the ones whose module it has), each with where its wording comes from for this person in each language. */
  @AnyUser()
  @Get('settings/email-templates')
  async list(@Req() req: AuthedRequest) {
    const w = this.who(req);
    return this.tx(req, async (tx) => {
      const st = await dbEntitlements(tx, this.deps.now).statuses();
      const on = (m: string) => m === 'core' || st[m as keyof typeof st] === 'trial' || st[m as keyof typeof st] === 'active' || st[m as keyof typeof st] === 'grace';
      const out = [];
      for (const k of Object.values(EMAIL_KINDS).filter((x) => on(x.module))) {
        const langs: Record<string, unknown> = {};
        for (const l of k.languages) { const { company, user } = await emailLayersOf(tx, k.key, l, w.userId); langs[l] = { applies: company?.locked ? 'company' : user ? 'user' : company ? 'company' : 'default', company: !!company, locked: !!company?.locked, yours: !!user }; }
        out.push({ kind: k.key, label: k.label, module: k.module, languages: langs });
      }
      return out;
    });
  }

  @AnyUser()
  @Get('settings/email-templates/:kind/:lang')
  async one(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string) {
    const w = this.who(req); const k = await this.kind(req, kind);
    if (lang !== 'en' && lang !== 'ar') throw new ForbiddenException('This action is not available.');
    if (!k.languages.includes(lang)) throw new ForbiddenException('This email is only written in English.');
    return this.tx(req, async (tx) => {
      const { company, user } = await emailLayersOf(tx, kind, lang, w.userId);
      return { kind, label: k.label, lang, version: k.version, fields: k.fields.map(({ name, label, required }) => ({ name, label, required })), default: k.defaults[lang]!, company, yours: user, warnings: { company: company ? templateWarnings(kind, company) : [], yours: user ? templateWarnings(kind, user) : [] }, signature: await userSignature(tx, w.userId),
        applies: company?.locked ? 'company' : user ? 'user' : company ? 'company' : 'default', can_edit_company: w.role === 'owner' || w.role === 'manager' };
    });
  }

  @AnyUser()
  @Put('settings/email-templates/:kind/:lang/:scope')
  async save(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Param('scope') scope: string, @Body() body: unknown) {
    const w = this.who(req); await this.kind(req, kind);
    if (scope !== 'company' && scope !== 'user') throw new ForbiddenException('This action is not available.');
    const b = parse(Save, body);
    return this.run(() => this.tx(req, (tx) => saveEmailTemplate(tx, w, { kind, lang, scope, subject: b.subject, body: b.body, signature: b.signature ?? null, defaultCc: b.default_cc })));
  }

  @AnyUser()
  @Delete('settings/email-templates/:kind/:lang/:scope')
  @HttpCode(200)
  async reset(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Param('scope') scope: string) {
    const w = this.who(req); await this.kind(req, kind);
    if (scope !== 'company' && scope !== 'user') throw new ForbiddenException('This action is not available.');
    await this.run(() => this.tx(req, (tx) => resetEmailTemplate(tx, w, scope, kind, lang)));
    return { ok: true };
  }

  @AnyUser()
  @Post('settings/email-templates/:kind/:lang/lock')
  @HttpCode(200)
  async lock(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Body() body: unknown) {
    const w = this.who(req); await this.kind(req, kind);
    const b = parse(z.object({ locked: z.boolean() }).strict(), body);
    return this.run(() => this.tx(req, (tx) => setEmailLocked(tx, w, kind, lang, b.locked)));
  }

  @AnyUser()
  @Get('settings/email-templates/:kind/:lang/history')
  async history(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Query('scope') scope: string, @Query('user_id') ofUser?: string) {
    const w = this.who(req); await this.kind(req, kind);
    if (scope !== 'company' && scope !== 'user') throw new ForbiddenException('This action is not available.');
    if (ofUser !== undefined && !z.string().uuid().safeParse(ofUser).success) throw new ForbiddenException('This action is not available.');
    return this.run(() => this.tx(req, (tx) => emailTemplateHistory(tx, w, scope, kind, lang, ofUser)));
  }

  /** An Owner or Manager only: which people have made templates of their own (names and email types; no wording). */
  @AnyUser()
  @Get('settings/email-templates/people')
  async people(@Req() req: AuthedRequest) {
    const w = this.who(req);
    return this.run(() => this.tx(req, (tx) => peopleWithTemplates(tx, w)));
  }

  /** An Owner or Manager can READ another person's own template and its history (history: GET .../history?scope=user&user_id=...). They cannot change or reset it: those routes only ever act on the person signed in. */
  @AnyUser()
  @Get('settings/email-templates/:kind/:lang/of/:userId')
  async ofPerson(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Param('userId', ParseUUIDPipe) userId: string) {
    const w = this.who(req); await this.kind(req, kind);
    return this.run(() => this.tx(req, async (tx) => ({ kind, lang, user_id: userId, template: await personalTemplateOf(tx, w, userId, kind, lang) })));
  }

  /** The preview: the text being edited, rendered with a real job the person may see, or with sample data. */
  @AnyUser()
  @Post('settings/email-templates/:kind/:lang/preview')
  @HttpCode(200)
  async preview(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Body() body: unknown) {
    this.who(req); const k = await this.kind(req, kind);
    if (lang !== 'en' && lang !== 'ar') throw new ForbiddenException('This action is not available.');
    if (!k.languages.includes(lang)) throw new ForbiddenException('This email is only written in English.');
    const b = parse(Preview, body);
    return this.run(() => this.tx(req, (tx) => previewTemplate(tx, workflowActor(req), { kind, lang, subject: b.subject, body: b.body, jobId: b.job_id })));
  }

  @AnyUser()
  @Get('settings/email-signature')
  async signature(@Req() req: AuthedRequest) { const w = this.who(req); return this.tx(req, async (tx) => ({ signature: await userSignature(tx, w.userId) })); }

  @AnyUser()
  @Put('settings/email-signature')
  async saveSignature(@Req() req: AuthedRequest, @Body() body: unknown) {
    const w = this.who(req); const b = parse(z.object({ signature: z.string().max(2000) }).strict(), body);
    await this.run(() => this.tx(req, (tx) => saveEmailSignature(tx, w, b.signature)));
    return { ok: true };
  }

  /** The Template dropdown on a draft: write it again from the layer chosen. Recipients, mailbox and thread are not touched, and it is still only a draft. */
  @Need('job.work')   // the same right as editing the draft by hand (Sales staff have it; message.draft is Documentation, Operations and Customs only)
  @Post('job-messages/:id/template')
  @HttpCode(200)
  async redraft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.who(req);
    const b = parse(z.object({ layer: z.enum(['user', 'company', 'default']) }).strict(), body);
    return this.run(() => this.tx(req, (tx) => redraftWithLayer(tx, workflowActor(req), id, b.layer)));
  }
}
