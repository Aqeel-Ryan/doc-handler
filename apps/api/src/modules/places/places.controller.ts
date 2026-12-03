import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { audit, loadPortResolver, saveCompanyAlias } from '@spot/kernel';
import { can } from '@spot/access';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const MODE = z.enum(['sea', 'air', 'road']).default('sea');

@Controller('places')
export class PlacesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Suggestions only: never an answer. */
  @Get('search')
  async search(@Req() req: AuthedRequest, @Query('q') q = '', @Query('mode') mode = 'sea', @Query('country') country?: string) {
    const m = MODE.parse(mode);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await loadPortResolver(tx);
      const hint = country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null;
      return r.suggest(q.slice(0, 120), hint, 10, m).map((s) => ({ code: s.code, name: s.name, country: s.country, functions: r.ref(s.code)?.functions ?? null }));
    });
  }

  @Post('resolve') @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ text: z.string().max(200), mode: MODE, country: z.string().regex(/^[A-Za-z]{2}$/).optional() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await loadPortResolver(tx);
      const x = r.resolve(b.text, b.country ?? null, b.mode);
      return { ...x, text: b.text };
    });
  }

  /** A person confirms what a written place means: the company remembers it (source "confirmed"). */
  @Post('confirm') @HttpCode(200)
  async confirm(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden();
    const b = parse(z.object({ written: z.string().trim().min(2).max(120), locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/) }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const saved = await saveCompanyAlias(tx, b.written, b.locode, req.actor, 'confirmed').catch((e: unknown) => { throw new Coded(422, 'unknown_place', e instanceof Error ? e.message : 'Unknown place.'); });
      await audit(tx, { actor: req.actor, action: 'place.alias_confirmed', entity: 'company_port_alias', data: { alias: saved.aliasNorm, locode: saved.locode } });
      return saved;
    });
  }
}
