import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { AI_SORTING_MODES, getPolicies, MAIL_BODY_STORAGE, setPolicies } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import {
  extractionV2Enabled, purgeAllDue, purgeCandidates, purgeShipment, setExtractionV2, setRetention, setSandbox, setTolerance, toleranceView, type Deps,
} from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { mapErrors, parse } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import * as S from '../../schemas.ts';
import { Platform } from '../../common/module.guard.ts';

const LIVE_PHRASE = 'SEND TO CUSTOMERS';
const Policies = z.object({ mail_body_storage: z.enum(MAIL_BODY_STORAGE).optional(), ai_sorting_mode: z.enum(AI_SORTING_MODES).optional(), shared_mailboxes_enabled: z.boolean().optional() }).strict();
const Sandbox = z.object({ sandbox: z.boolean(), confirm: z.string().optional() }).strict();

/** Rule tolerances, Sandbox/Live, retention, purge of archived shipments and the extraction v2 switch. */
@Platform()
@Controller()
export class SettingsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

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

  /** Owner only. Live needs the phrase typed back; every switch is audited. Sandbox is the default and can be turned back on at any time. */
  @Need('team.manage')
  @Post('settings/sandbox')
  @HttpCode(200)
  async sandbox(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Sandbox, body);
    if (!b.sandbox && b.confirm !== LIVE_PHRASE) throw new BadRequestException(`Type ${LIVE_PHRASE} to switch to Live.`);
    await withTenant(this.deps.db, req.tenantId, (tx) => setSandbox(tx, b.sandbox, req.actor));
    return { sandbox: b.sandbox };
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
