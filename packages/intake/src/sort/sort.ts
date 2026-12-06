import type { PortResolver } from '@spot/kernel';
import { stripQuoted } from '@spot/mail';
import { allotWritten } from '../read/allot.ts';
import { isForwardSubject, parseForward } from '../read/forward.ts';
import {
  BODY_RULES, STRONG_ALONE, autoInBody, bodyIsOnlyAttachment, hasAsk, hasCargo, hasInvoice, hasLaneQuestion, hasRateSigns, hasRoute, hasShipping, isAutomatic, NOT_A_REQUEST, REQUEST_FILE, ROUTE_CUE, VAGUE_REF, SHIPPING_FILE,
  type SignCode, type SortRuleId,
} from './rules.ts';

/**
 * RULES-FIRST SORTING (decision 32). Given a mail's cheap facts it says what the mail is, in memory, with no write and no model:
 *   rfq_linked  it belongs to an RFQ we hold (the conversation, a Message-ID it answers, our reference in the subject or new text)
 *   known_party a customer contact or a freight partner is the sender
 *   sign        a sign of being an RFQ (shipping words, a route, cargo figures, an ask for a price; invoice words and "only an attachment" only with another sign or in the common mailbox)
 *   none        ordinary mail
 * `none` is never read by the model, never written to any table, never a card or an alert (decisions 13 and 30). Automatic-mail markers alone are never a sign.
 *
 * THE VERDICT (decisions 13 and 32, the owner's F2 ruling): the rules alone say one of three things, with no model, no attachment read and no image read:
 *   rfq       the rules SETTLE it: it is on an RFQ we hold (`rfq_linked`), or a SETTLING PATH below matched. Only RFQ mail goes on to the readers (rules reader, model, attachment and image readers).
 *   possible  there is a sign but nothing settles it: stored as codes only (provider ref, sign codes); a person decides ("Make an RFQ from it" reads it, then, for the first time).
 *   ordinary  no sign: nothing is stored, nothing is read.
 * The SETTLING PATHS (`SettlePath`), each one needs no more than the sender, the subject, the conversation and, when those do not settle it, the body:
 *   strong_signs        at least two of a route, cargo figures and an ask (for a price or for our help), or an ask together with shipping words (nouns of moving cargo: the words "quote" and "enquiry" are asks,
 *                       not shipping words): a clear request on its face. NEVER when the sender is a known freight partner (a partner is not a customer: its mail is a reply or an offer);
 *   known_customer_request  a known customer contact writes AND at least two of {shipping words, a route, cargo figures, an ask} are present (a known customer needs less on its face, but a bare "please quote" settles nothing);
 *   known_customer_file a known customer contact writes and a file is named as a request ("طلب_شحن.pdf", "RFQ.xlsx"): the file is read at the click, not here;
 *   inside_request      a colleague (a user or a company-domain address) writes AND the mail asks for a price: "Please quote ABC Trading, 2 x 40HC Shanghai to Hamad";
 *   inside_forward      a colleague FORWARDS a mail (a forward subject, a forwarded header block, an attached .eml or .msg) AND the mail or what it carries has a sign of a request (shipping words, a route, cargo figures, an ask);
 *   allot_line          in the COMMON mailbox, a colleague's allot line on the first line of the new text ("allot: sara", "@sara", "تخصيص: سارة"): the supervisor's way of handing an RFQ to a coordinator (decision 4).
 * Mail ABOUT cargo that is not a request (a status or arrival notice, a job application, a supplier's offer, an invoice) with no ask in it is ordinary (rule `not_a_request`).
 * A known customer or a known partner alone, a single shipping word, a route alone, cargo alone, an invoice or "only an attachment" are signs but never settle it: they are POSSIBLE.
 * The subject, the sender and the conversation are tried first; the BODY is asked for (through `body()`) only when those do not settle it, and `bodyOpened` says so.
 * The caller supplies the lookups (the intake wires its database reads; a test wires a map), so this file has no I/O of its own.
 */
export type SortClass = 'rfq_linked' | 'known_party' | 'sign' | 'none';
export type SettlePath = 'linked' | 'strong_signs' | 'known_customer_request' | 'known_customer_file' | 'inside_request' | 'inside_forward' | 'allot_line';
export type SortVerdict = 'rfq' | 'possible' | 'ordinary' | 'partner_reply';

export interface SortFacts {
  mailboxKind: 'personal' | 'common' | 'unknown';
  mailboxAddress?: string | null;
  from: string | null;
  subject: string;
  attachmentNames: string[];
  listUnsubscribe?: boolean;
  listId?: boolean;
  precedenceBulk?: boolean;
  autoSubmitted?: boolean;
  /** The mail sits in the mailbox's SENT folder (or carries the provider's sent mark). Sent mail may only be linked to an RFQ we already hold: never an RFQ, never a Possible RFQ (owner's G4, 5 Dec 2026). */
  sent?: boolean;
  /** The mail answers (In-Reply-To or References) a mail whose Message-ID is on one of the company's own domains: set by the caller, who has the headers and the domains. */
  answersOwnMail?: boolean;
  /** Auto-Submitted says auto-generated (a purchasing system): with no list header, not bulk. */
  autoGenerated?: boolean;
}
export interface SortLookups {
  /** The conversation id or a Message-ID header the mail answers is on an RFQ: its id. */
  linkedByKeys(): Promise<string | null>;
  /** The text holds our reference of an RFQ (new text only): its id. */
  linkedByRef(text: string): Promise<string | null>;
  knownSender(address: string): Promise<'customer' | 'partner' | null>;
  /** The sender is a colleague: a user of the company or an address on a company domain. Absent (the list, a test): nobody is a colleague, so the inside paths never settle. */
  insideSender?(address: string): Promise<boolean>;
}
export interface SortInput {
  facts: SortFacts; lookups: SortLookups;
  /** The body, asked for only when nothing before it settled the sort. */
  body: () => string;
  /** The place resolver, or a function that loads it: asked for only when a text has a cue for a route ("from", "to", an arrow). */
  resolver?: PortResolver | (() => Promise<PortResolver | undefined>);
}
export interface SortResult {
  class: SortClass;
  signs: SignCode[];
  /** At least two of route, cargo figures and an ask for a price (or an ask and shipping words with a route): "strong" for To do. */
  strong: boolean;
  rfqId: string | null;
  /** The rule that settled it (an id of SORT_RULES). */
  rule: SortRuleId;
  bodyOpened: boolean;
  /** The mail reads as a bill or an offer of rates (only meaningful when a sign exists): the list marks it "probably not". */
  billOrOffer: boolean;
  /** The list and the panel say "probably not": it reads as a bill or an offer, or its only sign is that a known customer or partner wrote (no request sign: no shipping word, route, cargo or ask). Rules only. */
  probablyNot: boolean;
  /** The rules SETTLE it as an RFQ (rfq_linked, or one of the settling paths): only then do the readers run. */
  settled: boolean;
  /** Which settling path matched (null when not settled). */
  path: SettlePath | null;
  verdict: SortVerdict;
  /** A known partner's mail that no RFQ holds and that looks like an answer to us (decision 41): shown as "Partner reply, not linked", never an RFQ, never read until a person links it. */
  partnerReply: boolean;
}

export const strongOf = (signs: SignCode[]): boolean => {
  const n = ['route', 'cargo_figures', 'price_ask'].filter((s) => signs.includes(s as SignCode)).length;
  return n >= 2 || (signs.includes('price_ask') && signs.includes('shipping_words'));
};
const REQUEST_SIGNS: readonly SignCode[] = ['shipping_words', 'route', 'cargo_figures', 'price_ask'];
const MESSAGE_FILE = /\.(?:eml|msg)$/i;

/** The settling paths in the order they are tried (docs/records/SORTER-HELDOUT.md and the header comment above). Pure. */
export function settlePath(o: { signs: SignCode[]; known: 'customer' | 'partner' | null; inside: boolean; forward: boolean; allot: boolean; requestFile: boolean; vague?: boolean; mailboxKind: SortFacts['mailboxKind'] }): SettlePath | null {
  if (o.inside && o.allot && o.mailboxKind === 'common') return 'allot_line';
  if (o.inside && o.forward && o.signs.some((s) => REQUEST_SIGNS.includes(s))) return 'inside_forward';
  if (o.inside && o.signs.includes('price_ask')) return 'inside_request';
  if (o.known === 'partner') return null;   // a partner is not a customer: whatever it writes about, it is not a new enquiry
  if (o.vague && !o.signs.includes('route') && !o.signs.includes('cargo_figures')) return null;   // "quote the same as before": nothing to read, a person says which shipment
  if (strongOf(o.signs)) return 'strong_signs';
  if (o.known === 'customer' && o.signs.filter((s) => REQUEST_SIGNS.includes(s)).length >= 2) return 'known_customer_request';
  if (o.known === 'customer' && o.requestFile) return 'known_customer_file';
  return null;
}

export async function sortMail(i: SortInput): Promise<SortResult> {
  const f = i.facts;
  let bodyOpened = false;
  const done = (cls: SortClass, rule: SortRuleId, signs: SignCode[] = [], rfqId: string | null = null, billOrOffer = false, path: SettlePath | null = null): SortResult => {
    const settled = cls === 'rfq_linked' || path !== null;
    const onlyKnown = signs.some((s) => s === 'known_customer' || s === 'known_partner') && !signs.some((s) => REQUEST_SIGNS.includes(s));
    return { class: cls, signs: [...new Set(signs)], strong: strongOf(signs), rfqId, rule, bodyOpened, billOrOffer, probablyNot: billOrOffer || onlyKnown, settled, path: cls === 'rfq_linked' ? 'linked' : path,
      partnerReply: rule === 'partner_reply_unlinked' || rule === 'body_partner_reply',
      verdict: cls === 'none' ? 'ordinary' : rule === 'partner_reply_unlinked' || rule === 'body_partner_reply' ? 'partner_reply' : settled ? 'rfq' : 'possible' };
  };
  const from = f.from?.toLowerCase() ?? null;
  let resolved: PortResolver | undefined, resolvedYet = false;
  const resolver = async (): Promise<PortResolver | undefined> => {
    if (!resolvedYet) { resolvedYet = true; resolved = typeof i.resolver === 'function' ? await i.resolver() : i.resolver; }
    return resolved;
  };
  const routeIn = async (text: string): Promise<boolean> => ROUTE_CUE.test(text) && hasRoute(text, await resolver());

  if (f.sent) {
    // SENT MAIL: the person answered from Outlook, Gmail or their own client. It may only be LINKED to an RFQ we hold (the conversation, a Message-ID it answers, our reference in the subject). Never an RFQ, never a
    // Possible RFQ, whoever the sender address is (an alias or a shared mailbox gets past the own-mail rule). The body is never opened.
    const k = await i.lookups.linkedByKeys();
    if (k) return done('rfq_linked', 'link_keys', [], k);
    const r = await i.lookups.linkedByRef(f.subject);
    if (r) return done('rfq_linked', 'ref_in_subject', [], r);
    return done('none', 'sent_mail');
  }
  if (from && f.mailboxAddress && from === f.mailboxAddress.toLowerCase()) return done('none', 'own_mail');
  const auto = { from, subject: f.subject, listUnsubscribe: f.listUnsubscribe, listId: f.listId, precedenceBulk: f.precedenceBulk, autoSubmitted: f.autoSubmitted, autoGenerated: f.autoGenerated };
  if (isAutomatic(auto)) return done('none', 'automatic_header');

  const byKeys = await i.lookups.linkedByKeys();
  if (byKeys) return done('rfq_linked', 'link_keys', [], byKeys);
  const bySubject = await i.lookups.linkedByRef(f.subject);
  if (bySubject) return done('rfq_linked', 'ref_in_subject', [], bySubject);

  const signs: SignCode[] = [];
  const known = from ? await i.lookups.knownSender(from) : null;
  if (known) signs.push(known === 'customer' ? 'known_customer' : 'known_partner');
  const inside = !!(from && i.lookups.insideSender && await i.lookups.insideSender(from));
  // A KNOWN PARTNER's mail that no RFQ holds (decision 41): an answer to a mail we sent from our own domain is "Partner reply, not linked" without opening the body
  if (known === 'partner' && !inside && f.answersOwnMail) return done('known_party', 'partner_reply_unlinked', [...signs, 'partner_reply_unlinked']);
  const subj = f.subject;
  let rule: SortRuleId = known ? 'known_sender' : 'subject_words';
  if (hasShipping(subj)) signs.push('shipping_words');
  if (await routeIn(subj)) signs.push('route');
  if (hasCargo(subj)) signs.push('cargo_figures');
  if (hasAsk(subj)) signs.push('price_ask');
  if (hasLaneQuestion(subj)) signs.push('lane_question');
  if (f.attachmentNames.some((n) => SHIPPING_FILE.test(n))) { signs.push('shipping_words'); if (!known && !signs.includes('route') && !hasShipping(subj)) rule = 'file_names'; }
  const weak: SignCode[] = [];
  if (hasInvoice(subj) || f.attachmentNames.some((n) => hasInvoice(n))) weak.push('invoice_words');
  const billOrOffer = hasInvoice(subj);

  const strongNow = signs.filter((s) => STRONG_ALONE.includes(s));
  const forwardHead = inside && (isForwardSubject(subj) || f.attachmentNames.some((n) => MESSAGE_FILE.test(n)));
  const requestFile = f.attachmentNames.some((n) => REQUEST_FILE.test(n));
  // about cargo but not a request (a status notice, a job application, a supplier's offer, an invoice): never settled from the subject; the body is read for an ask
  const notRequest = !inside && (NOT_A_REQUEST.test(subj) || hasInvoice(subj)) && !hasAsk(subj);
  const pathHead = notRequest ? null : settlePath({ signs, known, inside, forward: forwardHead, allot: false, requestFile, vague: VAGUE_REF.test(subj), mailboxKind: f.mailboxKind });
  if (pathHead) return done(known ? 'known_party' : 'sign', pathHead === 'inside_forward' || pathHead === 'inside_request' ? 'inside_sender' : rule, [...signs, ...weak], null, billOrOffer, pathHead);

  // The subject, the sender and the conversation did not SETTLE it (no sign at all, or a sign that is not enough): open the body (the only place the rules do).
  bodyOpened = true;
  const body = i.body();
  if (autoInBody(body)) return done('none', 'body_automatic');
  const byBody = await i.lookups.linkedByRef(body);
  if (byBody) return done('rfq_linked', 'ref_in_body', [], byBody);
  const text = stripQuoted(body).slice(0, 6000);
  if (notRequest && !hasAsk(text)) return done('none', 'not_a_request');
  if (hasShipping(text)) signs.push('shipping_words');
  if (await routeIn(text)) signs.push('route');
  if (hasCargo(text)) signs.push('cargo_figures');
  if (hasAsk(text)) signs.push('price_ask');
  if (hasLaneQuestion(text)) signs.push('lane_question');
  if (hasInvoice(text)) weak.push('invoice_words');
  if (f.attachmentNames.length && bodyIsOnlyAttachment(body)) weak.push('attachment_only');
  // a colleague's forward: the request is in what the mail carries (quoted history that stripQuoted cut), so the whole body is looked at for its signs; an allot line is on the first line of the NEW text
  const forward = inside && (forwardHead || parseForward(body) !== null);
  if (forward) {
    const raw = body.slice(0, 8000);
    if (hasShipping(raw)) signs.push('shipping_words');
    if (await routeIn(raw)) signs.push('route');
    if (hasCargo(raw)) signs.push('cargo_figures');
    if (hasAsk(raw)) signs.push('price_ask');
  }
  const allot = inside && allotWritten(body) !== null;
  const pathBody = settlePath({ signs, known, inside, forward, allot, requestFile, vague: VAGUE_REF.test(`${subj}\n${text}`), mailboxKind: f.mailboxKind });
  const strongAll = signs.filter((s) => STRONG_ALONE.includes(s));
  const bill = billOrOffer || hasInvoice(text);
  const all = [...signs, ...weak];
  if (pathBody) return done(known ? 'known_party' : 'sign', pathBody === 'allot_line' ? 'body_allot_line' : pathBody === 'inside_forward' || pathBody === 'inside_request' ? 'body_inside_sender' : 'body_words', all, null, bill, pathBody);
  // POSSIBLE RFQ (decision 40) is only for mail the sorter thinks may be an RFQ: a sign OF A REQUEST (an ask for a price, a question whether we serve a lane, a route, cargo figures), a file named as an enquiry, or a
  // known customer who writes with a file or a request word. A lone shipping word (a status notice, chatter, a supplier's offer, a container number) is not a sign of a request: ordinary mail.
  // a known partner: rate signs and no ask of us = a reply; an ask of its own is a new request (a Possible RFQ below); nothing at all = ordinary
  if (known === 'partner' && !inside) {
    const asks = signs.includes('price_ask') || signs.includes('lane_question');
    if (hasRateSigns(text) || hasRateSigns(subj)) return done('known_party', 'body_partner_reply', [...all, 'partner_reply_unlinked'], null, bill);   // a rate in it: an answer (an ask in the same mail is the partner's own wording)
    if (!asks) return done('none', 'body_words');
  }
  // a request has an ASK, a LANE QUESTION or a ROUTE; cargo figures count only when the SUBJECT carries them ("2 x 40HC FOB"): in a body they sit in offers, notices and chatter too (rule found with set D)
  const requestShaped = signs.some((s) => s === 'price_ask' || s === 'lane_question' || s === 'route') || hasCargo(subj);
  const fileNamed = f.attachmentNames.some((n) => SHIPPING_FILE.test(n));
  const knownWrites = known === 'customer' && (f.attachmentNames.length > 0 || requestShaped);
  if (strongAll.length && (requestShaped || fileNamed || knownWrites)) return done(known ? 'known_party' : 'sign', strongNow.length ? 'sign_unsettled' : 'body_words', all, null, bill);
  if (weak.includes('attachment_only') && f.mailboxKind === 'common') return done('sign', 'body_only_attachment', weak, null, bill);
  return done('none', 'body_words');
}

/** True when this rule id is one that reads the body. */
export const opensBody = (rule: string): boolean => BODY_RULES.has(rule);
