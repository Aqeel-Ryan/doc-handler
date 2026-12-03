import { stripQuoted } from '@spot/mail';
import { allotOf, type AllotResult, type AllotUser } from './allot.ts';
import { attachedMessages, isForwardSubject, parseForward, unwrapForwards } from './forward.ts';
import { looksLikeEnquiry } from './enquiry-rules.ts';
import type { InboundMail, Party, UnwrappedMail } from './types.ts';

/**
 * What a mail from INSIDE the company is. Three shapes:
 *   forward       a forward of a customer's mail (forward subject, a forwarded header block, or an attached .eml / .msg). The customer is the innermost
 *                 sender from outside the company, forwards of forwards included. No outside sender found: `customer` is null and the draft is held
 *                 until the coordinator picks the customer.
 *   plain_request "Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed".
 *   other         anything else: a card under "Mail that needs a person".
 * Whether the sender is inside, and verified, is decided before this (insideStanding). The caller must not store any mail text.
 */
export interface InsideContext { isInsideAddress(address: string): boolean; commonMailbox: string; users: AllotUser[] }

interface Common { requester: Party; newText: string; allot: AllotResult }
export type InsideClass =
  | (Common & { shape: 'forward'; original: UnwrappedMail; customer: Party | null; noOutsideSender: boolean; chain: UnwrappedMail[] })
  | (Common & { shape: 'plain_request' })
  | (Common & { shape: 'other' });

export type InsideStanding = 'outside' | 'inside' | 'inside_unverified';
/** Inside = a user or a company-domain address (never public webmail); an inside address that fails the sender check is not read (a person looks). */
export function insideStanding(mail: Pick<InboundMail, 'from' | 'senderCheck'>, isInsideAddress: (a: string) => boolean): InsideStanding {
  if (!isInsideAddress(mail.from.address)) return 'outside';
  return mail.senderCheck.verified ? 'inside' : 'inside_unverified';
}

const REQUEST_CUE = /\b(?:please\s+|pls\s+|kindly\s+)?(?:quote|quotation|rfq|enquiry|inquiry|offer)\b|عرض\s*سعر|اطلب\s*سعر|نرجو\s*(?:تسعير|عرض)/i;

/** Does the new text read like a request to quote? The enquiry gate (shipping words, not automatic mail) or a clear "please quote". */
export function readsLikeRequest(subject: string, newText: string): boolean {
  const m = { subject, body: newText };
  return looksLikeEnquiry(m) || REQUEST_CUE.test(`${subject}\n${newText.slice(0, 4000)}`);
}

export async function classifyInside(mail: InboundMail, ctx: InsideContext): Promise<InsideClass> {
  const requester = { address: mail.from.address.toLowerCase(), name: mail.from.name };
  const note = (t: string) => stripQuoted(t);
  const isFwd = isForwardSubject(mail.subject) || attachedMessages(mail).length > 0 || (!!parseForward(mail.text) && !/^\s*re\s*:/i.test(mail.subject));
  if (isFwd) {
    const u = await unwrapForwards(mail, ctx.isInsideAddress);
    const newText = u.chain[0]!.body;
    const original = u.outside ?? u.chain[u.chain.length - 1]!;
    return {
      shape: 'forward', original, requester, newText, chain: u.chain,
      customer: u.outside?.from ? { address: u.outside.from, name: u.outside.fromName } : null, noOutsideSender: !u.outside,
      allot: allotOf(newText, mail.to, mail.cc, ctx.commonMailbox, ctx.users, true),
    };
  }
  const newText = note(mail.text);
  const allot = allotOf(newText, mail.to, mail.cc, ctx.commonMailbox, ctx.users, true);
  return { shape: readsLikeRequest(mail.subject, newText) ? 'plain_request' : 'other', requester, newText, allot };
}
