import { Body, Controller, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { totalFor } from '@spot/sourcing/quote';
import { confirmImageQuote } from '@spot/sourcing/service';
import { chooseOption, runComparison } from '@spot/quoting/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { quoteBody as quotationBody, makeQuotationDraft } from '../quotation/quotation.controller.ts';
import { claimIfUnassigned, runOnRfq, UUID } from '../quotation/rfq-access.ts';
import { storeFor } from '../send/doors.ts';
import { guardedStore } from '../../common/storage.ts';
import { named } from './named.ts';

const COVERAGE_ANSWER = z.discriminatedUnion('answer', [z.object({ answer: z.literal('yes') }).strict(), z.object({ answer: z.literal('no'), place: z.string().trim().min(2).max(120) }).strict()]);
const FIGURES = z.record(z.string(), z.unknown());

/**
 * The answers of "Review the price" (decision 23, merges 2 and 3). Each key is an explicit answer by the person: a ticked figure, a coverage Yes or No, a tick on what is not priced, the markup. Nothing is answered by default.
 */
const REVIEW_PRICE = z.object({
  /** The figures read from a partner's image that the person checked, as read (no `figures`) or corrected. */
  images: z.array(z.object({ quoteId: z.string().uuid(), figures: FIGURES.optional() }).strict()).max(20).default([]),
  /** The option chosen: its id, or (after the figures above changed the comparison) the partner quotes it is made of. */
  option: z.object({ id: z.string().uuid().optional(), quoteIds: z.array(z.string().uuid()).min(1).max(4).optional() }).strict().refine((o) => !!o.id || !!o.quoteIds, 'Choose one of the options.'),
  acknowledgedReasons: z.array(z.string().trim().max(60)).max(20).default([]),
  coverage: z.union([COVERAGE_ANSWER, z.array(COVERAGE_ANSWER).min(1).max(2)]).optional(),
  /** The markup and terms the person confirmed: "Make the quotation draft at {markup}%". */
  quotation: quotationBody,
}).strict();

/**
 * "Review the price" in ONE request: confirm the image figures, choose the option (with its coverage answers and the tick on what is not priced), make the quotation draft at the markup. The existing service
 * function of each answer runs, in this order, in ONE transaction: all or nothing; a refusal is that check's own and names the answer (`params.answer`: images, option, quotation). Nothing is sent.
 */
@Controller('rfqs/:id')
export class ReviewController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Post('review-price') @HttpCode(200)
  async reviewPrice(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    if (!can(req.session, 'rfq.work')) throw forbidden('You cannot make a quotation.');
    const b = parse(REVIEW_PRICE, body, 'Choose an option and confirm the markup on cost (0 to 99.99 percent).');
    const s = storeFor(this.deps);
    if (!s) throw new Coded(503, 'no_storage', 'File storage is not available right now, so the quotation PDF cannot be kept.');
    const store = guardedStore(s);
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      await claimIfUnassigned(tx, req, id);   // decision 44d: acting on an unassigned RFQ claims it
      const answered: string[] = [];
      for (const im of b.images) {
        await named('images', () => confirmImageQuote(tx, req.actor, im.quoteId, im.figures as never, { totalFor, rfqId: id, now: this.deps.now() }));
      }
      if (b.images.length) {
        answered.push('images');
        await named('images', () => runComparison(tx, req.actor, id, { now: this.deps.now() }));   // the figures changed what the comparison says
      }
      let optionId = b.option.id ?? null;
      if (b.images.length || !optionId) {
        const want = [...(b.option.quoteIds ?? [])].sort().join(',');
        const cur = (await tx.query(`SELECT id, partner_quote_ids FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [id])).rows as Array<{ id: string; partner_quote_ids: string[] }>;
        const hit = want ? cur.find((o) => [...o.partner_quote_ids].sort().join(',') === want) : cur.find((o) => o.id === optionId);
        if (!hit) throw new Coded(422, 'option_gone', 'That option is no longer in the comparison. Compare again and choose it.', { answer: 'option' });
        optionId = hit.id;
      }
      const chosen = await named('option', () => chooseOption(tx, req.actor, id, optionId!, b.acknowledgedReasons, { now: this.deps.now(), coverage: b.coverage }));
      answered.push('option');
      const made = await named('quotation', () => makeQuotationDraft(tx, this.deps, req, id, b.quotation, false, store));
      answered.push('quotation');
      return { ok: true, answered, chosen, ...made };
    });
  }
}
