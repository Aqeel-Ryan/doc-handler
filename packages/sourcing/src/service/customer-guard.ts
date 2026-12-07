import type { Tx } from '@spot/db';
import { SourcingError } from './errors.ts';
import { withoutPartyNames, type PartyLine } from './booking-text.ts';

/**
 * The rule that a partner never sees the customer, as a check on text a PERSON wrote or edited (the generated text cannot hold the customer: see request-text.ts).
 * It reads what identifies the customer or the person who asked inside: the customer's name and the name as it was read from the mail, the contact's name and
 * email, the reference the customer gave, the requester and forwarder (names and emails). Anything that appears in the subject or body refuses the edit.
 * It lives apart from request-text.ts on purpose: that module reads no customer row.
 */
export interface Forbidden { names: string[]; emails: string[]; refs: string[]; /** the contact's, the requester's and the forwarder's names (not the customer's own) */ people?: string[] }

const MIN = 3;
const squash = (s: string) => ` ${s.normalize('NFKD').replace(/[\p{Mn}\p{Cf}\u0640]/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')} `;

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
  const people = [r.contact_name, r.requested_by_name, r.requester_name, r.forwarder_name].filter((x): x is string => typeof x === 'string' && x.trim().length >= MIN);
  return { names: [...new Set(names)], emails: [...new Set(emails)], refs: [...new Set(refs)], people: [...new Set(people)] };
}

const COMPANY_MONEY = /\b(margin|mark-?up|our cost|selling price|sell rate)\b/i;

/** The first thing in `texts` that must not reach a partner, as a sentence for the person; null when the text is clean. Pure. */
export function findForbidden(texts: string[], f: Forbidden): string | null {
  const flat = texts.join('\n').replace(/[\p{Cf}\u0640]/gu, '');   // zero-width and soft-hyphen characters, and the Arabic tatweel, are not a way round the check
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


/** The parties of the RFQ as the booking confirmation renders them (the one place a partner reads a party: decision 16). */
export async function bookingParties(tx: Tx, rfqId: string): Promise<PartyLine[]> {
  return (await tx.query(`SELECT role, name, country, address_text FROM rfq_party WHERE rfq_id = $1 ORDER BY role`, [rfqId])).rows
    .map((r) => ({ role: r.role, name: String(r.name), country: r.country ?? null, address: r.address_text ?? null }) as PartyLine);
}

const PHONE = /\+?\d[\d\s().-]{7,}\d/;
const ATTN = /\b(attn|attention|c\/o)\b\s*:?/i;
const clean = (m: string) => m.replace(/ Partners must never see it: remove it\.$/, '');
/**
 * A party line prints the party's name, country and address note. The NAME may be the customer's (that is the one allowed thing) but must hold no email, reference, margin word, phone, "Attn:" or the contact's or requester's
 * name; the country and address note must hold none of those AND not the customer's name. Applied to EVERY party that can render (any role with a name), person-checked or not: the person edits the party first.
 */
export function assertPartyLinesClean(f: Forbidden, parties: PartyLine[]): void {
  for (const p of parties) {
    const who = `${p.role === 'notify' ? 'notify party' : p.role} (${p.name})`;
    const inName = findForbidden([p.name], { names: f.people ?? [], emails: f.emails, refs: f.refs }) ?? (PHONE.test(p.name) || ATTN.test(p.name) ? 'a phone number or a contact ("Attn:")' : null);
    if (inName) throw new SourcingError('refused', `The name of the ${who} cannot go to a partner: ${clean(inName)}. Edit the party on the RFQ first.`);
    const t = [p.country ?? '', p.address ?? ''].join('\n');
    const inNote = findForbidden([t], { names: f.names, emails: f.emails, refs: f.refs }) ?? (PHONE.test(t) || ATTN.test(t) ? 'a phone number or a contact ("Attn:")' : null);
    if (inNote) throw new SourcingError('refused', `The address note of the ${who} cannot go to a partner: ${clean(inNote)}. Edit the party on the RFQ first.`);
  }
}

export interface BookingTexts { subject: string; body: string; /** the footer's text and its plain HTML */ footer?: string[] }
/**
 * The same rule for the BOOKING CONFIRMATION, the one message that shows a partner the shipper and consignee (decision 16), NARROWED (round 2.3 review B1):
 *  - the subject and the footer are checked by the plain rule, no exception;
 *  - the BODY may carry only the party NAME(S) of the person-checked parties, exactly as the rendered block prints them (first occurrence of each rendered line): those names are taken out of a COPY, and the full check
 *    (customer and contact names, emails, references, margin words, the recipients) runs on the rest;
 *  - the FULL unstripped body is also checked for emails, references and margin words, so nothing hides inside a party line;
 *  - the country and address note a party line prints must pass the same checks, hold no phone or "Attn:" (assertPartyLinesClean).
 * A party read from the customer's own mail (source 'mail') is never an exception: a person confirms it first.
 */
export async function assertNoCustomerBooking(tx: Tx, rfqId: string, t: BookingTexts, recipients: string[] = []): Promise<void> {
  const rows = (await tx.query(`SELECT role, name, country, address_text, source FROM rfq_party WHERE rfq_id = $1 AND btrim(name) <> ''`, [rfqId])).rows;
  const toLine = (r: Record<string, any>) => ({ role: r.role, name: String(r.name), country: r.country ?? null, address: r.address_text ?? null }) as PartyLine;
  const f = await forbiddenFor(tx, rfqId);
  assertPartyLinesClean(f, rows.map(toLine));   // EVERY party that can render, whoever checked it
  await assertNoCustomer(tx, rfqId, [t.subject, ...(t.footer ?? [])], recipients);
  await assertNoCustomer(tx, rfqId, [withoutPartyNames(t.body, rows.filter((r) => r.source === 'person').map(toLine))], []);
  const hit = findForbidden([t.body], { names: [], emails: f.emails, refs: f.refs });
  if (hit) throw new SourcingError('refused', hit);
}
