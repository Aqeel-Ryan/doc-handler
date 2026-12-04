import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { LOST_REASONS, LOST_REASON_CODES } from '@spot/outcome';
import { cancelRfq, handoverCsv, handoverPdf, handoverSheet, noteHandover, outcomeState, pauseRfq, recordOutcome, reopenRfq, resumeRfq } from '@spot/outcome/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { sourcingError } from '../partners/partners.controller.ts';
import { mustEdit, UUID, visibleRfq } from '../quotation/rfq-access.ts';
import { notFound } from '../../common/errors.ts';

const outcomeBody = z.object({
  outcome: z.enum(['won', 'lost', 'cancelled']), reason_code: z.enum(LOST_REASON_CODES).nullable().optional(), reason_note: z.string().max(500).nullable().optional(), quote_id: z.string().regex(UUID).nullable().optional(),
}).strict();
const textBody = z.object({ reason: z.string().max(300).nullable().optional(), note: z.string().max(500).nullable().optional() }).strict();

/** How an RFQ ends (won, lost, cancelled), pausing it, reopening it and its hand-over sheet. An RFQ the person may not see is 404; changing it needs it to be theirs (403). Nothing here sends mail. */
@Controller('rfqs/:id')
export class OutcomeController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async run<T>(req: AuthedRequest, id: string, edit: boolean, fn: (tx: Tx, rfq: Record<string, any>) => Promise<T>): Promise<T> {
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const r = await visibleRfq(req, tx, id);
        if (edit) mustEdit(req, r);
        return fn(tx, r);
      });
    } catch (e) { return sourcingError(e); }
  }

  /** What the Outcome card shows. */
  @Get('outcome')
  one(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, false, async (tx, r) => {
      const s = await outcomeState(tx, id);
      const canEdit = (() => { try { mustEdit(req, r); return true; } catch { return false; } })();
      return { ...s, canEdit, reasons: LOST_REASONS };
    });
  }

  @Post('outcome') @HttpCode(200) @ViaAqeel('outcome')
  record(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(outcomeBody, body, 'Choose how it ended. A lost RFQ needs a reason from the list.');
    return this.run(req, id, true, async (tx) => (b.outcome === 'cancelled'
      ? cancelRfq(tx, req.actor, id, { reasonCode: b.reason_code ?? null, reasonNote: b.reason_note ?? null, now: this.deps.now() })
      : recordOutcome(tx, req.actor, id, { outcome: b.outcome, reasonCode: b.reason_code ?? null, reasonNote: b.reason_note ?? null, how: 'hand', quoteId: b.quote_id ?? null, now: this.deps.now() })));
  }

  @Post('pause') @HttpCode(200)
  pause(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(textBody, body);
    return this.run(req, id, true, (tx) => pauseRfq(tx, req.actor, id, { reason: b.reason ?? null, now: this.deps.now() }));
  }

  @Post('resume') @HttpCode(200)
  resume(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, true, (tx) => resumeRfq(tx, req.actor, id));
  }

  @Post('reopen') @HttpCode(200)
  reopen(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(textBody, body);
    return this.run(req, id, true, (tx) => reopenRfq(tx, req.actor, id, { note: b.note ?? null, now: this.deps.now() }));
  }

  /** The sheet for the next team, with cost and partner rates: INTERNAL. 404 when not visible, 409 when the RFQ was not won. */
  @Get('handover.pdf')
  async pdf(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) {
    if (!UUID.test(id)) throw notFound();
    const sheet = await this.run(req, id, false, async (tx) => { const s = await handoverSheet(tx, id); await noteHandover(tx, req.actor, id, 'pdf'); return s; });
    let bytes: Uint8Array;
    try { bytes = await handoverPdf(sheet); } catch (e) {
      if (e instanceof Error && e.name === 'PdfEngineMissing') throw new Coded(503, 'no_pdf_engine', e.message);
      throw e;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Handover-${sheet.reference}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(bytes));
  }

  @Get('handover.csv')
  async csv(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) {
    if (!UUID.test(id)) throw notFound();
    const sheet = await this.run(req, id, false, async (tx) => { const s = await handoverSheet(tx, id); await noteHandover(tx, req.actor, id, 'csv'); return s; });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Handover-${sheet.reference}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(handoverCsv(sheet));
  }
}
