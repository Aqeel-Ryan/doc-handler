import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { visibleDepartments } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { addDiversionSurcharge, addManualCharge, decideRecharge, draftInvoice, getJob, jobMessages, ledger, liveInvoice, paySupplier, receivables, recordPayment, recordSupplierInvoice, salesMarginFor } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { sendingInfo } from './mailbox-info.ts';
import { jobMessageView } from './message-view.ts';
import { InModule } from '../../common/module.guard.ts';

const Charge = z.object({
  kind: z.enum(['handling', 'other', 'freight', 'transport', 'duty', 'diversion']), direction: z.enum(['receivable', 'payable']), description: z.string().trim().min(1).max(300),
  counterparty: z.string().trim().max(160).nullable().optional(), amount: z.number().positive().max(1e12), currency: z.string().trim().length(3),
}).strict();
const Ref = z.object({ ref: z.string().trim().max(80).nullable().optional() }).strict();
const Payment = z.object({ amount: z.number().positive().max(1e12), reference: z.string().trim().max(80).nullable().optional(), received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).strict();
const Settings = z.object({ credit_days: z.number().int().min(0).max(365), payment_instructions: z.string().trim().max(1000).nullable().optional() }).strict();

/** Charges, the customer invoice, supplier payments, credit control and job profit. The ledger is Accounts' (and the Owner's and Managers'); nobody else sees costs or profit. */
@InModule('accounts')
@Controller()
export class AccountsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async accountsOnly(req: AuthedRequest) {
    const s = req.session;
    if (!s || !(s.functions.includes('accounts') || s.role === 'owner' || s.role === 'manager')) {
      await recordDenial(this.deps, req, 'job.view', { reason: 'not_accounts' });
      throw new ForbiddenException('Accounts handles the money of a job.');
    }
  }

  private async view(req: AuthedRequest, id: string) {
    const actor = workflowActor(req);
    const seen = visibleDepartments({ role: actor.role, functions: actor.functions });
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job || !seen.includes('accounts')) throw new NotFoundException('Not found.');
    const data = await withTenant(this.deps.db, req.tenantId, async (tx) => ({
      ledger: await ledger(tx, id), invoice: await liveInvoice(tx, id),
      // What Sales told Accounts: the margin they confirmed for this shipment, who and when, and their note. (Costs and the partner's price stay in Sales.)
      sales_margin: await salesMarginFor(tx, id),
      messages: (await jobMessages(tx, id)).filter((m) => m.kind === 'invoice' || m.kind === 'payment_reminder'),
      payments: (await tx.query(`SELECT p.amount, p.received_on, p.reference FROM invoice_payment p JOIN customer_invoice i ON i.id = p.invoice_id WHERE i.job_id = $1 ORDER BY p.recorded_at`, [id])).rows.map((r) => ({ amount: Number(r.amount), received_on: r.received_on, reference: r.reference })),
    }));
    return { ...data, messages: data.messages.map(jobMessageView), can_work: job.access === 'work' && job.current_department === 'accounts' && job.status === 'open', stage: job.stage, can_decide_recharge: job.access === 'work' && job.status === 'open' && (actor.role === 'owner' || actor.role === 'manager' || actor.functions.includes('accounts')), ...(await sendingInfo(this.deps.db, req.tenantId, actor.userId)) };
  }

  @Need('job.view')
  @Get('jobs/:id/accounts')
  accounts(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.view(req, id); }

  private async act(req: AuthedRequest, id: string, fn: (tx: Parameters<Parameters<typeof withTenant<unknown>>[2]>[0], a: ReturnType<typeof workflowActor>) => Promise<unknown>) {
    const actor = workflowActor(req);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => fn(tx, actor)); } catch (e) { workflowHttpError(e); }
    return this.view(req, id);
  }

  /** Approve recharging a diversion surcharge to the customer, or decline it with a reason (the line stays, declined). Accounts, a Manager or an Owner. */
  @Need('job.work')
  @Post('jobs/:id/accounts/charges/:chargeId/recharge')
  @HttpCode(200)
  recharge(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('chargeId', ParseUUIDPipe) chargeId: string, @Body() body: unknown) {
    const b = parse(z.object({ decision: z.enum(['approve', 'decline']), note: z.string().trim().max(500).nullable().optional() }).strict(), body, messagesOnly);
    return this.act(req, id, (tx, a) => decideRecharge(tx, a, id, chargeId, { decision: b.decision, note: b.note }));
  }

  @Need('job.work')
  @Post('jobs/:id/accounts/charges')
  @HttpCode(200)
  charge(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Charge, body, messagesOnly);
    // a diversion surcharge is never an ordinary charge: it is a line to recharge to the customer that needs a decision first
    if (b.kind === 'diversion') return this.act(req, id, (tx, a) => addDiversionSurcharge(tx, a, id, { amount: b.amount, currency: b.currency, description: b.description, counterparty: b.counterparty }));
    return this.act(req, id, (tx, a) => addManualCharge(tx, a, id, { kind: b.kind, direction: b.direction, description: b.description, counterparty: b.counterparty, amount: b.amount, currency: b.currency }));
  }

  @Need('job.work')
  @Post('jobs/:id/accounts/invoice')
  @HttpCode(200)
  invoice(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.act(req, id, (tx, a) => draftInvoice(tx, a, id, this.deps.now())); }

  @Need('job.work')
  @Post('jobs/:id/accounts/supplier-invoice/:chargeId')
  @HttpCode(200)
  supplierInvoice(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('chargeId', ParseUUIDPipe) chargeId: string, @Body() body: unknown) {
    const b = parse(Ref, body, messagesOnly);
    return this.act(req, id, (tx, a) => recordSupplierInvoice(tx, a, id, chargeId, b.ref ?? ''));
  }

  @Need('job.work')
  @Post('jobs/:id/accounts/pay-supplier/:chargeId')
  @HttpCode(200)
  pay(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('chargeId', ParseUUIDPipe) chargeId: string, @Body() body: unknown) {
    const b = parse(Ref, body, messagesOnly);
    return this.act(req, id, (tx, a) => paySupplier(tx, a, id, chargeId, b.ref ?? null));
  }

  @Need('job.work')
  @Post('jobs/:id/accounts/payment')
  @HttpCode(200)
  payment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Payment, body, messagesOnly);
    return this.act(req, id, (tx, a) => recordPayment(tx, a, id, { amount: b.amount, reference: b.reference, receivedOn: b.received_on }, this.deps.now()));
  }

  /** Credit control: every issued invoice that is not paid, most overdue first. */
  @Need('job.view')
  @Get('accounts/receivables')
  async receivables(@Req() req: AuthedRequest) {
    await this.accountsOnly(req);
    return withTenant(this.deps.db, req.tenantId, (tx) => receivables(tx, this.deps.now()));
  }

  @Need('job.view')
  @Get('accounts/settings')
  async getSettings(@Req() req: AuthedRequest) {
    await this.accountsOnly(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = (await tx.query(`SELECT credit_days, payment_instructions FROM company_setting`)).rows[0];
      return { credit_days: r?.credit_days ?? 30, payment_instructions: r?.payment_instructions ?? null };
    });
  }

  @Need('job.work')
  @Post('accounts/settings')
  @HttpCode(200)
  async setSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.accountsOnly(req);
    const b = parse(Settings, body, messagesOnly);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO company_setting (tenant_id, credit_days, payment_instructions, updated_by) VALUES (app_current_tenant(), $1, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE SET credit_days = EXCLUDED.credit_days, payment_instructions = EXCLUDED.payment_instructions, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [b.credit_days, b.payment_instructions ?? null, req.actor]);
      await audit(tx, { actor: req.actor, action: 'accounts.settings_changed', entity: 'tenant', entityId: null, data: { credit_days: b.credit_days } });
      return { credit_days: b.credit_days, payment_instructions: b.payment_instructions ?? null };
    });
  }
}
