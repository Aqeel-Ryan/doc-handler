import type { Tx } from '@spot/db';
import { SourcingError } from './errors.ts';

/**
 * The rule that a partner never sees the customer, as a check on text a PERSON wrote or edited (the generated text cannot hold the customer: see request-text.ts).
 * It reads what identifies the customer or the person who asked inside: the customer's name and the name as it was read from the mail, the contact's name and
 * email, the reference the customer gave, the requester and forwarder (names and emails). Anything that appears in the subject or body refuses the edit.
 * It lives apart from request-text.ts on purpose: that module reads no customer row.
 */
export interface Forbidden { names: string[]; emails: string[]; refs: string[] }

const MIN = 3;
const squash = (s: string) => ` ${s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')} `;

export async function forbiddenFor(tx: Tx, rfqId: string): Promise<Forbidden> {
  const r = (await tx.query(
    `SELECT r.customer_name_read, r.customer_email, r.customer_ref, r.requested_by_name, r.requested_by_email, r.forwarded_by_email,
            c.name AS customer_name, k.name AS contact_name, k.email AS contact_email, ru.display_name AS requester_name, ru.email AS requester_user_email, fu.display_name AS forwarder_name, fu.email AS forwarder_user_email
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
       LEFT JOIN customer_contact k ON k.id = r.contact_id AND k.tenant_id = r.tenant_id
       LEFT JOIN app_user ru ON ru.id = r.requested_by_id AND ru.tenant_id = r.tenant_id
       LEFT JOIN app_user fu ON fu.id = r.forwarded_by_id AND fu.tenant_id = r.tenant_id
     WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  const names = [r.customer_name, r.customer_name_read, r.contact_name, r.requested_by_name, r.requester_name, r.forwarder_name].filter((x): x is string => typeof x === 'string' && x.trim().length >= MIN);
  const emails = [r.customer_email, r.contact_email, r.requested_by_email, r.forwarded_by_email, r.requester_user_email, r.forwarder_user_email].filter((x): x is string => typeof x === 'string' && x.includes('@')).map((e) => e.toLowerCase());
  const refs = [r.customer_ref].filter((x): x is string => typeof x === 'string' && x.trim().length >= MIN);
  return { names: [...new Set(names)], emails: [...new Set(emails)], refs: [...new Set(refs)] };
}

const COMPANY_MONEY = /\b(margin|mark-?up|our cost|selling price|sell rate)\b/i;

/** The first thing in `texts` that must not reach a partner, as a sentence for the person; null when the text is clean. Pure. */
export function findForbidden(texts: string[], f: Forbidden): string | null {
  const flat = texts.join('\n');
  const lower = flat.toLowerCase();
  const sq = squash(flat);
  for (const e of f.emails) if (lower.includes(e)) return `This text contains an email address that belongs to the customer or to the person who asked (${e}). Partners must never see it: remove it.`;
  for (const n of f.names) if (sq.includes(squash(n))) return `This text names the customer or the person who asked (“${n}”). Partners must never see it: remove it.`;
  for (const ref of f.refs) if (sq.includes(squash(ref))) return `This text contains the customer's own reference (“${ref}”). Partners must never see it: remove it.`;
  if (COMPANY_MONEY.test(flat)) return 'This text mentions a margin or a cost of ours. Partners must never see it: remove it.';
  return null;
}

/** Throws SourcingError('refused') when the text would show the customer (or our margin) to a partner. */
export async function assertNoCustomer(tx: Tx, rfqId: string, texts: string[], recipients: string[] = []): Promise<void> {
  const f = await forbiddenFor(tx, rfqId);
  const to = recipients.map((x) => x.toLowerCase()).find((x) => f.emails.includes(x));
  if (to) throw new SourcingError('refused', `${to} is the customer's (or the requester's) address. A partner message is never sent there.`);
  const hit = findForbidden(texts, f);
  if (hit) throw new SourcingError('refused', hit);
}
