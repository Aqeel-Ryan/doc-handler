import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { isCountryCode, normaliseCountry, withTenant } from '@spot/db';
import { audit, duplicateMarks, markNotDuplicate } from '@spot/kernel';
import { can } from '@spot/access';
import { screenPartner } from '@spot/sanctions/service';
import { addRoute, CAPABILITIES, MARKS, createPartner, getPartner, importPartners, listPartners, loadPortResolver, parsePartnerCsv, PARTNER_KINDS, PARTNER_TEMPLATE_CSV, removeRoute, setCapability, SourcingError, updatePartner, MODES } from '@spot/sourcing/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const sourcingError = (e: unknown): never => {
  if (e instanceof SourcingError) {
    const status = e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : e.code === 'refused' ? 422 : 409;
    throw new Coded(status, e.code === 'not_ready' ? 'not_ready' : e.code, e.message);
  }
  throw e;
};

const email = z.string().trim().toLowerCase().email();
const partnerBody = z.object({
  name: z.string().trim().min(1).max(160), emails: z.array(email).min(1).max(10), kind: z.enum(PARTNER_KINDS as unknown as [string, ...string[]]).optional(),
  language: z.enum(['en', 'ar']).optional(), country: z.preprocess(normaliseCountry, z.string().refine(isCountryCode, 'That is not a country code (two letters, for example QA).')).nullable().optional(), contact_name: z.string().trim().max(120).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional(),
});
const routeBody = z.object({
  mode: z.enum(MODES as unknown as [string, ...string[]]).nullable().optional(), origin_country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/), origin_locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/).nullable().optional(),
  destination_country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/), destination_locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/).nullable().optional(),
});

/** Freight partners and the routes they serve. Coordinators read and change them (partner.manage); nobody else. */
@Controller('partners')
export class PartnersController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'partner.manage')) throw forbidden('You cannot change freight partners.'); }

  @Get() list(@Req() req: AuthedRequest) {
    this.must(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const items = await listPartners(tx);
      const marks = await duplicateMarks(tx, 'partner', items.map((p) => p.id));
      return { items: items.map((p) => ({ ...p, possible_duplicates: (marks.get(p.id) ?? []).map((m) => ({ id: m.id, name: m.name, reason: m.reason })) })) };
    });
  }

  /** A person says two partners are NOT the same company: recorded with who and when, and the pair is never marked again. Nothing is merged or changed. */
  @Post(':id/not-duplicate') @HttpCode(200)
  async notDuplicate(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ otherId: z.string().uuid() }).strict(), body, 'Say which partner it is not a duplicate of.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await markNotDuplicate(tx, 'partner', req.session.id, id, b.otherId))) throw notFound();
      await audit(tx, { actor: req.actor, action: 'partner.not_duplicate', entity: 'partner', entityId: id, data: { other: b.otherId } });
      return { ok: true };
    });
  }

  @Get('template') @Header('Content-Type', 'text/csv; charset=utf-8')
  template(@Req() req: AuthedRequest) { this.must(req); return PARTNER_TEMPLATE_CSV; }

  @Post() async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const b = parse(partnerBody, body, 'Give the partner a name and at least one email address.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => { const p = await createPartner(tx, req.actor, b as never); await screenPartner(tx, req.actor, p.id, 'create'); return p; }).catch(sourcingError);
  }

  @Patch(':id') async patch(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    const b = parse(partnerBody.partial().extend({ active: z.boolean().optional() }).strict(), body, 'That change is not valid.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => { const before = b.name ? (await tx.query(`SELECT name FROM freight_partner WHERE id = $1`, [id])).rows[0]?.name : undefined; const p = await updatePartner(tx, req.actor, id, b as never); if (b.name && before !== undefined && before !== p.name) await screenPartner(tx, req.actor, p.id, 'rename'); return p; }).catch(sourcingError);
  }

  /** A person says whether a partner can handle reefer, dangerous goods or oversized cargo: yes, no, or unknown (clears the mark). It only orders the list of partners (decision 72). */
  @Post(':id/capability') @HttpCode(200) async capability(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ capability: z.enum(CAPABILITIES), mark: z.enum(MARKS) }).strict(), body, 'Say which capability and yes, no or unknown.');
    return withTenant(this.deps.db, req.tenantId, (tx) => setCapability(tx, req.actor, id, b.capability, b.mark)).catch(sourcingError);
  }

  @Post(':id/routes') async addRoute(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    const b = parse(routeBody, body, 'A route needs an origin and a destination country.');
    return withTenant(this.deps.db, req.tenantId, (tx) => addRoute(tx, req.actor, id, b as never)).catch(sourcingError);
  }

  @Delete('routes/:routeId') @HttpCode(200)
  async removeRoute(@Req() req: AuthedRequest, @Param('routeId') routeId: string) {
    this.must(req);
    if (!UUID.test(routeId)) throw notFound();
    await withTenant(this.deps.db, req.tenantId, (tx) => removeRoute(tx, req.actor, routeId)).catch(sourcingError);
    return { ok: true };
  }

  @Get(':id') async one(@Req() req: AuthedRequest, @Param('id') id: string) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    const p = await withTenant(this.deps.db, req.tenantId, (tx) => getPartner(tx, id));
    if (!p) throw notFound();
    return p;
  }

  /** What importing a file would do, written nowhere: the rows that read, and the rows that did not (by line, with why). */
  @Post('import/preview') @HttpCode(200)
  async preview(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const { csv } = parse(z.object({ csv: z.string().min(1).max(2_000_000) }), body, 'Send the file text.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = parsePartnerCsv(csv, await loadPortResolver(tx));
      const names = new Set(r.rows.map((x) => x.name.toLowerCase()));
      return { rows: r.rows.length, partners: names.size, problems: r.problems, sample: r.rows.slice(0, 20) };
    });
  }

  @Post('import') @HttpCode(200)
  async import(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const { csv } = parse(z.object({ csv: z.string().min(1).max(2_000_000) }), body, 'Send the file text.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = parsePartnerCsv(csv, await loadPortResolver(tx));
      // every partner the import added is screened (the same name check as a partner added by hand)
      const done = await importPartners(tx, r.rows, req.actor, r.problems.length, async (id) => screenPartner(tx, req.actor, id, 'create'));
      return { ...done, screened: done.screened ?? 0, hits: done.hits ?? 0 };
    }).catch(sourcingError);
  }
}
