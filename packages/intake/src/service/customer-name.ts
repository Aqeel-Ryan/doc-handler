import type { Tx } from '@spot/db';
import { addTimeline, audit } from '@spot/kernel';
import { emailDomain, isFreeMailDomain } from '../read/index.ts';

/**
 * The name of a customer made from a mail (product owner's rule, 3 Dec 2026). The sender's display name is the CONTACT's name. The company's name comes from the
 * signature (or the request) when the mail says it; otherwise from the email domain; for a public webmail address it stays the contact's own name. Every name made
 * this way is "not confirmed": sourcing may go on, but a quotation cannot be drafted until a person confirms the name (one click, or an edit), recorded.
 */
export type NameSource = 'signature' | 'request' | 'domain' | 'contact';
export interface Derived { companyFromText: string | null; fallback: { name: string; source: 'domain' | 'contact' } | null; contactName: string | null }

const squash = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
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

export function deriveNames(o: { readName: string | null; senderName: string | null; email: string | null }): Derived {
  const contact = o.senderName?.trim() || (o.email ? title(o.email.split('@')[0] ?? '') : '') || null;
  const read = o.readName?.trim() || null;
  // a "company" that is only the sender's own name was taken from the display name, not from the mail's words
  const companyFromText = read && squash(read) !== squash(o.senderName ?? '') ? read : null;
  const domain = o.email ? companyFromDomain(o.email) : null;
  const fallback = domain ? { name: domain, source: 'domain' as const } : contact ? { name: contact, source: 'contact' as const } : null;
  return { companyFromText, fallback, contactName: contact };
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
  return { name: changed ? next! : c.name, changed };
}
