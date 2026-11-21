import { Controller, ForbiddenException, Get, Inject, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { listBillingInvoices, usageSummary } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Platform } from '../../common/module.guard.ts';
import { AnyUser } from '../../common/permission.guard.ts';

/** What the company is on and has used (docs/guides/billing.md). Owners, Managers, Finance and Accounts. Prices are shown only where they are on file. */
@Platform()
@Controller()
export class BillingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private allowed(req: AuthedRequest) {
    const s = req.session;
    if (!s || !(['owner', 'manager', 'finance'].includes(s.role) || s.functions.includes('accounts'))) throw new ForbiddenException('Plan and usage are for Owners, Managers and Accounts.');
    return s;
  }

  @AnyUser()
  @Get('billing/usage')
  async usage(@Req() req: AuthedRequest) {
    this.allowed(req);
    return withTenant(this.deps.db, req.tenantId, (tx) => usageSummary(tx, this.deps.now()));
  }

  /** Issued and paid invoices only: a draft is the operator's until they issue it. */
  @AnyUser()
  @Get('billing/invoices')
  async invoices(@Req() req: AuthedRequest) {
    this.allowed(req);
    return (await withTenant(this.deps.db, req.tenantId, (tx) => listBillingInvoices(tx))).filter((i) => i.status === 'issued' || i.status === 'paid');
  }
}
