import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { LOST_REASONS, LOST_REASON_CODES } from '@spot/outcome';
import { cancelRfq, handoverCsv, handoverPdf, handoverSheet, noteHandover, outcomeState, type HandoverKind, pauseRfq, recordOutcome, reopenRfq, resumeRfq } from '@spot/outcome/service';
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

  /**
   * The two hand-over documents (round 2.3), each a PDF and a CSV: OPERATIONS (no money at all) and ACCOUNTS (the sell price, the partner payables and the cost; never the markup, profit or margin). INTERNAL.
   * 404 when the RFQ is not visible (so never to the Owner or the Admin); a Manager who sees the RFQ may download them (read only); 409 when the RFQ was not won or no booking confirmation was sent yet.
   * Generated from stored rows at the moment of the download (no model, nothing kept); each download is on the timeline and in the audit log (handover.operations, handover.accounts).
   */
  private async document(req: AuthedRequest, id: string, kind: HandoverKind, format: 'pdf' | 'csv', res: Response) {
    if (!UUID.test(id)) throw notFound();
    const sheet = await this.run(req, id, false, async (tx) => {
      const s = await handoverSheet(tx, id);
      if (!s.legs.some((l) => l.confirmed)) throw new Coded(409, 'booking_not_confirmed', 'The hand-over documents are made once a booking confirmation has been sent for this RFQ.');
      await noteHandover(tx, req.actor, id, kind, format);
      return s;
    });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="Handover-${kind}-${sheet.reference}.csv"`);
      res.send(handoverCsv(kind, sheet));
      return;
    }
    let bytes: Uint8Array;
    try { bytes = await handoverPdf(kind, sheet); } catch (e) {
      if (e instanceof Error && e.name === 'PdfEngineMissing') throw new Coded(503, 'no_pdf_engine', e.message);
      throw e;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Handover-${kind}-${sheet.reference}.pdf"`);
    res.send(Buffer.from(bytes));
  }

  @Get('handover/operations.pdf') opsPdf(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'operations', 'pdf', res); }
  @Get('handover/operations.csv') opsCsv(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'operations', 'csv', res); }
  @Get('handover/accounts.pdf') accPdf(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'accounts', 'pdf', res); }
  @Get('handover/accounts.csv') accCsv(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'accounts', 'csv', res); }
}
