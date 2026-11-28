import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { chainOf, clearanceTimeline, recordChainStep, clearClock, clocksOf, recordDepositRefund, recordReturn, returnsOf, setClock, approvePayment, cancelPayment, expectedDisbursements, listPayments, markPaid, missingDisbursements, paymentSettings, recordAdvance, requestPayment, saveExpectedDisbursements, savePaymentSettings, unpostedPayments } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Core, InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Request = z.object({ purpose: z.enum(['duty', 'vat', 'port', 'terminal', 'line', 'other']), declaration_no: z.string().max(60).nullable().optional(), bill_no: z.string().max(60).nullable().optional(), payment_ref: z.string().max(80).nullable().optional(), payee: z.string().trim().min(1).max(160), amount: z.number().gt(0).max(1e12), currency: z.string().length(3) }).strict();
const Clock = z.object({ kind: z.enum(['port_storage', 'demurrage', 'detention']), start_event: z.string().trim().min(1).max(120), start_date: z.string().max(10), free_days: z.number().int().min(1).max(365), source: z.enum(['document', 'entered']), source_ref: z.string().max(200).nullable().optional() }).strict();
const Return = z.object({ container_no: z.string().max(20).nullable().optional(), returned_on: z.string().max(10), interchange_ref: z.string().trim().min(1).max(120), deposit_amount: z.number().min(0).max(1e12).nullable().optional(), deposit_currency: z.string().length(3).nullable().optional() }).strict();
const Chain = z.object({ at: z.string().max(40).nullable().optional() }).strict();
const Paid = z.object({ receipt_ref: z.string().trim().min(1).max(120) }).strict();
const Advance = z.object({ amount: z.number().gt(0).max(1e12), currency: z.string().length(3), reference: z.string().max(80).nullable().optional(), received_on: z.string().max(10) }).strict();
const Settings = z.object({ limits: z.array(z.object({ role: z.string().min(1).max(40), max_amount: z.number().min(0).max(1e12), currency: z.string().length(3) }).strict()).max(20), advance_threshold: z.number().min(0).max(1e12).nullable(), advance_currency: z.string().length(3).nullable() }).strict();
const Expected = z.object({ items: z.array(z.object({ country: z.string().length(2), regime: z.string().min(1).max(30), purpose: z.enum(['duty', 'vat', 'port', 'terminal', 'line', 'other']) }).strict()).max(100) }).strict();

/** Payments on a job and the company's controls over them (limits per role, the advance threshold, the receipts a job needs before it is invoiced). */
@InModule('customs')
@Controller()
export class PaymentsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private tx<R>(req: AuthedRequest, fn: Parameters<typeof withTenant<R>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)); }
  private owner(req: AuthedRequest) { if (req.session?.role !== 'owner') throw new ForbiddenException('Only an Owner sets these.'); return req.session.userId ? `user:${req.session.userId}` : 'owner'; }
  private admin(req: AuthedRequest) { if (!['owner', 'manager'].includes(req.session?.role ?? '')) throw new ForbiddenException('Owners and Managers see this.'); }

  @Need('job.view')
  @Get('jobs/:id/payments')
  async list(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [id])).rows[0]) throw new NotFoundException('Not found.');
      return { payments: await listPayments(tx, id), settings: await paymentSettings(tx), missing_receipts: await missingDisbursements(tx, id), advances: (await tx.query(`SELECT amount, currency, reference, received_on FROM job_advance WHERE job_id = $1 ORDER BY recorded_at`, [id])).rows.map((r) => ({ amount: Number(r.amount), currency: String(r.currency).trim(), reference: r.reference, received_on: r.received_on })) };
    });
  }

  @Need('job.work')
  @Post('jobs/:id/payments')
  @HttpCode(200)
  async request(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Request, body, messagesOnly);
    const actor = workflowActor(req);
    try { return { id: await this.tx(req, (tx) => requestPayment(tx, actor, id, { purpose: b.purpose, declarationNo: b.declaration_no, billNo: b.bill_no, paymentRef: b.payment_ref, payee: b.payee, amount: b.amount, currency: b.currency })) }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/payments/:pid/approve')
  @HttpCode(200)
  async approve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string) {
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => approvePayment(tx, actor, id, pid)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/payments/:pid/paid')
  @HttpCode(200)
  async paid(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string, @Body() body: unknown) {
    const b = parse(Paid, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => markPaid(tx, actor, id, pid, b.receipt_ref)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/payments/:pid/cancel')
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string) {
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => cancelPayment(tx, actor, id, pid)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/advance')
  @HttpCode(200)
  async advance(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Advance, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => recordAdvance(tx, actor, id, { amount: b.amount, currency: b.currency, reference: b.reference, receivedOn: b.received_on })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Get('customs/payment-settings')
  async getSettings(@Req() req: AuthedRequest) { this.owner(req); return this.tx(req, async (tx) => ({ ...(await paymentSettings(tx)), expected: await expectedDisbursements(tx) })); }

  @Need('job.view')
  @Put('customs/payment-settings')
  async putSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    const actor = this.owner(req);
    const b = parse(Settings, body, messagesOnly);
    try { await this.tx(req, (tx) => savePaymentSettings(tx, actor, { limits: b.limits, advanceThreshold: b.advance_threshold, advanceCurrency: b.advance_currency })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Put('customs/expected-disbursements')
  async putExpected(@Req() req: AuthedRequest, @Body() body: unknown) {
    const actor = this.owner(req);
    const b = parse(Expected, body, messagesOnly);
    try { await this.tx(req, (tx) => saveExpectedDisbursements(tx, actor, b.items)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  /** The weekly report: payments paid but not posted to their job, or posted late. */
  @Need('job.view')
  @Get('customs/payments/unposted')
  async unposted(@Req() req: AuthedRequest) { this.admin(req); return this.tx(req, (tx) => unpostedPayments(tx)); }

  // ── free time: port storage, demurrage and detention, and the empty's return ──
  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.view')
  @Get('jobs/:id/free-time')
  async freeTime(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [id])).rows[0]) throw new NotFoundException('Not found.');
      return { clocks: await clocksOf(tx, id, this.deps.now()), returns: await returnsOf(tx, id) };
    });
  }

  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.work')
  @Put('jobs/:id/free-time')
  async setFree(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Clock, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => setClock(tx, actor, id, { kind: b.kind, startEvent: b.start_event, startDate: b.start_date, freeDays: b.free_days, source: b.source, sourceRef: b.source_ref })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.work')
  @Post('jobs/:id/free-time/:kind/clear')
  @HttpCode(200)
  async clearFree(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('kind') kind: string) {
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => clearClock(tx, actor, id, kind)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.work')
  @Post('jobs/:id/container-return')
  @HttpCode(200)
  async containerReturn(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Return, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => recordReturn(tx, actor, id, { containerNo: b.container_no, returnedOn: b.returned_on, interchangeRef: b.interchange_ref, depositAmount: b.deposit_amount, depositCurrency: b.deposit_currency })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.work')
  @Post('jobs/:id/container-return/:rid/deposit-refunded')
  @HttpCode(200)
  async depositBack(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('rid', ParseUUIDPipe) rid: string, @Body() body: unknown) {
    const b = parse(z.object({ on: z.string().max(10) }).strict(), body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => recordDepositRefund(tx, actor, id, rid, b.on)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  // ── the clearance timeline and the release chain ──
  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.view')
  @Get('jobs/:id/timeline')
  async timeline(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [id])).rows[0]) throw new NotFoundException('Not found.');
      return { timeline: await clearanceTimeline(tx, id, this.deps.now()), chain: await chainOf(tx, id) };
    });
  }

  @Core() // the job record is shared: free time, the container's return and the release chain belong to whoever works the job, not to Customs alone
  @Need('job.work')
  @Post('jobs/:id/chain/:step')
  @HttpCode(200)
  async chain(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('step') step: string, @Body() body: unknown) {
    const b = parse(Chain, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => recordChainStep(tx, actor, id, step, b.at ?? null)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }
}
