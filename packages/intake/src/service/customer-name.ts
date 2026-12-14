import type { Tx } from '@spot/db';
import { addTimeline, audit, invalidateFor, noteAppliedEdit, recordReview } from '@spot/kernel';
import { upsertQuestionsDraft } from './drafts.ts';
import { emailDomain, isFreeMailDomain } from '../read/index.ts';
import { senderScope } from './learning-scope.ts';

/**
 * The name of a customer made from a mail (product owner's rule, 3 Dec 2026). The sender's display name is the CONTACT's name. The company's name comes from the
 * signature (or the request) when the mail says it; otherwise from the email domain; for a public webmail address it stays the contact's own name. Every name made
 * this way is "not confirmed": sourcing may go on, but a quotation cannot be drafted until a person confirms the name (one click, or an edit), recorded.
 */
export type NameSource = 'signature' | 'request' | 'domain' | 'contact';
export interface Derived { /** Where companyFromText came from, when this function chose it. */ source?: NameSource; companyFromText: string | null; fallback: { name: string; source: 'domain' | 'contact' } | null; contactName: string | null }

const squash = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A customer name as one key (no case, accents or punctuation): what two customers must not share. */
export const nameKey = squash;
const title = (s: string) => s.split(/[\s._-]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);

/** "abc-trading.com" -> "Abc Trading"; "mail.gulfbridge.com.qa" -> "Gulfbridge". Null for a public webmail domain. */
export function companyFromDomain(email: string): string | null {
  const d = emailDomain(email);
  if (!d || isFreeMailDomain(d)) return null;
  const parts = d.split('.');
  if (parts.length < 2) return null;
  let rest = parts.slice(0, -1);
  if (rest.length > 1 && SECOND_LEVEL.has(rest[rest.length - 1]!)) rest = rest.slice(0, -1);
  const label = rest[rest.length - 1];
  return label && label.length >= 2 ? title(label) : null;
}

const COMPANY_WORD = /\b(?:trading|l\.?l\.?c|w\.?l\.?l|fze|fzco|fzc|ltd|limited|co\.|company|group|est\.?|establishment|industries|industrial|factory|contracting|services|supplies|spares|logistics|enterprises|solutions|electronics|foods|pharma(?:ceuticals)?|international|holdings?|corporation|corp|inc|gmbh)(?![\p{L}])/iu;
const SIGN_OFF = /^\s*(?:best(?:\s+regards)?|kind\s+regards|warm\s+regards|regards|thanks(?:\s+and\s+regards)?|thank\s+you|sincerely|yours\s+(?:faithfully|sincerely|truly))\s*[,.!]?\s*$/i;
/** The company the signature names ("Alfardan Spares", "Rashid, Procurement Manager, Gulfbuild Trading LLC"): only a part with a company word in it, so a person's name is never taken for one. */
export function signatureCompany(body: string): string | null {
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (SIGN_OFF.test(lines[i]!)) { at = i; break; }
  if (at < 0) return null;
  for (const line of lines.slice(at + 1, at + 7)) {
    for (const part of line.split(/\s*[,|–]\s*|\s+-\s+/)) {
      if (part.length >= 3 && part.length <= 60 && !/[@:]|\d{4}|^(?:we|our|i|please)\b/i.test(part) && !/\b(?:manager|officer|executive|coordinator|department|specialist|supervisor|director|assistant)\b/i.test(part) && COMPANY_WORD.test(part)) return part.replace(/[.;]+$/, '');
    }
  }
  return null;
}

const GENERIC_LOCAL = /^(?:info|sales|admin|accounts?|procurement|purchase|purchasing|logistics|operations|ops|office|enquiry|enquiries|contact|hello|mail|team|support|import|export|rfqs?|quotes?|quotations?|freight|shipping|transport|supply|warehouse)$/i;
const compact = (s: string) => squash(s).replace(/ /g, '');
/**
 * Owner's order (14 Dec 2026): a business address gives the company (its domain, spelled as the signature spells it when the two agree) and the person (the part before the @). A webmail address gives no
 * company: the signature's company is used, else the part before the @. `body` is the sender's own new text; without it the signature is not looked at.
 */
export function deriveNames(o: { readName: string | null; senderName: string | null; email: string | null; body?: string }): Derived {
  const local = (o.email?.split('@')[0] ?? '').replace(/[+].*$/, '').replace(/\d+$/, '');
  const localName = local ? title(local) : null;
  const domain = o.email ? companyFromDomain(o.email) : null;
  const signed = o.body ? signatureCompany(o.body) : null;
  // a "company" that is only the sender's own name was taken from the display name, not from the mail's words
  const read = o.readName?.trim() && squash(o.readName) !== squash(o.senderName ?? '') ? o.readName.trim() : null;
  if (domain) {
    const spelled = [signed, read].find((x) => x && compact(x).includes(compact(domain))) ?? null;
    const contact = (localName && !GENERIC_LOCAL.test(local) ? localName : o.senderName?.trim()) || localName;
    return { companyFromText: spelled ?? domain, source: spelled ? 'signature' : 'domain', fallback: { name: domain, source: 'domain' }, contactName: contact };
  }
  const contact = o.senderName?.trim() || localName;
  const fallback = localName ? { name: localName, source: 'contact' as const } : null;
  const company = signed ?? read;
  return { companyFromText: company, ...(company ? { source: 'signature' as const } : {}), fallback, contactName: contact };
}

export class NameError extends Error { constructor(readonly code: 'not_found' | 'exists' | 'invalid', message: string) { super(message); } }

/** One click ("this name is right") or an edit (a new name). Recorded in the audit log and on the RFQ's timeline. */
export async function confirmCustomerName(tx: Tx, customerId: string, o: { name?: string; actor: string; rfqId?: string | null }): Promise<{ name: string; changed: boolean }> {
  const c = (await tx.query(`SELECT id, name, name_confirmed FROM customer WHERE id = $1 FOR UPDATE`, [customerId])).rows[0];
  if (!c) throw new NameError('not_found', 'That customer could not be found.');
  const next = o.name?.trim();
  if (next !== undefined && (next.length < 1 || next.length > 200)) throw new NameError('invalid', 'Type the customer name.');
  const changed = !!next && next !== c.name;
  if (changed) {
    const norm = squash(next!);
    if ((await tx.query(`SELECT 1 FROM customer WHERE name_norm = $1 AND id <> $2`, [norm, customerId])).rowCount) throw new NameError('exists', 'Another customer already has that name. Pick that customer instead.');
    await tx.query(`UPDATE customer SET name = $2, name_norm = $3 WHERE id = $1`, [customerId, next, norm]);
  }
  await tx.query(`UPDATE customer SET name_confirmed = true, name_source = 'person', name_confirmed_by = $2, name_confirmed_at = now() WHERE id = $1`, [customerId, o.actor]);
  await audit(tx, { actor: o.actor, action: changed ? 'customer.name_edited_and_confirmed' : 'customer.name_confirmed', entity: 'customer', entityId: customerId, data: { from: c.name, to: changed ? next : c.name } });
  if (o.rfqId) await addTimeline(tx, { rfqId: o.rfqId, actor: o.actor, kind: 'customer.name_confirmed', data: { customerId, edited: changed } });
  const scope = o.rfqId ? await senderScope(tx, o.rfqId, 'customer') : null;   // the learning: for this sender, the name as read is this confirmed name
  await recordReview(tx, { kind: 'customer_name', actor: o.actor, field: 'name', rfqId: o.rfqId ?? null, ctx: { type: 'customer', id: customerId }, systemAnswer: c.name, personAnswer: changed ? next : c.name, agreed: !changed,
    ...(scope ? { learn: { phrase: c.name as string, value: changed ? next! : (c.name as string), scope, target: 'customer_name' } } : {}) });
  return { name: changed ? next! : c.name, changed };
}

export class PickError extends Error { constructor(readonly code: 'unknown_customer' | 'unknown_contact', message: string) { super(message); } }

/**
 * The person picks the customer (and the contact) of an RFQ the system could not match by itself (review point R4; moved here from the controller, behaviour and codes unchanged).
 * Throws PickError (unknown_customer, unknown_contact); the review is logged once the pick is stored.
 */
export async function pickCustomer(tx: Tx, actor: string, rfqId: string, b: { customerId: string; contactId?: string | null }): Promise<{ ok: true }> {
  const c = (await tx.query(`SELECT id FROM customer WHERE id = $1`, [b.customerId])).rows[0];
  if (!c) throw new PickError('unknown_customer', 'That customer could not be found.');
  let contactId: string | null = null;
  if (b.contactId) {
    const k = (await tx.query(`SELECT id FROM customer_contact WHERE id = $1 AND customer_id = $2`, [b.contactId, b.customerId])).rows[0];
    if (!k) throw new PickError('unknown_contact', 'That contact does not belong to that customer.');
    contactId = k.id;
  }
  const before = (await tx.query(`SELECT customer_id, contact_id, customer_pick_needed, customer_name_read FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  // still held when the customer has contacts with an email and none was chosen
  const hasContacts = (await tx.query(`SELECT 1 FROM customer_contact WHERE customer_id = $1 AND email IS NOT NULL`, [b.customerId])).rowCount! > 0;
  const stillPick = contactId || !hasContacts ? null : 'contact';
  await tx.query(`UPDATE rfq SET customer_id = $2, contact_id = $3, customer_pick_needed = $4, held_reason = CASE WHEN $4::text IS NULL THEN NULL ELSE held_reason END, updated_at = now() WHERE id = $1`, [rfqId, b.customerId, contactId, stillPick]);
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.customer_picked', data: { customerId: b.customerId, contactId } });
  await audit(tx, { actor, action: 'rfq.customer_picked', entity: 'rfq', entityId: rfqId, data: { customerId: b.customerId, contactId } });
  // changing the customer (or the contact) of an RFQ after a recommendation picked it is a correction of what was learned (decision 46)
  if (before?.customer_id) await noteAppliedEdit(tx, { actor, rfqId, target: 'customer_pick', value: { customerId: b.customerId, contactId } });
  if (before?.customer_id !== b.customerId) await invalidateFor(tx, rfqId, ['customer'], actor, 'edit');   // a different customer: what was confirmed for the old one stops carrying
  await upsertQuestionsDraft(tx, rfqId, actor);
  // the learning: a held RFQ (the system could not match the customer) that a person settled; for this requester, the customer written this way is this customer (and contact)
  const scope = before?.customer_pick_needed && before.customer_name_read ? await senderScope(tx, rfqId, 'requester') : null;
  await recordReview(tx, { kind: 'customer_pick', actor, field: 'customer', rfqId, ctx: { type: 'customer', id: b.customerId }, systemAnswer: before?.customer_id ?? null, personAnswer: b.customerId,
    ...(scope ? { learn: { phrase: before!.customer_name_read as string, value: { customerId: b.customerId, contactId }, scope, target: 'customer_pick' } } : {}) });
  if (contactId || before?.contact_id) await recordReview(tx, { kind: 'customer_pick', actor, field: 'contact', rfqId, ctx: { type: 'customer', id: b.customerId }, systemAnswer: before?.contact_id ?? null, personAnswer: contactId });
  return { ok: true };
}
