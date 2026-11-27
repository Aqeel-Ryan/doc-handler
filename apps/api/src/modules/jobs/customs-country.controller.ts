import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { COUNTRY_NAMES, TEMPLATE_COUNTRIES } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { clearanceCountry, disableCountry, enabledCountries, enableCountry, latestProfile, overrideClearanceCountry, profileHistory, rulesForJob, saveProfile } from '@marsa/module-workflow';
import { editionFor, listEditions, lookupTariffFor } from '@marsa/module-requirements';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Enable = z.object({ enabled: z.boolean() }).strict();
const Field = z.object({ value: z.union([z.string().max(500), z.number(), z.boolean(), z.array(z.string().max(200)).max(50), z.null()]), source: z.string().trim().min(1).max(300), as_of: z.string().max(10).nullable() }).strict();
const Profile = z.object({ fields: z.record(z.string().max(60), Field), note: z.string().trim().max(300).nullable().optional() }).strict();
const Override = z.object({ country: z.string().trim().length(2).nullable(), reason: z.string().trim().min(3).max(300) }).strict();

/**
 * Customs country profiles: which countries the company clears in (Owner), each country's rules as versioned data, the clearance country of a job (derived from its port; a
 * person with declaration rights can override it with a reason), and the tariff edition that answers for it.
 */
@InModule('customs')
@Controller()
export class CustomsCountryController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private owner(req: AuthedRequest) { if (req.session?.role !== 'owner') throw new ForbiddenException('Only an Owner chooses the countries and edits their rules.'); return req.session.userId ? `user:${req.session.userId}` : 'owner'; }
  private tx<R>(req: AuthedRequest, fn: Parameters<typeof withTenant<R>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)); }

  @Need('job.view')
  @Get('customs/countries')
  countries(@Req() req: AuthedRequest) {
    return this.tx(req, async (tx) => {
      const on = await enabledCountries(tx);
      const list = [...new Set([...TEMPLATE_COUNTRIES, ...on])];
      return Promise.all(list.map(async (c) => {
        const p = await latestProfile(tx, c);
        const ed = await editionFor(tx, c, new Date());
        return { country: c, name: COUNTRY_NAMES[c] ?? c, enabled: on.includes(c), has_template: (TEMPLATE_COUNTRIES as readonly string[]).includes(c), profile: p ? { id: p.id, version: p.version, fields: p.fields, note: p.note, created_by: p.created_by, created_at: p.created_at } : null, tariff_edition: ed };
      }));
    });
  }

  @Need('job.view')
  @Put('customs/countries/:cc')
  async setEnabled(@Req() req: AuthedRequest, @Param('cc') cc: string, @Body() body: unknown) {
    const actor = this.owner(req);
    const b = parse(Enable, body, messagesOnly);
    try { await this.tx(req, (tx) => (b.enabled ? enableCountry(tx, actor, cc) : disableCountry(tx, actor, cc))); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Get('customs/countries/:cc/profile')
  history(@Req() req: AuthedRequest, @Param('cc') cc: string) {
    this.owner(req);
    return this.tx(req, (tx) => profileHistory(tx, cc)).catch((e) => workflowHttpError(e));
  }

  @Need('job.view')
  @Post('customs/countries/:cc/profile')
  @HttpCode(200)
  async saveProfile(@Req() req: AuthedRequest, @Param('cc') cc: string, @Body() body: unknown) {
    const actor = this.owner(req);
    const b = parse(Profile, body, messagesOnly);
    try { return await this.tx(req, (tx) => saveProfile(tx, actor, cc, b.fields, b.note ?? null)); } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Get('customs/tariff-editions')
  editions(@Req() req: AuthedRequest) { return this.tx(req, (tx) => listEditions(tx)); }

  /** One job's customs country: where it came from, and the rules that apply (or "No rules configured for ..."). */
  @Need('job.view')
  @Get('jobs/:id/customs-country')
  async ofJob(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [id])).rows[0]) throw new NotFoundException('Not found.');
      const cc = await clearanceCountry(tx, id);
      const r = await rulesForJob(tx, id);
      const d = (await tx.query(`SELECT d.country, v.version FROM customs_declaration d LEFT JOIN country_profile_version v ON v.id = d.profile_version_id WHERE d.job_id = $1`, [id])).rows[0];
      return { declaration: d ? { country: d.country ? String(d.country).trim() : null, profile_version: d.version ?? null } : null, country: cc.country, name: cc.country ? (COUNTRY_NAMES[cc.country] ?? cc.country) : null, source: cc.source, port: cc.port, reason: cc.reason, rules: r.status === 'ok' ? { status: 'ok', version: r.profile.version, fields: r.profile.fields } : { status: 'no_rules', message: r.message } };
    });
  }

  @Need('declaration.file')
  @Post('jobs/:id/customs-country')
  @HttpCode(200)
  async override(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Override, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => overrideClearanceCountry(tx, actor, id, b.country?.toUpperCase() ?? null, b.reason)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  /** A code in the tariff edition of a country (by day). */
  @Need('shipment.view')
  @Get('customs/tariff/:country/:code')
  tariff(@Req() req: AuthedRequest, @Param('country') country: string, @Param('code') code: string, @Query('on') on?: string) {
    return this.tx(req, (tx) => lookupTariffFor(tx, country.toUpperCase(), code, on ? new Date(on) : new Date()));
  }
}
