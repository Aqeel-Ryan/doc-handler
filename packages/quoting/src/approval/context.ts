import type { Tx } from '@spot/db';
import { customerCap, loadTermsPolicy } from '../quotation/terms.ts';
import { commercialTermsOf, type QuoteTermsRow } from './hash.ts';

/**
 * WHEN approval is needed (docs/plans/ROLES.md 7.1), evaluated on the server every time and never trusted from the page. Reads only.
 * Only when the company has Managers switched on AND the RFQ's assignee has an active manager. Otherwise today's rules stand: there is no minimum-margin warning, credit beyond the
 * customer's allowance is refused when the quotation is made, and a coordinator may skip the protection document themselves with a reason (a later round).
 */
export const APPROVAL_KINDS = ['markup', 'credit', 'protection_skip'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export type MarkupPolicy = 'none' | 'below_minimum' | 'always';

export interface ApprovalContext {
  managersOn: boolean; markupPolicy: MarkupPolicy; waitHours: number;
  assigneeId: string | null;
  /** The manager who would decide: the assignee's manager, only while Managers is on and that person is an active manager. */
  manager: { id: string; name: string } | null;
  reference: string;
}

export async function approvalContext(tx: Tx, rfqId: string): Promise<ApprovalContext | null> {
  const r = (await tx.query(
    `SELECT r.reference, r.assignee_id, s.managers_enabled, s.approval_wait_hours, m.id AS manager_id, m.display_name AS manager_name
       FROM rfq r JOIN company_setting s ON s.tenant_id = r.tenant_id
       LEFT JOIN app_user a ON a.tenant_id = r.tenant_id AND a.id = r.assignee_id
       LEFT JOIN app_user m ON m.tenant_id = r.tenant_id AND m.id = a.manager_id AND m.role = 'manager' AND m.status = 'active'
      WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) return null;
  const on = !!r.managers_enabled;
  return {
    managersOn: on, markupPolicy: 'always',   // decision 77: the stored approval_markup_policy is retired; with a manager the margin of every quotation is approved
    waitHours: Number(r.approval_wait_hours), assigneeId: r.assignee_id ?? null, reference: r.reference,
    manager: on && r.manager_id ? { id: r.manager_id, name: r.manager_name } : null,
  };
}

/** Why a kind is needed, as a code and the figures; the screens write the sentence in the reader's language. */
export interface Need { kind: 'markup' | 'credit'; code: 'markup_below_minimum' | 'markup_always' | 'credit_beyond_allowance'; params: Record<string, string | number> }

/** The English line for a need (the API's own wording; the web writes it again in Arabic from the code and the figures). */
export function needText(n: Pick<Need, 'code' | 'params'>): string {
  switch (n.code) {
    case 'markup_below_minimum': return `margin ${n.params.pct}% is below the company minimum ${n.params.minimum}%`;
    case 'markup_always': return `the margin of ${n.params.pct}% needs your manager’s approval`;
    case 'credit_beyond_allowance': return `credit of ${n.params.days} days is beyond the ${n.params.allowance} this customer may have`;
  }
}

export interface Needs { ctx: ApprovalContext | null; quote: QuoteTermsRow | null; needs: Need[] }

/** What the quotation needs approval for, now. Empty when there is no manager to ask (the no-manager rules apply) or the quotation is no longer a draft. */
export async function needsOf(tx: Tx, quoteId: string): Promise<Needs> {
  const quote = await commercialTermsOf(tx, quoteId);
  if (!quote) return { ctx: null, quote: null, needs: [] };
  const ctx = await approvalContext(tx, quote.rfqId);
  if (!ctx?.manager || quote.status !== 'draft') return { ctx, quote, needs: [] };
  const needs: Need[] = [];
  const pct = Number(quote.terms.markupPct);
  // decision 77: with a manager, the margin of EVERY quotation needs that manager's approval (the Owner's stored choice of when is retired and no longer read)
  needs.push({ kind: 'markup', code: 'markup_always', params: { pct } });
  const t = quote.terms.paymentTerms;
  if (t?.kind === 'credit') {
    const policy = await loadTermsPolicy(tx, quote.rfqId);
    const allowance = customerCap(policy);
    if (policy.enabled && (t.days ?? 0) > allowance) needs.push({ kind: 'credit', code: 'credit_beyond_allowance', params: { days: t.days ?? 0, allowance } });
  }
  return { ctx, quote, needs };
}
