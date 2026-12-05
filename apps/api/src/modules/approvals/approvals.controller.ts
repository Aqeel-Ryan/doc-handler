import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { CARD_HEADER } from '@spot/aqeel/service';
import { approvalState, decideApproval, ensureApprovals, reconcileApprovals } from '@spot/quoting/approval';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { runOnRfq, UUID } from '../quotation/rfq-access.ts';

/**
 * Approvals, on the RFQ page and nowhere else (docs/plans/ROLES.md 7.5): no approvals inbox, no approval from an alert, no bulk approve.
 *  - GET  : the state, for anyone who may read the RFQ (the coordinator; their manager, read only);
 *  - POST ask: the coordinator asks again after a change (the request is also made when the draft is made and at Send);
 *  - POST :aid/approve and :aid/decline: ONLY the manager the request is addressed to (rfq.approve, the RFQ visible to them, the request theirs, not their own work, the terms still the ones asked about).
 * Aqeel has no tool for any of this, and a request that carries an Aqeel card is refused. Nothing here sends mail: a person still presses Send.
 */
@Controller('rfqs/:id/approvals')
export class ApprovalsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  state(@Req() req: AuthedRequest, @Param('id') id: string) {
    return runOnRfq(this.deps, req, id, false, async (tx) => {
      await reconcileApprovals(tx, { rfqId: id, now: this.deps.now() });   // a request waiting on someone who can no longer decide is cancelled or moved before it is shown
      return approvalState(tx, id, req.session.id);
    });
  }

  /** The coordinator asks again (after changing the terms). A quotation whose terms were declined must change first. */
  @Post('ask') @HttpCode(200)
  ask(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!can(req.session, 'rfq.work')) throw forbidden('You cannot ask for approval.');
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      await reconcileApprovals(tx, { rfqId: id, actor: req.actor, now: this.deps.now() });
      const q = (await tx.query(`SELECT id FROM customer_quote WHERE rfq_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [id])).rows[0];
      if (!q) throw new Coded(409, 'no_draft', 'There is no draft quotation to ask about.');
      const before = await approvalState(tx, id, req.session.id);
      if (before.declined) throw new Coded(409, 'declined_change_terms', 'The manager declined these terms. Change the terms, then ask again.');
      await ensureApprovals(tx, { quoteId: q.id, actor: req.actor, now: this.deps.now() });
      return approvalState(tx, id, req.session.id);
    });
  }

  @Post(':aid/approve') @HttpCode(200)
  approve(@Req() req: AuthedRequest, @Param('id') id: string, @Param('aid') aid: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().max(2000).nullish() }).strict(), body ?? {}, 'The note is not valid.');
    return this.decide(req, id, aid, 'approve', b.note ?? null);
  }

  @Post(':aid/decline') @HttpCode(200)
  decline(@Req() req: AuthedRequest, @Param('id') id: string, @Param('aid') aid: string, @Body() body: unknown) {
    const b = parse(z.object({ reason: z.string().max(2000) }).strict(), body ?? {}, 'Give a reason of 10 to 500 characters for declining.');
    return this.decide(req, id, aid, 'decline', b.reason);
  }

  private async decide(req: AuthedRequest, id: string, aid: string, decision: 'approve' | 'decline', reason: string | null) {
    if (!can(req.session, 'rfq.approve')) throw forbidden('Only the manager of this coordinator decides this.');
    if (req.headers[CARD_HEADER] !== undefined) throw new Coded(403, 'aqeel_cannot_approve', 'Aqeel never approves. The manager decides on the RFQ page.');
    if (!UUID.test(aid)) throw notFound();
    const done = await runOnRfq(this.deps, req, id, false, async (tx) => {
      await reconcileApprovals(tx, { rfqId: id, now: this.deps.now() });
      return decideApproval(tx, { rfqId: id, requestId: aid, userId: req.session.id, decision, reason, now: this.deps.now() });
    });
    if (done.kind === 'not_found') throw notFound();
    if (done.kind === 'refused') throw new Coded(done.status, done.code, done.message);
    return runOnRfq(this.deps, req, id, false, (tx) => approvalState(tx, id, req.session.id));
  }
}
