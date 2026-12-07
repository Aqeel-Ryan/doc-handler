/**
 * Name shielding (decision 28): the placeholders the model gateway (@spot/llm, createGateway) puts in place of names, addresses and numbers before text goes to the model,
 * and the check that none of them ever reaches a screen, a draft, a stored row or a sent mail. Pure: no text is logged or stored here.
 *
 * A placeholder carries the KIND the model needs and nothing of the identity (NAME-SHIELD.md 16, "3.3 finish"): `<KIND>[_<WHAT>]_<n>`.
 *  - kinds, decided by code from the company's records: COLLEAGUE (our own staff, our own mail domains), CUSTOMER (customers, their contacts and domains), PARTNER (freight
 *    partners, their contacts and domains), OUTSIDE (anything not in the records: an unknown sender, a consignee or shipper, an address of an unknown domain);
 *  - what: a company has no suffix (CUSTOMER_1, PARTNER_1, OUTSIDE_1; our own company is OWN_COMPANY_1), a person is CUSTOMER_PERSON_1, PARTNER_PERSON_1, OUTSIDE_PERSON_1
 *    (our staff: COLLEAGUE_1), then _EMAIL, _PHONE, _DOMAIN (COLLEAGUE_EMAIL_1, OUTSIDE_PHONE_2 ...).
 * The number counts per class in order of first appearance. Never a domain fragment, an initial, a country or any other piece of the identity.
 *
 * Two shapes:
 *  - EXACT, what the gateway issues (upper case, underscores, a small number). The doors check this shape: a person's own words ("call phone 2") are never refused.
 *  - LOOSE, what a model may make of one (Customer 1, customer-person-1, OUTSIDEEMAIL1): the gateway restores and scans with it, and refuses to ask the model about a mail
 *    that already holds it. The number is 1 to 3 digits, not followed by more digits or a Latin letter, so a phone number after a label ("Phone 4412 3456") or an id
 *    ("partner 0a00...") is not one.
 * The forms issued before (PERSON_1, PARTY_1, EMAIL_1, OWN_EMAIL_1, PHONE_1, DOMAIN_1) are never issued now but are still recognised by both shapes, so an old one in an
 * answer is an unissued placeholder (not trusted) and one at a door is refused.
 */
export const PLACEHOLDER_KINDS = ['COLLEAGUE', 'CUSTOMER', 'PARTNER', 'OUTSIDE'] as const;
export type PlaceholderKind = (typeof PLACEHOLDER_KINDS)[number];
/** A kind a record can give (OUTSIDE is what is NOT in the records). */
export type RecordKind = Exclude<PlaceholderKind, 'OUTSIDE'>;
export type PlaceholderWhat = 'company' | 'person' | 'email' | 'phone' | 'domain';

export const PLACEHOLDER_CLASSES = [
  'CUSTOMER', 'PARTNER', 'OUTSIDE', 'OWN_COMPANY',
  'COLLEAGUE', 'CUSTOMER_PERSON', 'PARTNER_PERSON', 'OUTSIDE_PERSON',
  'COLLEAGUE_EMAIL', 'CUSTOMER_EMAIL', 'PARTNER_EMAIL', 'OUTSIDE_EMAIL',
  'COLLEAGUE_PHONE', 'CUSTOMER_PHONE', 'PARTNER_PHONE', 'OUTSIDE_PHONE',
  'COLLEAGUE_DOMAIN', 'CUSTOMER_DOMAIN', 'PARTNER_DOMAIN', 'OUTSIDE_DOMAIN',
] as const;
export type PlaceholderClass = (typeof PLACEHOLDER_CLASSES)[number];
/** Issued before the kinds (round 3.3 finish): recognised, never issued. */
export const RETIRED_PLACEHOLDER_CLASSES = ['PERSON', 'PARTY', 'EMAIL', 'OWN_EMAIL', 'PHONE', 'DOMAIN'] as const;

/** The class of a placeholder for a kind and a kind of thing: (CUSTOMER, person) -> CUSTOMER_PERSON; (COLLEAGUE, person) -> COLLEAGUE; (COLLEAGUE, company) -> OWN_COMPANY. */
export function placeholderClass(kind: PlaceholderKind, what: PlaceholderWhat): PlaceholderClass {
  if (what === 'company') return kind === 'COLLEAGUE' ? 'OWN_COMPANY' : kind;
  if (what === 'person') return kind === 'COLLEAGUE' ? 'COLLEAGUE' : `${kind}_PERSON`;
  return `${kind}_${what.toUpperCase() as 'EMAIL' | 'PHONE' | 'DOMAIN'}`;
}

const RECOGNISED: readonly string[] = [...PLACEHOLDER_CLASSES, ...RETIRED_PLACEHOLDER_CLASSES].sort((a, b) => b.length - a.length || a.localeCompare(b));
const EXACT_SRC = String.raw`(?<![A-Za-z0-9_])(?:${RECOGNISED.join('|')})_\d{1,4}(?![A-Za-z0-9_])`;
const LOOSE_SRC = String.raw`(?<![A-Za-z0-9_])(${RECOGNISED.map((c) => c.split('_').join('[ _-]?')).join('|')})[ _-]?(\d{1,3})(?![ .-]?\d)(?![A-Za-z_])`;
const BY_SQUASHED = new Map(RECOGNISED.map((c) => [c.replace(/_/g, ''), c]));
/** A fresh regex each time (global regexes carry state). */
export const placeholderExact = (): RegExp => new RegExp(EXACT_SRC, 'g');
export const placeholderLoose = (): RegExp => new RegExp(LOOSE_SRC, 'gi');

/** The class and number a loose match stands for: "Customer person 1" -> CUSTOMER_PERSON_1. */
export function canonicalPlaceholder(cls: string, n: string): string {
  const c = cls.toUpperCase().replace(/[ _-]/g, '');
  return `${BY_SQUASHED.get(c) ?? c}_${Number(n)}`;
}

export const hasPlaceholderShape = (text: string): boolean => placeholderLoose().test(text);
export const exactPlaceholdersIn = (text: string): string[] => [...text.matchAll(placeholderExact())].map((m) => m[0]);

/** A placeholder reached a door. The message names the door only, never the text. */
export class PlaceholderEscaped extends Error {
  constructor(readonly door: string) { super(`A name placeholder reached ${door}: refused (name shielding, decision 28).`); this.name = 'PlaceholderEscaped'; }
}

/**
 * The egress check at every door where text leaves or is stored (the send door, the draft writers, Aqeel's stored answer and polish, audit and timeline data, the evidence
 * sentences, the PDF and CSV renderers). Throws PlaceholderEscaped when a text holds a placeholder the gateway issues. `allowedIn`: text the token may legitimately come from
 * (the original mail or the person's own words: only a token written there is let through).
 */
export function assertNoPlaceholder(door: string, texts: ReadonlyArray<string | null | undefined> | string | null | undefined, allowedIn: ReadonlyArray<string | null | undefined> = []): void {
  const list = typeof texts === 'string' || texts == null ? [texts] : texts;
  for (const t of list) {
    if (!t) continue;
    for (const p of exactPlaceholdersIn(t)) if (!allowedIn.some((a) => !!a && a.includes(p))) throw new PlaceholderEscaped(door);
  }
}

/** The same check over structured data (audit and timeline data, an evidence map): every string inside is checked. */
export function assertNoPlaceholderIn(door: string, data: unknown, allowedIn: ReadonlyArray<string | null | undefined> = []): void {
  if (data == null) return;
  assertNoPlaceholder(door, typeof data === 'string' ? data : JSON.stringify(data), allowedIn);
}
