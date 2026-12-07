import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import {
  answerProtection, bookingState, confirmParties, draftBooking, markBookingSentByHand, markReplyRead, recordBookingDeclined, recordProtectionDeclined, refreshProtectionDraft, saveBookingDetails,
} from '@spot/outcome/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { sourcingError } from '../partners/partners.controller.ts';
import { claimIfUnassigned, mustEdit, UUID, visibleRfq } from '../quotation/rfq-access.ts';

/**
 * AFTER WON: the Booking card of a won RFQ (round 2.3; docs/plans/AFTER-WON.md as reconciled). Every route is on `rfqs/:id`: an RFQ the person may not see is 404 (another coordinator, the Owner, the Admin, another
 * company), a Manager reads it and changes nothing (403), and a change needs the RFQ to be the person's (an unassigned RFQ is claimed by the first act: decision 44d). NOTHING here sends mail: a draft is made by the
 * click and sent through the one Send route (apps/api/src/modules/send). Aqeel has no tool for any of it (the protection policy and the reply tick are person acts on this screen).
 */
const code = z.object({ code: z.string().min(1).max(40) }).strict();
const answer = z.object({ answer: z.enum(['yes', 'no']), reason_code: z.string().max(40).nullable().optional(), note: z.string().max(300).nullable().optional() }).strict();
const details = z.object({ booking_number: z.string().max(60).nullable().optional(), vessel_voyage: z.string().max(120).nullable().optional(), sailing_date: z.string().max(10).nullable().optional(), cutoff_note: z.string().max(300).nullable().optional() }).strict();

@Controller('rfqs/:id/booking')
export class BookingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async run<T>(req: AuthedRequest, id: string, edit: boolean, fn: (tx: Tx) => Promise<T>, legId?: string): Promise<T> {
    if (legId !== undefined && !UUID.test(legId)) throw notFound();
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const r = await visibleRfq(req, tx, id);
        if (edit) { mustEdit(req, r); await claimIfUnassigned(tx, req, id); }
        if (legId !== undefined && !(await tx.query(`SELECT 1 FROM booking_leg WHERE id = $1 AND rfq_id = $2`, [legId, id])).rowCount) throw notFound();   // another RFQ's leg is not there
        return fn(tx);
      });
    } catch (e) { return sourcingError(e); }
  }

  /** What the Booking card shows (stored rows only; it writes nothing). */
  @Get()
  state(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, false, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      let canEdit = true; try { mustEdit(req, rfq); } catch { canEdit = false; }
      const state = await bookingState(tx, id, req.session.id);
      // a hand-over mail is mail: a Manager reads the RFQ, never its mail (not even who it went to; W3 review 3.0, as send.controller)
      return { ...state, handoverMails: req.session.role === 'manager' ? [] : state.handoverMails, canEdit };
    });
  }

  @Post('legs/:leg/protection') @HttpCode(200)
  protection(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string, @Body() body: unknown) {
    const b = parse(answer, body, 'Answer yes or no. A no needs a reason from the list.');
    return this.run(req, id, true, (tx) => answerProtection(tx, req.actor, leg, { answer: b.answer, reasonCode: b.reason_code ?? null, note: b.note ?? null, now: this.deps.now() }), leg);
  }

  @Post('legs/:leg/refresh-protection') @HttpCode(200)
  refresh(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string) {
    return this.run(req, id, true, (tx) => refreshProtectionDraft(tx, req.actor, leg), leg);
  }

  @Post('legs/:leg/reply-read') @HttpCode(200)
  replyRead(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string) {
    return this.run(req, id, true, async (tx) => { await markReplyRead(tx, req.actor, leg, this.deps.now()); return { ok: true }; }, leg);
  }

  @Post('legs/:leg/protection-declined') @HttpCode(200)
  protectionDeclined(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string, @Body() body: unknown) {
    const b = parse(code, body, 'Choose why the partner declined.');
    return this.run(req, id, true, async (tx) => { await recordProtectionDeclined(tx, req.actor, leg, b.code, this.deps.now()); return { ok: true }; }, leg);
  }

  /** "Write the booking confirmation": a DRAFT to this partner. Nothing is sent. */
  @Post('legs/:leg/draft') @HttpCode(200)
  draft(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string) {
    return this.run(req, id, true, (tx) => draftBooking(tx, req.actor, leg, { now: this.deps.now() }), leg);
  }

  @Post('legs/:leg/booking-declined') @HttpCode(200)
  bookingDeclined(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string, @Body() body: unknown) {
    const b = parse(code, body, 'Choose why the partner declined.');
    return this.run(req, id, true, async (tx) => { await recordBookingDeclined(tx, req.actor, leg, b.code, this.deps.now()); return { ok: true }; }, leg);
  }

  @Post('legs/:leg/details') @HttpCode(200)
  details(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string, @Body() body: unknown) {
    const b = parse(details, body, 'Those details are not valid.');
    return this.run(req, id, true, async (tx) => { await saveBookingDetails(tx, req.actor, leg, { bookingNumber: b.booking_number ?? null, vesselVoyage: b.vessel_voyage ?? null, sailingDate: b.sailing_date ?? null, cutoffNote: b.cutoff_note ?? null }); return { ok: true }; }, leg);
  }

  /** "I sent it myself" (decision 42): recorded; no mail is made. */
  @Post('legs/:leg/sent-by-hand') @HttpCode(200)
  byHand(@Req() req: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string) {
    return this.run(req, id, true, async (tx) => { await markBookingSentByHand(tx, req.actor, leg, this.deps.now()); return { ok: true }; }, leg);
  }

  /** "Looks right": the shipper and consignee on the RFQ are confirmed once. */
  @Post('parties/confirm') @HttpCode(200)
  parties(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, true, (tx) => confirmParties(tx, req.actor, id));
  }
}
