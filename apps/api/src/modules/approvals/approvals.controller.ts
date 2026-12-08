import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { CARD_HEADER } from '@spot/aqeel/service';
import { approvalState, askApprovalAgain, decideApproval, reconcileApprovals, withdrawApproval } from '@spot/quoting/approval';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { runOnRfq, UUID } from '../quotation/rfq-access.ts';

/**
 * Approvals, on the RFQ page (docs/plans/ROLES.md 7.5): no approvals inbox, no bulk approve. Round 4.4 (decision 67; the owner's order): where the Owner allows prices on WhatsApp, a Manager's Approve or Decline
 * pressed on the staff line calls approve() and decline() below, as the Manager, from the staff line's press runner only (modules/staff-line/press-runner.ts), so every check here runs as for the page.
 *  - GET  : the state, for anyone who may read the RFQ (the coordinator; their manager, read only);
 *  - POST ask: the coordinator asks on purpose. After a decline a NOTE (10 to 500 characters) is required, whether or not the terms changed; the request is also made when the draft is made and at Send;
 *  - POST :aid/withdraw: the coordinator who holds the RFQ takes back their own pending request; the quotation stays a draft (editable, nothing sent). The manager has NO such route: a manager approves or declines, nothing else;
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

  /** The coordinator asks on purpose (after a change, after a withdrawal, or again after a decline: then with a note). */
  @Post('ask') @HttpCode(200)
  ask(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden('You cannot ask for approval.');
    const b = parse(z.object({ note: z.string().max(2000).nullish() }).strict(), body ?? {}, 'The note is not valid.');
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      await reconcileApprovals(tx, { rfqId: id, actor: req.actor, now: this.deps.now() });
      const q = (await tx.query(`SELECT id FROM customer_quote WHERE rfq_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [id])).rows[0];
      if (!q) throw new Coded(409, 'no_draft', 'There is no draft quotation to ask about.');
      await askApprovalAgain(tx, { quoteId: q.id, actor: req.actor, note: b.note ?? null, now: this.deps.now() });
      return approvalState(tx, id, req.session.id);
    });
  }

  /** The coordinator takes back their own pending request. Only the coordinator who holds the RFQ (the manager is refused 403 before the RFQ is looked at). */
  @Post(':aid/withdraw') @HttpCode(200)
  async withdraw(@Req() req: AuthedRequest, @Param('id') id: string, @Param('aid') aid: string) {
    if (!can(req.session, 'rfq.work')) throw forbidden('Only the coordinator who holds this RFQ can withdraw its request.');
    if (!UUID.test(aid)) throw notFound();
    const done = await runOnRfq(this.deps, req, id, true, async (tx) => {
      await reconcileApprovals(tx, { rfqId: id, actor: req.actor, now: this.deps.now() });
      return withdrawApproval(tx, { rfqId: id, requestId: aid, userId: req.session.id, now: this.deps.now() });
    });
    if (done.kind === 'not_found') throw notFound();
    if (done.kind === 'refused') throw new Coded(done.status, done.code, done.message);
    return runOnRfq(this.deps, req, id, false, (tx) => approvalState(tx, id, req.session.id));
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
