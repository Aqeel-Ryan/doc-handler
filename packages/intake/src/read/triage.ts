import type { PortResolver } from '@spot/kernel';
import { findRoutes, routeText } from './route.ts';
import { hasArabic } from './text.ts';
import type { MailText } from './types.ts';

/**
 * Mail the automation could not safely act on goes in front of a person; automatic or bulk mail never does. "Never drop a possible enquiry":
 * a false alarm costs a glance, a lost enquiry costs the customer. Ported from the old triage.ts (the heuristics only; the storage is in the service).
 */

/** The kinds of "Mail that needs a person" card: triage_item.kind in 0003_intake.sql. */
export const TRIAGE_KINDS = ['unreadable', 'inside_other', 'inside_unverified', 'unverified_sender', 'ambiguous_link', 'processing_failed', 'other'] as const;
export type TriageKind = (typeof TRIAGE_KINDS)[number];

const REASONS: Record<TriageKind, string> = {
  unreadable: 'It could not be read as an enquiry, but it may be one.',
  inside_other: 'A colleague sent this and it is not a forward or a request we could read.',
  inside_unverified: 'It says it is from a colleague, but the sender could not be verified, so it was not read.',
  unverified_sender: 'The sender could not be verified (authentication failed or the Reply-To is another address), so it was not acted on.',
  ambiguous_link: 'It could belong to more than one RFQ.',
  processing_failed: 'Reading it failed, so a person has to look.',
  other: 'It needs a person.',
};
/** The card for a person: its kind and the reason shown (at most 400 characters, as the table requires). `detail` is added after the standard reason. Never mail text. */
export function needsPerson(kind: TriageKind, detail?: string): { kind: TriageKind; reason: string } {
  const reason = detail ? `${REASONS[kind]} ${detail}` : REASONS[kind];
  return { kind, reason: reason.slice(0, 400) };
}

export const ARABIC_SHIPPING = /عرض سعر|سعر الشحن|أسعار|شحن|شحنة|حاوية|حاويات|ميناء|بوليصة|تخليص|حجز|كونتينر|جمارك/;
export const NO_REPLY = /(^|[^a-z])(no-?reply|donotreply|mailer-daemon|postmaster|notifications?)@/i;
export const NOISE = /\b(unsubscribe|newsletter|out of office|automatic reply|auto-?reply|delivery status notification|undeliverable)\b|إلغاء الاشتراك|رد تلقائي|خارج المكتب/i;

/** Automatic or bulk mail that is never a request to us: a no-reply sender, a newsletter, an auto-reply, a bounce. Null when it might be a person writing. */
export function noiseReason(mail: Pick<MailText, 'from' | 'subject' | 'body'>): string | null {
  const text = `${mail.subject}\n${mail.body.slice(0, 4000)}`;
  if (mail.from && NO_REPLY.test(mail.from)) return 'automatic mail (a no-reply sender)';
  if (NOISE.test(text)) return 'automatic or bulk mail (unsubscribe link, newsletter, auto-reply or bounce)';
  return null;
}

const nonLatinShare = (text: string): number => {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  return letters.length ? letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length / letters.length : 0;
};

/**
 * Why a mail the rules could not read as an enquiry might still be one (so a person looks), or null when it is plainly not. Inclusive about shipping
 * vocabulary and non-Latin script, strict about noise. With a resolver it also uses "from X to Y" with a place we know.
 */
export function mightBeEnquiry(mail: Pick<MailText, 'from' | 'subject' | 'body'>, resolver?: PortResolver): string | null {
  const text = `${mail.subject}\n${mail.body.slice(0, 4000)}`;
  if (noiseReason(mail)) return null;
  if (ARABIC_SHIPPING.test(text)) return 'It uses Arabic shipping words but could not be read as an enquiry.';
  if (nonLatinShare(text) > 0.4 && text.replace(/\s/g, '').length > 30) return 'It is written mostly in a script the rules cannot read.';
  const place = resolver ? findRoutes(hasArabic(text) ? routeText(text) : text, resolver).length > 0 : /\bfrom\s+\S+.{0,40}?\bto\s+\S+/i.test(text);
  const cargo = /\b\d{1,3}\s*[x×*]?\s*(?:20|40|45)\s*['’]?\s*(?:gp|dc|hc|hq|ft|rf|ot)\b|\b\d[\d,.]*\s*(?:kgs?|tons?|tonnes?|cbm|m3|teu|feu)\b|\b(?:fob|cif|exw|cfr|ddp|fcl|lcl)\b/i.test(text);
  if (place && cargo) return 'It names a route and cargo, but could not be read as an enquiry.';
  const asks = /\b(?:quot(?:e|es|ation|ing)|rfq|rate request|rates?\b[^.\n]{0,20}\b(?:for|from|to)|pls quote|please quote|can you ship|how much (?:to|for|would)|price for|cost (?:to|of) ship)/i.test(text);
  const cargoLoose = cargo || /\b(?:20|40|45)\s*['’]?\s*(?:ft|gp|dc|hc|hq|rf|ot|foot|footer)\b|\b(?:reefer|pallets?|cartons?|containers?|air ?freight|sea ?freight|cargo|shipment)\b/i.test(text);
  if (asks && (place || cargoLoose)) return place ? 'It asks for a price and names a route, but could not be read as an enquiry.' : 'It asks for a price, but the route could not be read.';
  return null;
}
