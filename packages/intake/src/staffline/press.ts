import type { Tx } from '@spot/db';
import { rfqVisibleSql } from '@spot/kernel';
import { openWa, sealWa, waBind } from '../whatsapp/keys.ts';
import { PRESS_MINUTES } from './rules.ts';

/**
 * THE STAFF LINE'S CONFIRM BUTTONS (decision 67; the owner's order: "each by a confirm button"; WHATSAPP-RECONCILE 4.4 step 4). A button is a row: whose it is, what it does, 30 minutes, one use. The tap is
 * only RECORDED by the webhook; the press is checked here (the same person's linked number, pending, in time) and used up before anything runs. What runs is the app's own route, as that person (the API's
 * press runner). A decline reason typed by a Manager, or the fields read for a new RFQ, are kept SEALED on the row until the press or the expiry, then wiped.
 */
export type PressKind = 'card' | 'prepare' | 'approval' | 'decline';
export interface Press { id: string; userId: string; kind: PressKind; cardId: string | null; tool: string | null; args: Record<string, unknown>; approvalId: string | null; body: string | null; awaitingText: boolean }
const pressOf = (r: Record<string, any>): Press => ({ id: r.id, userId: r.user_id, kind: r.kind, cardId: r.card_id ?? null, tool: r.tool ?? null, args: r.args ?? {}, approvalId: r.approval_id ?? null, body: openWa(r.body_sealed, waBind('wa_staff_press', 'body', r.id)), awaitingText: r.awaiting_text === true });

export async function makePress(tx: Tx, a: { userId: string; kind: PressKind; cardId?: string | null; tool?: string | null; args?: Record<string, unknown>; approvalId?: string | null; body?: string | null; awaitingText?: boolean; now: Date }): Promise<string> {
  const id = (await tx.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
  await tx.query(
    `INSERT INTO wa_staff_press (id, tenant_id, user_id, kind, card_id, tool, args, approval_id, body_sealed, awaiting_text, created_at, expires_at)
     VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $10::timestamptz + make_interval(mins => $11))`,
    [id, a.userId, a.kind, a.cardId ?? null, a.tool ?? null, JSON.stringify(a.args ?? {}), a.approvalId ?? null, a.body ? sealWa(a.body, waBind('wa_staff_press', 'body', id)) : null, a.awaitingText === true, a.now, PRESS_MINUTES]);
  return id;
}

export type Claimed = { ok: true; press: Press } | { ok: false; why: 'not_yours' | 'used' | 'expired' };
/** A tap on press:<id>: only the button's own person (the identity the tap came from), only while pending and within 30 minutes; it is used up HERE, before anything runs (one use). */
export async function claimPress(tx: Tx, pressId: string, userId: string, now: Date, o: { use?: boolean } = {}): Promise<Claimed> {
  const r = (await tx.query(`SELECT * FROM wa_staff_press WHERE id = $1 FOR UPDATE`, [pressId])).rows[0];
  if (!r || r.user_id !== userId) return { ok: false, why: 'not_yours' };
  if (r.state !== 'pending') return { ok: false, why: 'used' };
  if (new Date(r.expires_at) <= now) { await tx.query(`UPDATE wa_staff_press SET state = 'expired', body_sealed = NULL WHERE id = $1`, [r.id]); return { ok: false, why: 'expired' }; }
  const press = pressOf(r);
  if (o.use !== false) await tx.query(`UPDATE wa_staff_press SET state = 'used', used_at = $2, body_sealed = NULL WHERE id = $1`, [r.id, now]);
  return { ok: true, press };
}
export async function dismissPress(tx: Tx, pressId: string, now: Date): Promise<void> {
  await tx.query(`UPDATE wa_staff_press SET state = 'dismissed', used_at = $2, body_sealed = NULL WHERE id = $1 AND state = 'pending'`, [pressId, now]);
}
/** The Manager's decline that waits for the typed reason (30 minutes), if any. */
export async function awaitingReason(tx: Tx, userId: string, now: Date): Promise<Press | null> {
  const r = (await tx.query(`SELECT * FROM wa_staff_press WHERE user_id = $1 AND kind = 'decline' AND awaiting_text AND state = 'pending' AND expires_at > $2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [userId, now])).rows[0];
  return r ? pressOf(r) : null;
}
/** The reason was typed: it is kept sealed on the row (until the press or the expiry), and the row now waits for "Decline with this reason". */
export async function setReason(tx: Tx, pressId: string, reason: string): Promise<void> {
  await tx.query(`UPDATE wa_staff_press SET body_sealed = $2, awaiting_text = false WHERE id = $1`, [pressId, sealWa(reason, waBind('wa_staff_press', 'body', pressId))]);
}
/** Buttons past their 30 minutes: expired, and whatever they held is wiped. */
export async function expirePresses(tx: Tx, now: Date): Promise<number> {
  return (await tx.query(`UPDATE wa_staff_press SET state = 'expired', body_sealed = NULL WHERE state = 'pending' AND expires_at <= $1`, [now])).rowCount ?? 0;
}

/**
 * An approval request addressed to this Manager that still waits (pending, theirs), with what it asks: the markup, the credit terms or skipping the protection document. Read straight from the request and
 * its quotation; the decision is never taken here (the approvals route decides, with every check).
 */
/**
 * W3 4.4 (2nd pass): the SAME visibility the web's approvals page runs (rfqVisibleSql for a Manager: an RFQ held by one of THEIR coordinators, Managers on). A request still addressed to a Manager whose coordinator
 * has since moved to another manager (before the app's reconcile moved it) is not theirs to see: nothing of it, and no figure, is shown or sent. The Manager's id is $2 in both queries.
 */
const MANAGER_SEES = rfqVisibleSql({ userId: '', role: 'manager' }, 2, 'r');
export interface ApprovalAsk { id: string; rfqId: string; reference: string; kind: 'markup' | 'credit' | 'protection_skip'; markupPct: number | null; sell: number | null; currency: string | null; creditDays: number | null }
export async function approvalFor(tx: Tx, requestId: string, managerId: string): Promise<ApprovalAsk | null> {
  const r = (await tx.query(
    `SELECT a.id, a.rfq_id, a.kind, r.reference, q.margin_pct, q.sell_amount, trim(q.currency) AS currency, q.terms
       FROM approval_request a JOIN rfq r ON r.id = a.rfq_id AND r.tenant_id = a.tenant_id LEFT JOIN customer_quote q ON q.id = a.subject_id AND q.tenant_id = a.tenant_id AND a.kind IN ('markup', 'credit')
      WHERE a.id = $1 AND a.manager_id = $2 AND a.status = 'pending' AND ${MANAGER_SEES}`, [requestId, managerId])).rows[0];
  if (!r) return null;
  const days = r.terms && typeof r.terms === 'object' && typeof r.terms.days === 'number' ? r.terms.days : null;
  return { id: r.id, rfqId: r.rfq_id, reference: r.reference, kind: r.kind, markupPct: r.margin_pct == null ? null : Number(r.margin_pct), sell: r.sell_amount == null ? null : Number(r.sell_amount), currency: r.currency ?? null, creditDays: days };
}
/** The pending request on an RFQ addressed to this Manager (what an approval alert is about), if it still waits. */
export async function pendingApprovalOn(tx: Tx, rfqId: string, managerId: string): Promise<string | null> {
  return ((await tx.query(`SELECT a.id FROM approval_request a JOIN rfq r ON r.id = a.rfq_id AND r.tenant_id = a.tenant_id WHERE a.rfq_id = $1 AND a.manager_id = $2 AND a.status = 'pending' AND ${MANAGER_SEES} ORDER BY a.requested_at DESC LIMIT 1`, [rfqId, managerId])).rows[0]?.id as string | undefined) ?? null;
}
/**
 * WHAT A MANAGER SEES OF A REQUEST ON WHATSAPP, prices allowed (the owner, 9 Dec 2026: "A Manager on WhatsApp with prices allowed sees the RFQ reference, markup, selling price and credit days. Nothing
 * else."). Exactly these four fields, read from the request's own quotation: no customer, partner, cost, route, cargo or name. A field the quotation does not have is left out (null), never guessed.
 * packages/intake/test/staffline-approval-view.unit.test.ts holds the fields and the words.
 */
export interface ApprovalView { reference: string; markupPct: number | null; sellingPrice: { amount: number; currency: string } | null; creditDays: number | null }
export const APPROVAL_VIEW_FIELDS = ['reference', 'markupPct', 'sellingPrice', 'creditDays'] as const;
export function approvalView(a: ApprovalAsk): ApprovalView {
  return {
    reference: a.reference,
    markupPct: a.markupPct,
    sellingPrice: a.sell != null && a.currency ? { amount: a.sell, currency: a.currency } : null,
    creditDays: a.creditDays,
  };
}
const WHAT: Record<ApprovalAsk['kind'], string> = { markup: 'the margin', credit: 'the payment terms', protection_skip: 'skipping the partner protection document' };
/** The request in words, for the in-window message when the Owner allows prices on WhatsApp (the figures are money: never in a template, never when prices are not allowed). English first (decision 52). */
export function approvalWords(a: ApprovalAsk): string {
  const v = approvalView(a);
  const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    `RFQ ${v.reference} asks your approval of ${WHAT[a.kind]}.`,
    v.markupPct != null ? `Margin: ${v.markupPct}%` : null,
    v.sellingPrice ? `Selling price: ${v.sellingPrice.currency} ${money(v.sellingPrice.amount)}` : null,
    v.creditDays != null ? `Credit days: ${v.creditDays}` : null,
  ].filter((x): x is string => x !== null).join('\n');
}
