import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql } from '@spot/kernel';
import { NotReady } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';
import { readPartnerReply, totalFor } from '@spot/sourcing/quote';
import { isStuckSending } from '@spot/quoting/send';
import { makeReadImages, withImageChecks } from '@spot/vision';
import {
  loadRfqLanes, assignQuoteLanes, closeSourcing, confirmImageQuote, correctQuote, discardRequestDraft, draftFollowup, editRequestDraft, enterQuoteByHand, extendSourcing, listQuotes, listReplies, partnersStillHolding, pasteReply, pickReplyOption, replyFile, reviseRequests, rereadReply, startSourcing, suggestPartners,
} from '@spot/sourcing/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { peopleOf, viewerOf } from '../quotation/rfq-access.ts';
import { parse } from '../../common/zod.ts';
import { guardedStore } from '../../common/storage.ts';
import { sourcingError } from '../partners/partners.controller.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNITS = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'lump_sum'] as const;
const laneIdsBody = z.array(z.string().uuid()).min(1).max(2);
const quoteBody = z.object({
  /** Which lane(s) the price covers: required on a two-lane RFQ (both = a through rate); optional on a one-lane RFQ; any lane named must be a lane of this RFQ (else 400). */
  laneIds: laneIdsBody.optional(),
  currency: z.string().trim().min(1).max(30), unit_amount: z.number().positive().max(1e9), unit: z.enum(UNITS), unit_said: z.string().trim().max(60).nullable().optional(),
  transit_days: z.number().int().positive().max(365).nullable().optional(), etd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  carrier: z.string().trim().max(120).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional(),
  routing: z.enum(['direct', 'via_hub']).nullable().optional(), via_port: z.string().trim().max(120).nullable().optional(),
  coverage: z.object({ from: z.enum(['port', 'airport', 'door']).nullable(), to: z.enum(['port', 'airport', 'door']).nullable(), covers_to: z.string().trim().max(120).nullable(), text: z.string().trim().max(300).nullable() }).nullable().optional(),
  /** What the typed price covers (freight is the default when absent on entry). At least one must be ticked. */
  covers: z.object({ origin: z.boolean(), freight: z.boolean(), destination: z.boolean() }).optional(),
  /** Charge lines the person typed, by section. */
  hand_charges: z.array(z.object({
    section: z.enum(['origin', 'freight', 'destination', 'other']), label: z.string().trim().min(1).max(120), amount: z.number().positive().max(1e9),
    currency: z.string().trim().min(1).max(30), basis: z.enum(['flat', 'per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_bl', 'per_shipment', 'per_awb']).default('flat'),
  })).max(40).optional(),
});

async function sourcingLanes(tx: Tx, rfqId: string) {
  return (await loadRfqLanes(tx, rfqId)).map((l) => ({ id: l.id, seq: l.seq, mode: l.mode, origin: l.originName, originLocode: l.originLocode, destination: l.destName, destLocode: l.destLocode }));
}

/** Partner requests, their replies and the quotes read from them, for one RFQ. The RFQ must be one the person may see (else 404); changes need the RFQ to be theirs. Nothing here sends mail. */
@Controller('rfqs/:id/sourcing')
export class SourcingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async visible(req: AuthedRequest, tx: Tx, id: string) {
    if (!UUID.test(id)) throw notFound();
    const r = (await tx.query(`SELECT r.* FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(viewerOf(req), 1)}`, [req.session.id, id])).rows[0];
    if (!r) throw notFound();
    return r as Record<string, any>;
  }
  private mustEdit(req: AuthedRequest, r: Record<string, any>) {
    if (!canEditRfq(viewerOf(req), peopleOf(r))) throw forbidden('This RFQ is not yours to change.');
  }
  private async run<T>(req: AuthedRequest, id: string, edit: boolean, fn: (tx: Tx, rfq: Record<string, any>) => Promise<T>): Promise<T> {
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const r = await this.visible(req, tx, id);
        if (edit) this.mustEdit(req, r);
        return fn(tx, r);
      });
    } catch (e) {
      if (e instanceof NotReady) throw new Coded(409, 'not_ready', e.message, { missing: e.missing });
      return sourcingError(e);
    }
  }
  private replyDeps() {
    return { readReply: readPartnerReply, totalFor, store: this.deps.files?.store as never, scanner: this.deps.files?.scanner as never, reader: this.deps.reader ?? null, readImages: makeReadImages(this.deps.reader ?? null), now: this.deps.now() };
  }

  /** Everything the Sourcing section shows. */
  @Get() one(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, false, async (tx, r) => {
      const messages = (await tx.query(
        `SELECT m.id, m.status, m.lane_ids, m.lane_id, m.partner_id, p.name AS partner_name, m.kind, m.to_addrs, m.subject, m.body, m.language, m.reminders_sent, m.chase_stopped_at, m.created_at, m.sent_at, m.claimed_at
         FROM rfq_message m JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
         WHERE m.rfq_id = $1 AND m.kind IN ('partner_request', 'partner_reminder', 'partner_followup') AND m.status <> 'cancelled' ORDER BY m.created_at`, [id])).rows;
      // "Close and compare" is offered only when closeSourcing would allow it: the RFQ is open and at sourcing, and a price has come in or the deadline has passed (the rule of closeSourcing)
      const received = Number((await tx.query(`SELECT count(*) AS n FROM partner_quote WHERE rfq_id = $1 AND status = 'received' AND NOT needs_lane`, [id])).rows[0].n);
      const passed = !!r.rfq_deadline && new Date(r.rfq_deadline) <= this.deps.now();
      const canClose = r.status === 'open' && r.stage === 'sourcing' && (received > 0 || passed);
      return {
        stage: r.stage, startedAt: r.sourcing_started_at, deadline: r.rfq_deadline, canClose,
        // the company's quotation currency: the hand-entered price form starts on it (empty when none is set)
        quoteCurrency: ((await tx.query(`SELECT trim(quote_currency) AS c FROM company_setting LIMIT 1`)).rows[0]?.c as string | null | undefined) || null,
        lanes: await sourcingLanes(tx, id),
        suggestions: await suggestPartners(tx, id).catch(() => []),
        requests: messages.map((m) => ({ id: m.id, laneIds: (m.lane_ids as string[] | null) ?? (m.lane_id ? [m.lane_id as string] : []), status: m.status, kind: m.kind, partnerId: m.partner_id, partnerName: m.partner_name, to: m.to_addrs, subject: m.subject, body: m.body, language: m.language, remindersSent: m.reminders_sent, chaseStopped: !!m.chase_stopped_at, sentAt: m.sent_at, stuck: isStuckSending(m.status, m.claimed_at, this.deps.now()) })),
        // round 4.0: each unconfirmed image-read quote carries its reading checks (rule 7 (b) arithmetic, the second reading, far from earlier confirmed quotes on this lane): flags only, no figure changed
        replies: await listReplies(tx, id), quotes: await withImageChecks(tx, await listQuotes(tx, id), viewerOf(req)), holding: await partnersStillHolding(tx, id),
      };
    });
  }

  /** Draft one request per chosen partner (default: every match). Refused with the missing fields when the lane is not ready. Drafts only: nothing is sent. */
  @Post('start') @HttpCode(200)
  start(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ partnerIds: z.array(z.string().uuid()).max(100).optional() }), body ?? {}, 'That list of partners is not valid.');
    return this.run(req, id, true, (tx) => startSourcing(tx, req.actor, id, { partnerIds: b.partnerIds, now: this.deps.now() }));
  }

  @Patch('drafts/:mid')
  editDraft(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string, @Body() body: unknown) {
    if (!UUID.test(mid)) throw notFound();
    const b = parse(z.object({ subject: z.string().trim().min(1).max(300).optional(), body: z.string().min(1).max(20000).optional(), to: z.array(z.string().trim().toLowerCase().email()).min(1).max(10).optional(), manual: z.boolean().optional() }).strict(), body, 'That edit is not valid.');
    return this.run(req, id, true, (tx) => editRequestDraft(tx, req.actor, mid, b, id));
  }

  @Post('drafts/:mid/discard') @HttpCode(200)
  async discard(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    if (!UUID.test(mid)) throw notFound();
    await this.run(req, id, true, (tx) => discardRequestDraft(tx, req.actor, mid, id));
    return { ok: true };
  }

  @Post('extend') @HttpCode(200) @ViaAqeel('extend')
  extend(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ hours: z.number().int().min(1).max(720).optional() }), body ?? {}, 'Give a number of hours.');
    return this.run(req, id, true, (tx) => extendSourcing(tx, req.actor, id, { hours: b.hours, now: this.deps.now() }));
  }

  @Post('close') @HttpCode(200)
  close(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, true, (tx) => closeSourcing(tx, req.actor, id, { now: this.deps.now() })); }

  /** A reply the coordinator received another way, pasted in: stored and read like a mail. */
  @Post('replies') @HttpCode(200)
  paste(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ partnerId: z.string().uuid(), text: z.string().trim().min(1).max(60000), laneIds: laneIdsBody.optional() }), body, 'Choose the partner and paste the reply.');
    return this.run(req, id, true, (tx) => runWithUsage({ tenantId: req.tenantId, rfqId: id }, () => pasteReply(tx, req.actor, id, b.partnerId, b.text, this.replyDeps(), { laneIds: b.laneIds })));
  }

  @Post('replies/:rid/reread') @HttpCode(200)
  reread(@Req() req: AuthedRequest, @Param('id') id: string, @Param('rid') rid: string) {
    if (!UUID.test(rid)) throw notFound();
    return this.run(req, id, true, (tx) => runWithUsage({ tenantId: req.tenantId, rfqId: id }, () => rereadReply(tx, req.actor, rid, this.replyDeps(), id)));
  }

  /** The one-click choice on a reply read as options because one figure was ambiguous (3.700): creates the quote from the chosen option. 409 for any other options reply and for a second pick. */
  @Post('replies/:rid/pick') @HttpCode(200)
  pick(@Req() req: AuthedRequest, @Param('id') id: string, @Param('rid') rid: string, @Body() body: unknown) {
    if (!UUID.test(rid)) throw notFound();
    const b = parse(z.object({ index: z.number().int().min(0).max(200), laneIds: laneIdsBody.optional(), currency: z.string().max(20).optional() }), body, 'Choose one of the options.');
    return this.run(req, id, true, (tx) => pickReplyOption(tx, req.actor, rid, b.index, { totalFor, rfqId: id, now: this.deps.now(), laneIds: b.laneIds, currency: b.currency }));
  }

  @Post('replies/:rid/followup') @HttpCode(200)
  followup(@Req() req: AuthedRequest, @Param('id') id: string, @Param('rid') rid: string, @Body() body: unknown) {
    if (!UUID.test(rid)) throw notFound();
    const b = parse(z.object({ text: z.string().trim().max(5000).optional() }), body ?? {}, 'That text is not valid.');
    return this.run(req, id, true, (tx) => draftFollowup(tx, req.actor, rid, b.text, id));
  }

  @Get('replies/:rid/files/:fid')
  async file(@Req() req: AuthedRequest, @Param('id') id: string, @Param('rid') rid: string, @Param('fid') fid: string, @Res() res: Response) {
    if (!UUID.test(rid) || !UUID.test(fid)) throw notFound();
    const f = await this.run(req, id, false, (tx) => replyFile(tx, id, rid, fid));
    if (!this.deps.files) throw new Coded(503, 'no_storage', 'File storage is not available right now.');
    const bytes = await guardedStore(this.deps.files.store).get(f.object_key);
    res.setHeader('Content-Type', f.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(bytes));
  }

  /** A quote a person typed in (the partner said it on the phone, or the reader could not read it). */
  @Post('quotes') @HttpCode(200)
  byHand(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(quoteBody.extend({ partnerId: z.string().uuid(), replyId: z.string().uuid().nullable().optional() }), body, 'Check the quote: currency, price and unit are needed.');
    const { partnerId, replyId, ...q } = b;
    return this.run(req, id, true, (tx) => enterQuoteByHand(tx, req.actor, id, partnerId, q as never, { totalFor, replyId: replyId ?? null, now: this.deps.now() }));
  }

  /** A person says which lane(s) a quote read from a two-lane request prices (one lane, or both = a through rate). Until then it is not compared. */
  @Post('quotes/:qid/lanes') @HttpCode(200)
  lanes(@Req() req: AuthedRequest, @Param('id') id: string, @Param('qid') qid: string, @Body() body: unknown) {
    if (!UUID.test(qid)) throw notFound();
    const b = parse(z.object({ laneIds: laneIdsBody }), body, 'Say which lane or lanes this price covers.');
    return this.run(req, id, true, (tx) => assignQuoteLanes(tx, req.actor, qid, b.laneIds, { totalFor, rfqId: id }));
  }

  /** The lanes changed after requests exist: unsent drafts are written again for the current lanes; requests already sent are listed. Drafts only: nothing is sent. */
  @Post('revise') @HttpCode(200)
  revise(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, true, (tx) => reviseRequests(tx, req.actor, id, { now: this.deps.now() })); }

  /** A person confirms the figures of a quote read from an image (as read, or corrected): one click, recorded. Until then the quote cannot be chosen. */
  @Post('quotes/:qid/confirm-image') @HttpCode(200)
  confirmImage(@Req() req: AuthedRequest, @Param('id') id: string, @Param('qid') qid: string, @Body() body: unknown) {
    if (!UUID.test(qid)) throw notFound();
    const b = parse(z.object({ figures: quoteBody.partial().optional() }), body ?? {}, 'That correction is not valid.');
    return this.run(req, id, true, (tx) => confirmImageQuote(tx, req.actor, qid, b.figures as never, { totalFor, rfqId: id, now: this.deps.now() }));
  }

  @Patch('quotes/:qid')
  correct(@Req() req: AuthedRequest, @Param('id') id: string, @Param('qid') qid: string, @Body() body: unknown) {
    if (!UUID.test(qid)) throw notFound();
    const b = parse(quoteBody.partial(), body, 'That correction is not valid.');
    return this.run(req, id, true, (tx) => correctQuote(tx, req.actor, qid, b as never, { totalFor, rfqId: id }));
  }
}
