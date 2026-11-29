import { BadRequestException, Body, ForbiddenException, ConflictException, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { AI_SORTING_MODES, getPolicies, MAIL_BODY_STORAGE, setPolicies } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import {
  extractionV2Enabled, listOwnVats, saveOwnVats, palletLimits, setPalletLimits, purgeAllDue, purgeCandidates, purgeShipment, setExtractionV2, setRetention, setTolerance, toleranceView, type Deps,
} from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { mapErrors, parse } from '../../common/http.ts';
import { AnyUser, Need, requireCan } from '../../common/permission.guard.ts';
import * as S from '../../schemas.ts';
import { Core } from '../../common/module.guard.ts';

const Policies = z.object({ mail_body_storage: z.enum(MAIL_BODY_STORAGE).optional(), ai_sorting_mode: z.enum(AI_SORTING_MODES).optional(), shared_mailboxes_enabled: z.boolean().optional() }).strict();

/** Rule tolerances, retention, purge of archived shipments and the extraction v2 switch. */
@Core()
@Controller()
export class SettingsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** The company's OWN VAT / tax numbers, one per country entity: an invoice whose seller's number is one of these is our own, any other makes it a supplier's (the title cannot tell). The Owner's. */
  @AnyUser()
  @Get('settings/vat-numbers')
  async ownVats(@Req() req: AuthedRequest) {
    if (req.session?.role !== 'owner' && req.session?.role !== 'manager') throw new ForbiddenException('Only an Owner or Manager sees the company\u2019s VAT numbers.');
    return withTenant(this.deps.db, req.tenantId, (tx) => listOwnVats(tx));
  }

  @AnyUser()
  @Put('settings/vat-numbers')
  async saveOwn(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (req.session?.role !== 'owner') throw new ForbiddenException('Only an Owner changes the company\u2019s VAT numbers.');
    const b = parse(z.object({ numbers: z.array(z.object({ country: z.string().trim().length(2), vat_no: z.string().trim().min(5).max(30) }).strict()).max(20) }).strict(), body);
    try { return await withTenant(this.deps.db, req.tenantId, (tx) => saveOwnVats(tx, req.actor, b.numbers)); } catch (e) { if ((e as { code?: string }).code === 'invalid') throw new BadRequestException((e as Error).message); throw e; }
  }

  @Need('settings.templates_rules')
  @Get('settings/tolerances')
  tolerances(@Req() req: AuthedRequest) {
    return toleranceView(this.deps.db, req.tenantId, this.deps.rules);
  }

  @Need('settings.templates_rules')
  @Post('settings/tolerances/:ruleId')
  @HttpCode(200)
  async saveTolerance(@Req() req: AuthedRequest, @Param('ruleId') ruleId: string, @Body() body: unknown) {
    const b = parse(S.ToleranceOverride, body);
    await requireCan(this.deps, req, 'settings.templates_rules', { part: 'rules' });
    try {
      return await setTolerance(this.deps.db, req.tenantId, this.deps.rules, ruleId, b, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('settings.templates_rules')
  @Delete('settings/tolerances/:ruleId')
  async resetTolerance(@Req() req: AuthedRequest, @Param('ruleId') ruleId: string) {
    await requireCan(this.deps, req, 'settings.templates_rules', { part: 'rules' });
    try {
      return await setTolerance(this.deps.db, req.tenantId, this.deps.rules, ruleId, null, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('records.purge')
  @Get('purge')
  purgePreview(@Req() req: AuthedRequest) {
    // Company-wide by nature (Owner only): the preview and the purge see the same set.
    return withoutViewer(() => purgeCandidates(this.deps, req.tenantId));
  }

  /**
   * Owner only. Default 5 years from the archive date. Shortening needs confirm_shorter: true and is
   * audited with a warning flag; 365 days (the old default) is one of the choices.
   */
  @Need('records.purge')
  @Post('settings/retention')
  @HttpCode(200)
  async setRetention(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.Retention, body);
    const r = await withTenant(this.deps.db, req.tenantId, (tx) => setRetention(tx, b.days, !!b.confirm_shorter, req.actor));
    if ('needsConfirm' in r) throw new ConflictException(`Shorter than now (${r.before} days): records become deletable sooner. Confirm to continue.`);
    return r;
  }

  @Need('records.purge')
  @Post('purge/shipments/:id')
  @HttpCode(200)
  async purgeOne(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await withoutViewer(() => purgeShipment(this.deps, req.tenantId, id, req.actor));
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('records.purge')
  @Post('purge/all')
  @HttpCode(200)
  async purgeEverything(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.PurgeAll, body);
    return withoutViewer(async () => {
      const { candidates } = await purgeCandidates(this.deps, req.tenantId);
      if (candidates.length !== b.expected_count) {
        throw new ConflictException(`${candidates.length} shipment(s) are due for purge, not ${b.expected_count}; reload the preview`);
      }
      return purgeAllDue(this.deps, req.tenantId, req.actor);
    });
  }

  @Need('team.manage')
  @Get('settings/extraction-v2')
  async extractionV2(@Req() req: AuthedRequest) {
    return { enabled: await extractionV2Enabled(this.deps.db, req.tenantId) };
  }

  /** Owner only. Off by default. Only changes how documents are read from now on; nothing is read again by itself. */
  @Need('team.manage')
  @Post('settings/extraction-v2')
  @HttpCode(200)
  async setV2(@Req() req: AuthedRequest, @Body() body: unknown) {
    return setExtractionV2(this.deps.db, req.tenantId, parse(S.ExtractionV2, body).enabled, req.actor);
  }

  /** Owner only. The most pallets a container of each length plausibly holds: the packages-per-container check warns above it. A typo catcher, so the defaults allow double-stacking. */
  @Need('team.manage')
  @Get('settings/pallet-limits')
  async palletLimitsGet(@Req() req: AuthedRequest) {
    return palletLimits(this.deps.db, req.tenantId);
  }

  @Need('team.manage')
  @Post('settings/pallet-limits')
  @HttpCode(200)
  async palletLimitsSet(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ '20': z.number().nullable().optional(), '40': z.number().nullable().optional(), '45': z.number().nullable().optional() }).strict(), body);
    try { await setPalletLimits(this.deps.db, req.tenantId, b as Record<string, number | null>, req.actor); } catch (e) { throw new BadRequestException((e as Error).message); }
    return palletLimits(this.deps.db, req.tenantId);
  }

  /** The Owner's company decisions (mail text kept, AI sorting mode, shared mailboxes), each with a safe default. */
  @Need('team.manage')
  @Get('settings/policies')
  policies(@Req() req: AuthedRequest) { return withTenant(this.deps.db, req.tenantId, (tx) => getPolicies(tx)); }

  @Need('team.manage')
  @Post('settings/policies')
  @HttpCode(200)
  setPolicies(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Policies, body);
    return withTenant(this.deps.db, req.tenantId, (tx) => setPolicies(tx, b, req.actor));
  }
}
