import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql, type Viewer } from '@spot/kernel';
import { SHEET_MODES, templateCsv, type SheetMode } from '@spot/rates';
import { activateSheet, createSheet, discardDraft, getSheet, listSheets, previewSheet, RatesError, sheetQuotesFor } from '@spot/rates/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ratesError = (e: unknown): never => {
  if (e instanceof RatesError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422, e.code, e.message, e.params as Record<string, string | number>);
  throw e;
};
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const sheetBody = z.object({
  name: z.string().trim().min(2).max(120), mode: z.enum(SHEET_MODES), currency: z.string().trim().length(3), csv: z.string().min(1).max(900_000),
  validFrom: date.nullable().optional(), validTo: date.nullable().optional(), note: z.string().trim().max(300).nullable().optional(), skipProblems: z.boolean().optional(),
}).strict();

/** The company's own rate sheets: anyone signed in reads them; the Owner and coordinators (rates.manage) upload, activate and throw away drafts. A sheet never prices a quotation on its own: it becomes a quote on an RFQ only when a person presses "Use my rate sheets". */
@Controller()
export class RatesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'rates.manage')) throw forbidden('You cannot change rate sheets.'); }
  private in<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>) { return withTenant(this.deps.db, req.tenantId, fn).catch(ratesError); }

  @Get('rates/sheets') list(@Req() req: AuthedRequest) {
    return this.in(req, async (tx) => ({ items: await listSheets(tx), canManage: can(req.session, 'rates.manage') }));
  }

  @Get('rates/template') @Header('Content-Type', 'text/csv; charset=utf-8')
  template(@Query('mode') mode: string) {
    if (!(SHEET_MODES as readonly string[]).includes(mode)) throw new Coded(400, 'invalid', 'Choose the mode of the sheet: FCL, LCL, AIR, FTL or LTL.');
    return templateCsv(mode as SheetMode);
  }

  /** Reads the file and says what an import would do. Writes nothing. */
  @Post('rates/sheets/preview') @HttpCode(200)
  preview(@Req() req: AuthedRequest, @Body() b: unknown) {
    this.must(req);
    const x = parse(sheetBody, b, 'Give the sheet a name, its mode and currency, and the file.');
    return this.in(req, (tx) => previewSheet(tx, x));
  }

  /** Creates a DRAFT sheet (version + 1 when the name exists). Nothing is used until it is activated. */
  @Post('rates/sheets') @HttpCode(200)
  create(@Req() req: AuthedRequest, @Body() b: unknown) {
    this.must(req);
    const x = parse(sheetBody, b, 'Give the sheet a name, its mode and currency, and the file.');
    return this.in(req, (tx) => createSheet(tx, req.actor, x));
  }

  @Get('rates/sheets/:id') one(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return this.in(req, (tx) => getSheet(tx, id));
  }

  @Post('rates/sheets/:id/activate') @HttpCode(200)
  activate(@Req() req: AuthedRequest, @Param('id') id: string) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    return this.in(req, async (tx) => {
      const zone = (await tx.query(`SELECT timezone FROM company_setting`)).rows[0]?.timezone ?? 'UTC';
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(this.deps.now());
      return activateSheet(tx, req.actor, id, { today });
    });
  }

  @Delete('rates/sheets/:id') @HttpCode(200)
  async discard(@Req() req: AuthedRequest, @Param('id') id: string) {
    this.must(req);
    if (!UUID.test(id)) throw notFound();
    await this.in(req, (tx) => discardDraft(tx, req.actor, id));
    return { ok: true };
  }

  /** "Use my rate sheets": prices the RFQ's lane from the active sheets and writes the quotes (labelled with the sheet). The RFQ must be one the person may see (else 404) and may change (else 403). */
  @Post('rfqs/:id/sourcing/sheet-quotes') @HttpCode(200)
  sheetQuotes(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return this.in(req, async (tx) => {
      const vis = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
      const v: Viewer = { userId: req.session.id, role: req.session.role, visibility: vis };
      const r = (await tx.query(`SELECT r.* FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0] as Record<string, any> | undefined;
      if (!r) throw notFound();
      if (!canEditRfq({ userId: req.session.id, role: req.session.role }, { assignee_id: r.assignee_id, created_by_id: r.created_by_id, forwarded_by_id: r.forwarded_by_id, requested_by_id: r.requested_by_id, passed_from_id: r.passed_from_id })) throw forbidden('This RFQ is not yours to change.');
      return sheetQuotesFor(tx, id, { actor: req.actor, now: this.deps.now() });
    });
  }
}
