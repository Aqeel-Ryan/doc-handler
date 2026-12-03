import { emailDomain, isFreeMailDomain } from './identifiers.ts';

/**
 * Which customer a read request or enquiry is for. Pure: the service passes the candidate customers it loaded.
 *   one   a clear match by normalised name and/or contact email
 *   new   a new company WITH an email address: create it
 *   hold  no email, no name, or several possible matches: the RFQ is held until the coordinator picks the customer and contact
 * Two different companies are never merged: names are compared whole, after case, punctuation and legal suffixes (LLC, W.L.L., Co, Ltd, Trading ...) are ignored.
 * (The old Sales module had no matcher to port: it matched on the exact sender address and domain only.)
 */
export interface CustomerCandidate { id: string; name: string; contacts: Array<{ id: string; name: string | null; email: string | null }> }
export interface CustomerRead { name: string | null; contactName?: string | null; contactEmail?: string | null }

export type CustomerMatch =
  | { status: 'one'; customerId: string; contactId?: string }
  | { status: 'new'; create: { name: string; email: string; contactName?: string } }
  | { status: 'hold'; reason: 'no_email' | 'no_name' | 'several'; candidates: string[] };

const SUFFIX = new Set(['llc', 'wll', 'co', 'company', 'ltd', 'limited', 'inc', 'incorporated', 'corp', 'corporation', 'fze', 'fzco', 'fzc', 'fzllc', 'est', 'establishment', 'trading', 'trdg', 'the', 'pjsc', 'psc', 'spc', 'ag', 'gmbh', 'bv', 'sa', 'pte', 'pvt', 'plc', 'llp']);
/** A company name as one key: no case, accents or punctuation, "&" as "and", legal suffixes dropped. A name that is only suffixes keeps them. */
export function normaliseCompany(name: string): string {
  const folded = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/\b([a-z])\.(?=[a-z]\.|\s|$)/g, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const words = folded.split(/\s+/).filter(Boolean);
  // "w l l" written W.L.L. becomes single letters: join them back
  const joined: string[] = []; let run = '';
  for (const w of words) { if (w.length === 1 && /[a-z]/.test(w)) run += w; else { if (run) { joined.push(run); run = ''; } joined.push(w); } }
  if (run) joined.push(run);
  const kept = joined.filter((w) => !SUFFIX.has(w));
  return (kept.length ? kept : joined).join(' ');
}
const normPerson = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function matchCustomer(read: CustomerRead, candidates: CustomerCandidate[]): CustomerMatch {
  const email = read.contactEmail?.toLowerCase().trim() || null;
  const key = read.name ? normaliseCompany(read.name) : '';
  const byEmail = email ? candidates.filter((c) => c.contacts.some((x) => x.email?.toLowerCase() === email)) : [];
  const byName = key ? candidates.filter((c) => normaliseCompany(c.name) === key) : [];
  const pickContact = (c: CustomerCandidate): string | undefined => {
    if (email) { const hit = c.contacts.filter((x) => x.email?.toLowerCase() === email); if (hit.length === 1) return hit[0]!.id; }
    const n = read.contactName ? normPerson(read.contactName) : '';
    if (n) { const hit = c.contacts.filter((x) => x.name && normPerson(x.name) === n); if (hit.length === 1) return hit[0]!.id; }
    return undefined;
  };
  const found = new Map<string, CustomerCandidate>();
  for (const c of [...byEmail, ...byName]) found.set(c.id, c);
  if (found.size === 1) {
    const c = [...found.values()][0]!;
    // an address that belongs to a different customer than the name says is a conflict, not a match
    if (byEmail.length && byName.length && !byEmail.some((x) => x.id === c.id && byName.some((y) => y.id === c.id))) return { status: 'hold', reason: 'several', candidates: [c.id] };
    const contactId = pickContact(c);
    return { status: 'one', customerId: c.id, ...(contactId ? { contactId } : {}) };
  }
  if (found.size > 1) return { status: 'hold', reason: 'several', candidates: [...found.keys()] };
  if (!email) return { status: 'hold', reason: 'no_email', candidates: [] };
  if (!read.name?.trim()) return { status: 'hold', reason: 'no_name', candidates: [] };
  return { status: 'new', create: { name: read.name.trim(), email, ...(read.contactName ? { contactName: read.contactName.trim() } : {}) } };
}

/** Customers whose contacts write from the same company domain as this address (never a public webmail domain): offered to the coordinator, never matched on their own. */
export function sameDomainCustomers(email: string, candidates: CustomerCandidate[]): string[] {
  const d = emailDomain(email);
  if (!d || isFreeMailDomain(d)) return [];
  return candidates.filter((c) => c.contacts.some((x) => emailDomain(x.email) === d)).map((c) => c.id);
}
