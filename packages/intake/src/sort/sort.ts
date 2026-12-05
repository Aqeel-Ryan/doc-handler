import type { PortResolver } from '@spot/kernel';
import { stripQuoted } from '@spot/mail';
import {
  BODY_RULES, STRONG_ALONE, autoInBody, bodyIsOnlyAttachment, hasAsk, hasCargo, hasInvoice, hasRoute, hasShipping, isAutomatic, ROUTE_CUE, SHIPPING_FILE,
  type SignCode, type SortRuleId,
} from './rules.ts';

/**
 * RULES-FIRST SORTING (decision 32). Given a mail's cheap facts it says what the mail is, in memory, with no write and no model:
 *   rfq_linked  it belongs to an RFQ we hold (the conversation, a Message-ID it answers, our reference in the subject or new text)
 *   known_party a customer contact or a freight partner is the sender
 *   sign        a sign of being an RFQ (shipping words, a route, cargo figures, an ask for a price; invoice words and "only an attachment" only with another sign or in the common mailbox)
 *   none        ordinary mail
 * `none` is never read by the model, never written to any table, never a card or an alert (decisions 13 and 30). Automatic-mail markers alone are never a sign.
 * The subject, the sender and the conversation are tried first; the BODY is asked for (through `body()`) only when those do not settle it, and `bodyOpened` says so.
 * The caller supplies the lookups (the intake wires its database reads; a test wires a map), so this file has no I/O of its own.
 */
export type SortClass = 'rfq_linked' | 'known_party' | 'sign' | 'none';

export interface SortFacts {
  mailboxKind: 'personal' | 'common' | 'unknown';
  mailboxAddress?: string | null;
  from: string | null;
  subject: string;
  attachmentNames: string[];
  listUnsubscribe?: boolean;
  precedenceBulk?: boolean;
  autoSubmitted?: boolean;
}
export interface SortLookups {
  /** The conversation id or a Message-ID header the mail answers is on an RFQ: its id. */
  linkedByKeys(): Promise<string | null>;
  /** The text holds our reference of an RFQ (new text only): its id. */
  linkedByRef(text: string): Promise<string | null>;
  knownSender(address: string): Promise<'customer' | 'partner' | null>;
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
}

const strongOf = (signs: SignCode[]): boolean => {
  const n = ['route', 'cargo_figures', 'price_ask'].filter((s) => signs.includes(s as SignCode)).length;
  return n >= 2 || (signs.includes('price_ask') && signs.includes('shipping_words'));
};

export async function sortMail(i: SortInput): Promise<SortResult> {
  const f = i.facts;
  let bodyOpened = false;
  const done = (cls: SortClass, rule: SortRuleId, signs: SignCode[] = [], rfqId: string | null = null, billOrOffer = false): SortResult =>
    ({ class: cls, signs: [...new Set(signs)], strong: strongOf(signs), rfqId, rule, bodyOpened, billOrOffer });
  const from = f.from?.toLowerCase() ?? null;
  let resolved: PortResolver | undefined, resolvedYet = false;
  const resolver = async (): Promise<PortResolver | undefined> => {
    if (!resolvedYet) { resolvedYet = true; resolved = typeof i.resolver === 'function' ? await i.resolver() : i.resolver; }
    return resolved;
  };
  const routeIn = async (text: string): Promise<boolean> => ROUTE_CUE.test(text) && hasRoute(text, await resolver());

  if (from && f.mailboxAddress && from === f.mailboxAddress.toLowerCase()) return done('none', 'own_mail');
  if (isAutomatic({ from, subject: f.subject, listUnsubscribe: f.listUnsubscribe, precedenceBulk: f.precedenceBulk, autoSubmitted: f.autoSubmitted })) return done('none', 'automatic_header');

  const byKeys = await i.lookups.linkedByKeys();
  if (byKeys) return done('rfq_linked', 'link_keys', [], byKeys);
  const bySubject = await i.lookups.linkedByRef(f.subject);
  if (bySubject) return done('rfq_linked', 'ref_in_subject', [], bySubject);

  const signs: SignCode[] = [];
  const known = from ? await i.lookups.knownSender(from) : null;
  if (known) signs.push(known === 'customer' ? 'known_customer' : 'known_partner');
  const subj = f.subject;
  let rule: SortRuleId = known ? 'known_sender' : 'subject_words';
  if (hasShipping(subj)) signs.push('shipping_words');
  if (await routeIn(subj)) signs.push('route');
  if (hasCargo(subj)) signs.push('cargo_figures');
  if (hasAsk(subj)) signs.push('price_ask');
  if (f.attachmentNames.some((n) => SHIPPING_FILE.test(n))) { signs.push('shipping_words'); if (!known && !signs.includes('route') && !hasShipping(subj)) rule = 'file_names'; }
  const weak: SignCode[] = [];
  if (hasInvoice(subj) || f.attachmentNames.some((n) => hasInvoice(n))) weak.push('invoice_words');
  const billOrOffer = hasInvoice(subj);

  const strongNow = signs.filter((s) => STRONG_ALONE.includes(s));
  if (strongNow.length) return done(known ? 'known_party' : 'sign', rule, [...signs, ...weak], null, billOrOffer);
  if (weak.length && f.mailboxKind === 'common') return done('sign', 'weak_in_common_mailbox', weak, null, true);

  // The subject, the sender and the conversation did not settle it: open the body (the only place the rules do).
  bodyOpened = true;
  const body = i.body();
  if (autoInBody(body)) return done('none', 'body_automatic');
  const byBody = await i.lookups.linkedByRef(body);
  if (byBody) return done('rfq_linked', 'ref_in_body', [], byBody);
  const text = stripQuoted(body).slice(0, 6000);
  if (hasShipping(text)) signs.push('shipping_words');
  if (await routeIn(text)) signs.push('route');
  if (hasCargo(text)) signs.push('cargo_figures');
  if (hasAsk(text)) signs.push('price_ask');
  if (hasInvoice(text)) weak.push('invoice_words');
  if (f.attachmentNames.length && bodyIsOnlyAttachment(body)) weak.push('attachment_only');
  const strongBody = signs.filter((s) => STRONG_ALONE.includes(s));
  const bill = billOrOffer || hasInvoice(text);
  if (strongBody.length) return done('sign', 'body_words', [...signs, ...weak], null, bill);
  if (weak.length && f.mailboxKind === 'common') return done('sign', weak.includes('attachment_only') ? 'body_only_attachment' : 'body_invoice_words', weak, null, bill);
  return done('none', 'body_words');
}

/** True when this rule id is one that reads the body. */
export const opensBody = (rule: string): boolean => BODY_RULES.has(rule);
