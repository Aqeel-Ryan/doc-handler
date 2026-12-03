import { Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { withTenant, type Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql, type Viewer } from '@spot/kernel';
import { AnswerError, applyAmendment, confirmCancellation, dismissAmendment, listAnswers, markHandled, resumeAfterCancellation, type OutcomePorts } from '@spot/answers/service';
import { cancelRfq, recordOutcome, resumeRfq, pauseRfq } from '@spot/outcome/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PORTS: OutcomePorts = {
  recordOutcome: (tx, actor, rfqId, input) => (input.outcome === 'won' ? recordOutcome(tx, actor, rfqId, { outcome: 'won', how: input.how, quoteId: input.quoteId }) : cancelRfq(tx, actor, rfqId, { reasonCode: 'customer_cancelled' })),
  pauseRfq: (tx, actor, rfqId, o) => pauseRfq(tx, actor, rfqId, o),
  resumeRfq: (tx, actor, rfqId) => resumeRfq(tx, actor, rfqId),
};

/** What a customer's answers on an RFQ mean and the changes they ask for. The RFQ must be one the person may see (else 404); changes need the RFQ to be theirs (else 403). No mail text exists here: none is stored. */
@Controller('rfqs/:id')
export class AnswersController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async run<T>(req: AuthedRequest, id: string, edit: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!UUID.test(id)) throw notFound();
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const vis = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
        const v: Viewer = { userId: req.session.id, role: req.session.role, visibility: vis };
        const r = (await tx.query(`SELECT r.* FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0] as Record<string, any> | undefined;
        if (!r) throw notFound();
        if (edit && !canEditRfq({ userId: req.session.id, role: req.session.role }, { assignee_id: r.assignee_id, created_by_id: r.created_by_id, forwarded_by_id: r.forwarded_by_id, requested_by_id: r.requested_by_id, passed_from_id: r.passed_from_id })) throw forbidden('This RFQ is not yours to change.');
        return fn(tx);
      });
    } catch (e) {
      if (e instanceof AnswerError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'needs_person' ? 422 : 400, e.code === 'needs_person' ? 'unknown_place' : e.code, e.message, e.detail);
      throw e;
    }
  }
  private uuid(x: string) { if (!UUID.test(x)) throw notFound(); return x; }

  @Get('answers') list(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, false, (tx) => listAnswers(tx, id)); }

  @Post('answers/:aid/handled') @HttpCode(200)
  handled(@Req() req: AuthedRequest, @Param('id') id: string, @Param('aid') aid: string) { return this.run(req, id, true, async (tx) => { await markHandled(tx, req.actor, id, this.uuid(aid)); return { ok: true }; }); }

  @Post('amendments/:pid/apply') @HttpCode(200)
  apply(@Req() req: AuthedRequest, @Param('id') id: string, @Param('pid') pid: string) { return this.run(req, id, true, (tx) => applyAmendment(tx, req.actor, id, this.uuid(pid), this.deps.now())); }

  @Post('amendments/:pid/dismiss') @HttpCode(200)
  dismiss(@Req() req: AuthedRequest, @Param('id') id: string, @Param('pid') pid: string) { return this.run(req, id, true, async (tx) => { await dismissAmendment(tx, req.actor, id, this.uuid(pid), this.deps.now()); return { ok: true }; }); }

  @Post('cancellation/confirm') @HttpCode(200)
  confirm(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, true, async (tx) => { await confirmCancellation(tx, req.actor, id, await this.openCancel(tx, id), PORTS, this.deps.now()); return { ok: true }; }); }

  @Post('cancellation/resume') @HttpCode(200)
  resume(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, true, async (tx) => { await resumeAfterCancellation(tx, req.actor, id, await this.openCancel(tx, id), PORTS, this.deps.now()); return { ok: true }; }); }

  private async openCancel(tx: Tx, id: string): Promise<string> {
    const p = (await tx.query(`SELECT id FROM amendment_proposal WHERE rfq_id = $1 AND kind = 'cancel' AND status = 'open' ORDER BY created_at DESC LIMIT 1`, [id])).rows[0];
    if (!p) throw new AnswerError('conflict', 'There is no cancellation waiting for you.');
    return p.id as string;
  }
}
