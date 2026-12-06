import type { Tx } from '@spot/db';
import { colleagueCounts } from '../service/colleague.ts';
import { customerHabits, type CustomerHabits } from './habits.ts';

/**
 * The deterministic social signals of decision 37, for RFQ bunches only, never about price (decision 19), shown to the person and never acted on:
 *   (1) who is who, (2) who is waiting on whom and since when, (4) what changed since this person last looked, (5) the customer's habits.
 * (3) urgency and mood is another agent's work (the separate mood-reader package): `mood` stays null here and is the documented place for it (panel.ts, PanelRfq.mood).
 * No model, no mail text: counts, times and roles only.
 */

// ── (1) who is who ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type PartyRole = 'customer' | 'new' | 'partner' | 'colleague';
export interface Participant { address: string; name: string | null }
export interface KnownParties { customers: string[]; partners: string[]; colleagues: string[]; companyDomains: string[] }
export interface WhoIsWho { address: string; name: string | null; role: PartyRole }

const lc = (s: string) => s.trim().toLowerCase();
/** Names who each participant of a bunch is: the customer's side, a partner, a colleague (a company user or a company domain), or someone NEW (an address nobody on this RFQ has used before). */
export function whoIsWho(participants: Participant[], k: KnownParties): WhoIsWho[] {
  const set = (xs: string[]) => new Set(xs.map(lc));
  const customers = set(k.customers), partners = set(k.partners), colleagues = set(k.colleagues), domains = set(k.companyDomains);
  const seen = new Set<string>();
  const out: WhoIsWho[] = [];
  for (const p of participants) {
    const a = lc(p.address);
    if (!a || seen.has(a)) continue;
    seen.add(a);
    const domain = a.split('@')[1] ?? '';
    const role: PartyRole = partners.has(a) ? 'partner' : colleagues.has(a) || domains.has(domain) ? 'colleague' : customers.has(a) ? 'customer' : 'new';
    out.push({ address: a, name: p.name, role });
  }
  return out;
}

/** The addresses that are known on one RFQ: its customer's contacts, the RFQ's own addresses, the partners, the company's people and domains. */
export async function knownParties(tx: Tx, rfqId: string): Promise<KnownParties> {
  const r = (await tx.query(`SELECT customer_id, lower(customer_email) AS customer_email, lower(requested_by_email) AS requested_by_email, mentioned_emails FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r) return { customers: [], partners: [], colleagues: [], companyDomains: [] };
  const contacts = r.customer_id ? (await tx.query(`SELECT lower(email) AS e FROM customer_contact WHERE customer_id = $1 AND email IS NOT NULL`, [r.customer_id])).rows.map((x) => x.e as string) : [];
  const partners = (await tx.query(`SELECT lower(e) AS e FROM freight_partner p, unnest(p.emails) e`)).rows.map((x) => x.e as string);
  const users = (await tx.query(`SELECT lower(email) AS e FROM app_user`)).rows.map((x) => x.e as string);
  const domains = (await tx.query(`SELECT domain FROM company_domain`)).rows.map((x) => x.domain as string);
  return { customers: [...contacts, ...(r.customer_email ? [r.customer_email] : [])], partners, colleagues: [...users, ...(r.requested_by_email ? [r.requested_by_email] : [])], companyDomains: domains };
}

// ── (2) who is waiting on whom, since when ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Waiting {
  /** The customer wrote and nobody of ours has answered since (an open RFQ). `since` is when they wrote. */
  customerWaitingOnUs: { since: string } | null;
  /** We wrote to the customer (questions, the quotation, a reminder) and they have not written since. */
  usWaitingOnCustomer: { since: string } | null;
  /** Partners that were asked and have not replied: how many, and the oldest request. */
  usWaitingOnPartners: { count: number; since: string } | null;
  /** Questions to a colleague with no reply yet (decision 48): how many, and the oldest. */
  usWaitingOnColleague: { count: number; since: string } | null;
}

export async function waitingOn(tx: Tx, rfqId: string): Promise<Waiting> {
  const st = (await tx.query(`SELECT status, created_at FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!st || st.status !== 'open') return { customerWaitingOnUs: null, usWaitingOnCustomer: null, usWaitingOnPartners: null, usWaitingOnColleague: null };
  const inAt = (await tx.query(`SELECT max(received_at) AS t FROM rfq_mail_ref WHERE rfq_id = $1 AND direction = 'in' AND role IN ('customer', 'inside')`, [rfqId])).rows[0]?.t as Date | null;
  const sentHere = (await tx.query(`SELECT max(sent_at) AS t FROM rfq_message WHERE rfq_id = $1 AND status = 'sent' AND kind IN ('customer_questions', 'customer_reply', 'quotation', 'customer_reminder')`, [rfqId])).rows[0]?.t as Date | null;
  // an answer the person sent from their own mail client (read from the Sent folder and linked to this RFQ: role 'sent'): it counts as ours, the same as one sent here
  const sentOutside = (await tx.query(`SELECT max(received_at) AS t FROM rfq_mail_ref WHERE rfq_id = $1 AND direction = 'out' AND role = 'sent'`, [rfqId])).rows[0]?.t as Date | null;
  const out = sentHere && sentOutside ? (new Date(sentHere) > new Date(sentOutside) ? sentHere : sentOutside) : (sentHere ?? sentOutside);
  const asked = inAt ?? st.created_at as Date;   // an RFQ made by hand has no mail: it waits on us since it was made
  const iso = (d: Date) => new Date(d).toISOString();
  let customerWaitingOnUs: Waiting['customerWaitingOnUs'] = null, usWaitingOnCustomer: Waiting['usWaitingOnCustomer'] = null;
  if (!out || new Date(asked) > new Date(out)) customerWaitingOnUs = { since: iso(asked) };
  else usWaitingOnCustomer = { since: iso(out) };
  const p = (await tx.query(
    `SELECT count(*)::int AS n, min(m.sent_at) AS since FROM rfq_message m
      WHERE m.rfq_id = $1 AND m.kind = 'partner_request' AND m.status = 'sent'
        AND NOT EXISTS (SELECT 1 FROM partner_reply pr WHERE pr.rfq_id = m.rfq_id AND pr.partner_id = m.partner_id)`, [rfqId])).rows[0];
  const col = (await colleagueCounts(tx, [rfqId])).get(rfqId);
  return { customerWaitingOnUs, usWaitingOnCustomer, usWaitingOnPartners: p?.n ? { count: p.n, since: iso(p.since) } : null, usWaitingOnColleague: col?.waiting && col.since ? { count: col.waiting, since: col.since } : null };
}

// ── (4) what changed since this person last looked ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The kinds of change that are worth a line, as codes the screen words in both languages ("2 partner replies, a customer answer"). Never a figure, never a price. */
export const CHANGE_CODES = ['partner_reply', 'customer_answer', 'customer_mail', 'colleague_mail', 'partner_declined', 'approval_decided', 'prices_compared', 'replies_closed', 'assigned', 'closed'] as const;
export type ChangeCode = (typeof CHANGE_CODES)[number];
export interface ChangedSince { since: string | null; firstLook: boolean; events: Array<{ code: ChangeCode; count: number }> }

/** Pure: timeline events (kind, data) to counted change codes, in a fixed order. */
export function summariseChanges(events: Array<{ kind: string; data: Record<string, unknown> }>): Array<{ code: ChangeCode; count: number }> {
  const n = new Map<ChangeCode, number>();
  const add = (c: ChangeCode) => n.set(c, (n.get(c) ?? 0) + 1);
  for (const e of events) {
    switch (e.kind) {
      case 'partner.replied': add('partner_reply'); break;
      case 'customer.answered': add('customer_answer'); break;
      // a partner's mail is counted by its own reply event (partner.replied), our own sent mail is not news: neither is counted as a customer's mail
      case 'mail.arrived': if (e.data.role === 'customer') add('customer_mail'); else if (e.data.role === 'inside') add('colleague_mail'); break;
      case 'approval.approved': case 'approval.declined': add('approval_decided'); break;
      case 'compare.built': add('prices_compared'); break;
      case 'sourcing.closed': add('replies_closed'); break;
      case 'rfq.assigned': case 'rfq.claimed': add('assigned'); break;
      case 'rfq.won': case 'rfq.lost': case 'rfq.expired': case 'rfq.cancelled': add('closed'); break;
      default: break;
    }
  }
  return CHANGE_CODES.filter((c) => n.has(c)).map((code) => ({ code, count: n.get(code)! }));
}

export async function changedSince(tx: Tx, userId: string, rfqId: string): Promise<ChangedSince> {
  const v = (await tx.query(`SELECT viewed_at FROM rfq_user_view WHERE user_id = $1 AND rfq_id = $2`, [userId, rfqId])).rows[0];
  if (!v) return { since: null, firstLook: true, events: [] };
  const rows = (await tx.query(`SELECT kind, data FROM timeline_event WHERE rfq_id = $1 AND at > $2 AND actor <> $3 ORDER BY id`, [rfqId, v.viewed_at, `user:${userId}`])).rows as Array<{ kind: string; data: Record<string, unknown> }>;
  return { since: new Date(v.viewed_at).toISOString(), firstLook: false, events: summariseChanges(rows) };
}

/** The person has looked now (opened the bunch or the panel). One row per person and RFQ. */
export async function markLooked(tx: Tx, userId: string, rfqId: string): Promise<void> {
  await tx.query(`INSERT INTO rfq_user_view (tenant_id, user_id, rfq_id, viewed_at) VALUES (app_current_tenant(), $1, $2, now()) ON CONFLICT (tenant_id, user_id, rfq_id) DO UPDATE SET viewed_at = now()`, [userId, rfqId]);
}

export type { CustomerHabits };
export { customerHabits };
