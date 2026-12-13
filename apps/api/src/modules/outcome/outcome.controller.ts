import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { LOST_REASONS, LOST_REASON_CODES } from '@spot/outcome';
import { cancelRfq, draftHandoverMail, dropUnusedHandoverPdf, HandoverMailError, handoverKey, purgeCancelledHandoverFiles, handoverCsv, handoverMustBeInside, handoverPdf, handoverSheet, noteHandover, outcomeState, type HandoverKind, pauseRfq, recordOutcome, reopenRfq, resumeRfq } from '@spot/outcome/service';
import { dismiss, dismissCommon } from '@spot/intake/inbox';
import { sha256Hex } from '../send/bytes.ts';
import { storeFor } from '../send/doors.ts';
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
const mailBody = z.object({ to: z.string().trim().min(3).max(254) }).strict();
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

  /**
   * "Not an RFQ" (owner, 13 Dec 2026): reverses an RFQ that was made from a mail that is not a request. Only while nothing has gone out on it (no sent mail); the RFQ is closed as cancelled with the note
   * "Not an RFQ", unsent drafts are withdrawn, the mail is no longer linked to it, and it is marked "Not for us" for the person so it does not come back as a Possible RFQ. Mail already sent cannot be recalled: use Cancel.
   */
  @Post('not-an-rfq') @HttpCode(200)
  notAnRfq(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, true, async (tx, r) => {
      if (!['open', 'paused'].includes(String(r.status))) throw new Coded(409, 'closed', 'This RFQ is already closed.');
      if ((await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND status = 'sent' LIMIT 1`, [id])).rowCount) throw new Coded(409, 'already_sent', 'Mail has already gone out on this RFQ, so it cannot be undone here. Use Cancel.');
      const src = r.source_ledger_id ? (await tx.query(`SELECT l.mailbox_id, l.provider_ref, m.kind FROM inbound_ledger l LEFT JOIN mailbox m ON m.id = l.mailbox_id AND m.tenant_id = l.tenant_id WHERE l.id = $1`, [r.source_ledger_id])).rows[0] : null;
      await cancelRfq(tx, req.actor, id, { reasonCode: 'other', reasonNote: 'Not an RFQ', now: this.deps.now() });
      await tx.query(`UPDATE rfq SET not_an_rfq_at = now() WHERE id = $1`, [id]);   // the mail is unlinked by this mark (the identifier rows are append-only)
      if (src?.mailbox_id && src.provider_ref) {
        if (src.kind === 'common') await dismissCommon(tx, req.session.id, src.mailbox_id as string, src.provider_ref as string);
        else await dismiss(tx, req.session.id, src.mailbox_id as string, src.provider_ref as string);
      }
      return { ok: true };
    });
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
  async reopen(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(textBody, body);
    const r = await this.run(req, id, true, (tx) => reopenRfq(tx, req.actor, id, { note: b.note ?? null, now: this.deps.now() }));
    const store = storeFor(this.deps);
    if (store) await purgeCancelledHandoverFiles(this.deps.db, req.tenantId, store, id);   // an unsent hand-over draft was cancelled: its PDF goes (owner, round 3.3)
    return r;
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

  /**
   * DECISION 66: "Prepare mail" beside a hand-over download. Makes a DRAFT (kind 'handover') to ONE address INSIDE the company with the document's PDF attached; nothing is sent here. The coordinator reads it and
   * presses Send through the ONE Send route (POST /rfqs/:id/messages/:mid/send), which checks the address again. The RFQ must be theirs to work on (403 otherwise; 404 when not visible: never the Owner or the
   * Admin); a Manager reads the documents but prepares no mail. 422 outside_address / bad_address; 409 when not won or no booking confirmation was sent; 503 without a PDF engine or file storage.
   */
  private async prepareMail(req: AuthedRequest, id: string, kind: HandoverKind, body: unknown) {
    if (!UUID.test(id)) throw notFound();
    const b = parse(mailBody, body, 'Give the email address of a colleague inside the company.');
    const store = storeFor(this.deps);
    if (!store) throw new Coded(503, 'no_file_storage', 'File storage is not set up, so the document cannot be attached. Download it instead.');
    const inside = (e: unknown): never => { if (e instanceof HandoverMailError) throw new Coded(e.code === 'not_confirmed' ? 409 : 422, e.code === 'not_confirmed' ? 'booking_not_confirmed' : e.code, e.message, e.params); throw e; };
    // first the checks that need no PDF (visible, theirs, inside, won and confirmed): a refusal makes no file
    const sheet = await this.run(req, id, true, async (tx) => {
      try { await handoverMustBeInside(tx, [b.to.toLowerCase()]); } catch (e) { inside(e); }
      const s = await handoverSheet(tx, id);
      if (!s.legs.some((l) => l.confirmed)) throw new Coded(409, 'booking_not_confirmed', 'The hand-over documents are made once a booking confirmation has been sent for this RFQ.');
      return s;
    });
    let bytes: Uint8Array;
    try { bytes = await handoverPdf(kind, sheet); } catch (e) {
      if (e instanceof Error && e.name === 'PdfEngineMissing') throw new Coded(503, 'no_pdf_engine', e.message);
      throw e;
    }
    const sha = sha256Hex(bytes);
    const key = handoverKey(req.tenantId, id, kind, sha, this.deps.now());
    await store.put(key, bytes, 'application/pdf');
    let made: { messageId: string };
    try {
      made = await this.run(req, id, true, async (tx) => {
        try { return await draftHandoverMail(tx, { actor: req.actor, userId: req.session.id, rfqId: id, kind, to: b.to, sheet, pdf: { key, sha256: sha } }); } catch (e) { return inside(e); }
      });
    } catch (e) {
      await dropUnusedHandoverPdf(store, key);   // drafting failed after the PDF was stored: no draft holds it, so it goes now (owner, round 3.3; the sweep removes it if this fails)
      throw e;
    }
    await purgeCancelledHandoverFiles(this.deps.db, req.tenantId, store, id);   // the unsent draft this one replaced: its PDF goes (a failure is logged; the sweep tries again)
    return made;
  }
  @Post('handover/operations/mail') @HttpCode(200) opsMail(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) { return this.prepareMail(req, id, 'operations', body); }
  @Post('handover/accounts/mail') @HttpCode(200) accMail(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) { return this.prepareMail(req, id, 'accounts', body); }

  @Get('handover/operations.pdf') opsPdf(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'operations', 'pdf', res); }
  @Get('handover/operations.csv') opsCsv(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'operations', 'csv', res); }
  @Get('handover/accounts.pdf') accPdf(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'accounts', 'pdf', res); }
  @Get('handover/accounts.csv') accCsv(@Req() req: AuthedRequest, @Param('id') id: string, @Res() res: Response) { return this.document(req, id, 'accounts', 'csv', res); }
}
