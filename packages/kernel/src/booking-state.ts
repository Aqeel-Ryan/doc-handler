import type { Tx } from '@spot/db';

/**
 * THE STATE OF A BOOKING LEG (round 2.3; migration 0065), worked out from stored facts and never stored, so it cannot drift. It lives in the kernel because two packages ask it: the booking service
 * (packages/outcome) and the Send route's checks (packages/quoting), and neither may import the other. Reads only.
 */
export type LegState = 'asking' | 'protection_drafted' | 'protection_sent' | 'reply_in' | 'skip_pending' | 'ready' | 'confirmed' | 'protection_declined' | 'booking_declined' | 'cancelled';
export interface LegRow { id: string; rfq_id: string; partner_id: string; [k: string]: any }

/** What a leg's state is worked out from. */
export interface LegFacts { protectionMessage: string | null; reply: boolean; approval: string | null; confirmationDraft: string | null }
/** THE state of a leg (pure). `cases` empty: no protection step applies. */
export function legStateOf(l: Pick<LegRow, 'cancelled_at' | 'booking_declined_at' | 'confirmed_at' | 'protection_declined_at' | 'protection_answer' | 'reply_read_at'> & { cases: string[] }, f: LegFacts): LegState {
  if (l.cancelled_at) return 'cancelled';
  if (l.booking_declined_at) return 'booking_declined';
  if (l.confirmed_at) return 'confirmed';
  if (l.protection_declined_at) return 'protection_declined';
  if (!l.cases.length) return 'ready';
  if (!l.protection_answer) return 'asking';
  if (l.protection_answer === 'no') {
    if (!f.approval) return 'ready';                       // skipped by the coordinator (no manager to ask): recorded with a reason
    if (f.approval === 'approved') return 'ready';
    return f.approval === 'pending' ? 'skip_pending' : 'asking';   // declined or cancelled (the manager was removed): the coordinator answers again
  }
  // yes
  if (f.protectionMessage === 'draft' || f.protectionMessage === 'failed') return 'protection_drafted';
  if (f.protectionMessage === 'cancelled' || f.protectionMessage === null) return 'asking';
  if (f.protectionMessage === 'sending') return 'protection_sent';
  if (!f.reply) return 'protection_sent';
  return l.reply_read_at ? 'ready' : 'reply_in';
}

export async function legFacts(tx: Tx, l: LegRow): Promise<LegFacts> {
  const pm = l.protection_message_id ? (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [l.protection_message_id])).rows[0]?.status ?? null : null;
  const reply = (await tx.query(`SELECT 1 FROM partner_reply WHERE rfq_id = $1 AND partner_id = $2 AND purpose = 'protection' LIMIT 1`, [l.rfq_id, l.partner_id])).rowCount! > 0;
  const approval = l.skip_approval_id ? (await tx.query(`SELECT status FROM approval_request WHERE id = $1`, [l.skip_approval_id])).rows[0]?.status ?? null : null;
  const cd = l.confirmation_message_id ? (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [l.confirmation_message_id])).rows[0]?.status ?? null : null;
  return { protectionMessage: pm, reply, approval, confirmationDraft: cd };
}
/**
 * The facts of MANY legs in four set-based reads (round 6.0: the smart-folder counts must not cost a query per leg). Same four questions as `legFacts`, answered together; the result for a leg is the same.
 * The reply question is per (rfq, partner), as the single one is.
 */
export async function legFactsMany(tx: Tx, legs: LegRow[]): Promise<Map<string, LegFacts>> {
  const out = new Map<string, LegFacts>();
  if (!legs.length) return out;
  const msgIds = [...new Set(legs.flatMap((l) => [l.protection_message_id, l.confirmation_message_id]).filter((x): x is string => !!x))];
  const apprIds = [...new Set(legs.map((l) => l.skip_approval_id).filter((x): x is string => !!x))];
  const msg = new Map<string, string>();
  if (msgIds.length) for (const r of (await tx.query(`SELECT id, status FROM rfq_message WHERE id = ANY($1::uuid[])`, [msgIds])).rows) msg.set(r.id, r.status);
  const appr = new Map<string, string>();
  if (apprIds.length) for (const r of (await tx.query(`SELECT id, status FROM approval_request WHERE id = ANY($1::uuid[])`, [apprIds])).rows) appr.set(r.id, r.status);
  const replied = new Set<string>();
  for (const r of (await tx.query(
    `SELECT DISTINCT pr.rfq_id, pr.partner_id FROM partner_reply pr WHERE pr.purpose = 'protection' AND pr.rfq_id = ANY($1::uuid[])`, [[...new Set(legs.map((l) => l.rfq_id))]])).rows) replied.add(`${r.rfq_id}|${r.partner_id}`);
  for (const l of legs) out.set(l.id, {
    protectionMessage: l.protection_message_id ? msg.get(l.protection_message_id) ?? null : null,
    reply: replied.has(`${l.rfq_id}|${l.partner_id}`),
    approval: l.skip_approval_id ? appr.get(l.skip_approval_id) ?? null : null,
    confirmationDraft: l.confirmation_message_id ? msg.get(l.confirmation_message_id) ?? null : null,
  });
  return out;
}
/** The state of many legs, set-based (the same answer as `stateOfRow` for each). */
export async function legStatesMany(tx: Tx, legs: LegRow[]): Promise<Map<string, LegState>> {
  const facts = await legFactsMany(tx, legs);
  return new Map(legs.map((l) => [l.id, legStateOf({ ...l, cases: l.cases ?? [] } as never, facts.get(l.id)!)]));
}
export const stateOfRow = async (tx: Tx, l: LegRow): Promise<{ state: LegState; facts: LegFacts }> => { const facts = await legFacts(tx, l); return { state: legStateOf({ ...l, cases: l.cases ?? [] } as never, facts), facts }; };


/** Whether the booking confirmation may be written or sent now, as a sentence for the person (null when it may). The Send route asks the same question again. */
export async function bookingBlocked(tx: Tx, l: LegRow): Promise<string | null> {
  const { state } = await stateOfRow(tx, l);
  if (state === 'protection_declined') return 'The partner declined the protection document. Book anyway (skip it), or reopen the RFQ.';
  if (state === 'booking_declined') return 'The partner declined this booking.';
  if (state === 'cancelled') return 'This RFQ was reopened.';
  if (state === 'skip_pending') return 'Waiting for the manager to approve skipping the protection document.';
  if (state === 'reply_in') return 'Read the partner’s reply first, then tick that you have read it.';
  if (state !== 'ready' && state !== 'confirmed') return 'Finish the protection document step first.';
  const ps = (await tx.query(`SELECT role, name, source FROM rfq_party WHERE rfq_id = $1`, [l.rfq_id])).rows;
  const sh = ps.find((p) => p.role === 'shipper' && String(p.name).trim()), co = ps.find((p) => p.role === 'consignee' && String(p.name).trim());
  if (!sh || !co) return 'Name the shipper and the consignee on the RFQ before the booking confirmation is written.';
  // EVERY party that will be printed must be checked by a person (a notify party read from the customer's mail after the first check is not): the simpler safe rule
  const unchecked = ps.find((p) => String(p.name).trim() && p.source !== 'person');
  if (unchecked) return `Check the ${unchecked.role === 'notify' ? 'notify party' : unchecked.role} on the RFQ first: press “Looks right”.`;
  return null;
}

