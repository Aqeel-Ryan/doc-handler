import { can, type Principal } from '@marsa/access';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { AuthedRequest } from './auth.guard.ts';

/**
 * Margins are hidden from people whose role is not allowed to see them (Operations; a Sales coordinator unless the company turned
 * company_setting.coordinator_sees_margins on). Hidden means absent from the response, not just from the screen.
 */
export async function mayViewMargin(deps: Deps, req: AuthedRequest): Promise<boolean> {
  const allows = req.principal.kind === 'user' && req.principal.role === 'sales_coordinator'
    ? await withTenant(deps.db, req.tenantId, async (tx) => !!(await tx.query(`SELECT coordinator_sees_margins AS v FROM company_setting`)).rows[0]?.v)
    : false;
  return can(req.principal as Principal, 'margin.view', { companyAllowsCoordinatorMargins: allows });
}

/** What the Sales panel returns to someone who may not see margins: the sell price stays, cost and margin go. */
export function withoutMargins<T extends { margin?: unknown; settings?: object; customer_quote?: object | null }>(view: T): T {
  const { default_margin_pct: _d, ...settings } = (view.settings ?? {}) as Record<string, unknown>;
  const q = view.customer_quote as Record<string, unknown> | null | undefined;
  const customer_quote = q ? Object.fromEntries(Object.entries(q).filter(([k]) => !['cost_amount', 'margin_pct', 'cost_basis'].includes(k))) : q;
  return { ...view, margin: null, settings, customer_quote };
}
