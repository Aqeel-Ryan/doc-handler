import { emailDomain, FREE_MAIL_DOMAINS, placeholderClass, type PlaceholderClass, type PlaceholderKind, type RecordKind } from '@spot/kernel';
import { foldKey, hasLetter, isArabicToken } from './fold.ts';
import { COMMON, CURRENCIES, EQUIPMENT, INCOTERMS, LEGAL_SUFFIX, MONTHS, PRODUCT, UNITS } from './words.ts';

/**
 * One company's name dictionary for the shield (NAME-SHIELD.md 3.2, 3.3): the names already in its records, as token sequences in a trie (longest first at scan time).
 * Built in memory from records (the product: dbDictionarySource, one per company, cached; the tests and evals: the fixture records). Nothing here is stored or logged.
 *
 * Classes (NAME-SHIELD.md 16, "3.3 finish"): every name carries the kind code decides from the records: a customer, a partner, our own company or staff (COLLEAGUE), or
 * OUTSIDE (a consignee, shipper or notify party; anyone not in the records). By priority when two records share a written form: CUSTOMER, PARTNER, OWN_COMPANY, OUTSIDE (a
 * party), then the people: CUSTOMER_PERSON, PARTNER_PERSON, COLLEAGUE, OUTSIDE_PERSON. Two records of the SAME class sharing a form share one placeholder (the surface is
 * restored as written; the customer matcher still says "several"); two different records never share one otherwise.
 * Forms indexed: a company's full name; the name without its trailing legal suffixes (LLC, W.L.L., Trading ...); Arabic names with and without the article. A person's full name,
 * first + last, and the first name alone (only with a cue, or when the full name is already in the same text). A form that is a port or place, a common or cargo word, or one
 * token shorter than 4 letters "needs context" (hidden only with a cue).
 * Addresses, domains and phones carry a kind too: a known address its record's kind; otherwise its domain's (our own domains: COLLEAGUE; the domain of a known customer's,
 * partner's or colleague's address: that kind); otherwise OUTSIDE. A known phone its record's kind, otherwise OUTSIDE.
 */
export type NameClass = Extract<PlaceholderClass, 'CUSTOMER' | 'PARTNER' | 'OWN_COMPANY' | 'OUTSIDE' | 'CUSTOMER_PERSON' | 'PARTNER_PERSON' | 'COLLEAGUE' | 'OUTSIDE_PERSON'>;
export const CLASS_PRIORITY: Readonly<Record<NameClass, number>> = {
  CUSTOMER: 0, PARTNER: 1, OWN_COMPANY: 2, OUTSIDE: 3, CUSTOMER_PERSON: 4, PARTNER_PERSON: 5, COLLEAGUE: 6, OUTSIDE_PERSON: 7,
};
/** When one address domain or phone belongs to records of two kinds: ours first, then customer, then partner. */
export const KIND_PRIORITY: Readonly<Record<PlaceholderKind, number>> = { COLLEAGUE: 0, CUSTOMER: 1, PARTNER: 2, OUTSIDE: 3 };

export interface DictionaryRecords {
  customers?: ReadonlyArray<{ id: string; name: string }>;
  partners?: ReadonlyArray<{ id: string; name: string }>;
  /** Customer contacts (CUSTOMER), partner contacts (PARTNER) and the company's own staff (COLLEAGUE, display name and sign-in handle). */
  persons?: ReadonlyArray<{ id: string; name: string; handle?: string | null; kind: RecordKind }>;
  /** Consignees, shippers and notify parties of earlier RFQs: OUTSIDE. */
  parties?: ReadonlyArray<{ id: string; name: string }>;
  ownCompany?: ReadonlyArray<{ id: string; name: string }>;
  /** Known addresses (contacts, partners, staff) with their record's kind: their domains are hidden as bare words too, with that kind. Every address in a text is hidden whether known or not. */
  emails?: ReadonlyArray<{ address: string; kind: RecordKind }>;
  /** The company's own mail domains: an address there is a COLLEAGUE_EMAIL. */
  ownDomains?: ReadonlyArray<string>;
  /** Known phone numbers (customer contacts) with their record's kind: matched by their last 8 digits wherever written. */
  phones?: ReadonlyArray<{ phone: string; kind: RecordKind }>;
  /** Ports, places and the company's own place aliases: never hidden by themselves. */
  protectedNames?: ReadonlyArray<string>;
  /**
   * The resolver's place list (round 4.0), folded as foldKey joins it: a company name found only by its legal-form words never takes one of these words ("Doha Zamzam LLC" hides
   * "Zamzam LLC"). Shared, not copied (the product loads it once per process: db-source.ts). The protected names are places too.
   */
  placeKeys?: ReadonlySet<string>;
}

export interface Entry { cls: NameClass; entity: string; needsContext: boolean; /** a first name alone (or a handle): needs a cue or the full name in the same text */ first: boolean }
export interface TrieNode { next: Map<string, TrieNode>; entries: Entry[] }
export interface Dictionary {
  readonly trie: TrieNode;
  readonly ownDomains: ReadonlySet<string>;
  /** Known non-free-mail domains (bare words to hide), with their kind (our own domains: COLLEAGUE). */
  readonly domains: ReadonlyMap<string, RecordKind>;
  /** Known addresses (lower case), with their record's kind. */
  readonly emails: ReadonlyMap<string, RecordKind>;
  /** Last 8 digits of the known phone numbers, with their record's kind. */
  readonly phones: ReadonlyMap<string, RecordKind>;
  /** Folded forms that are never hidden by themselves (protected names and the built-in word lists), joined by a space. */
  readonly protected: ReadonlySet<string>;
  /** Is this folded key (tokens joined by a space) a place: a protected name or one of the resolver's places. */
  readonly isPlace: (key: string) => boolean;
  readonly keys: number;
  /** Round 4.1: each record's own written name by its entity (`CUSTOMER:<id>`): what a name first read from an image is restored to (the OCR's spelling may differ). */
  readonly written?: ReadonlyMap<string, string>;
}

export class ShieldDictionaryError extends Error { constructor(readonly reason: 'too_many_keys' | 'bad_records') { super(`The name dictionary could not be built (${reason}).`); this.name = 'ShieldDictionaryError'; } }
/** Above this a company's dictionary is refused (fail closed) rather than built slowly (NAME-SHIELD.md 8.1). */
export const MAX_DICTIONARY_KEYS = 500_000;

const BUILT_IN = [...INCOTERMS, ...CURRENCIES, ...UNITS, ...EQUIPMENT, ...MONTHS, ...COMMON, ...LEGAL_SUFFIX, PRODUCT.join(' '), ...PRODUCT];
const SUFFIX = new Set(LEGAL_SUFFIX);

export const newNode = (): TrieNode => ({ next: new Map(), entries: [] });

/** Puts one key in a trie. A key that is protected, or one token shorter than 4 letters, needs context. False when it was there already. */
export function insertKey(trie: TrieNode, tokens: string[], e: Omit<Entry, 'needsContext'> & { needsContext?: boolean }, prot: ReadonlySet<string>): boolean {
  if (!tokens.length || !tokens.some(hasLetter)) return false;
  const joined = tokens.join(' ');
  const needsContext = !!e.needsContext || prot.has(joined) || (tokens.length === 1 && tokens[0]!.length < 4);
  let n = trie;
  for (const t of tokens) { let c = n.next.get(t); if (!c) { c = newNode(); n.next.set(t, c); } n = c; }
  if (n.entries.some((x) => x.cls === e.cls && x.entity === e.entity)) return false;
  n.entries.push({ cls: e.cls, entity: e.entity, first: e.first, needsContext });
  return true;
}

/** The company forms of one name: full, then without trailing legal suffixes (and single letters, as in W.L.L.), each Arabic form with and without "ال". */
function companyForms(name: string): string[][] {
  const full = foldKey(name);
  if (!full.length) return [];
  const forms: string[][] = [full];
  let cut = [...full];
  while (cut.length > 1 && (SUFFIX.has(cut[cut.length - 1]!) || /^\p{L}$/u.test(cut[cut.length - 1]!))) { cut = cut.slice(0, -1); forms.push([...cut]); }
  return withArticle(forms);
}
function withArticle(forms: string[][]): string[][] {
  const out = [...forms];
  for (const f of forms) {
    const first = f[0]!;
    if (!isArabicToken(first)) continue;
    if (first.startsWith('ال') && first.length > 4) out.push([first.slice(2), ...f.slice(1)]);
    else if (!first.startsWith('ال')) out.push([`ال${first}`, ...f.slice(1)]);
  }
  return out;
}

export function buildDictionary(r: DictionaryRecords, o: { maxKeys?: number } = {}): Dictionary {
  const max = o.maxKeys ?? MAX_DICTIONARY_KEYS;
  const prot = new Set<string>(BUILT_IN);
  for (const p of r.protectedNames ?? []) { const k = foldKey(p).join(' '); if (k) prot.add(k); }
  const trie = newNode();
  let keys = 0;
  const add = (tokens: string[], e: Omit<Entry, 'needsContext'> & { needsContext?: boolean }) => {
    if (insertKey(trie, tokens, e, prot) && ++keys > max) throw new ShieldDictionaryError('too_many_keys');
  };
  const written = new Map<string, string>();   // round 4.1
  const company = (cls: NameClass, list: ReadonlyArray<{ id: string; name: string }> | undefined) => {
    for (const x of list ?? []) { written.set(`${cls}:${x.id}`, x.name); for (const f of companyForms(x.name)) add(f, { cls, entity: `${cls}:${x.id}`, first: false }); }
  };
  company('CUSTOMER', r.customers);
  company('PARTNER', r.partners);
  company('OWN_COMPANY', r.ownCompany);
  company('OUTSIDE', r.parties);
  for (const p of r.persons ?? []) {
    const full = foldKey(p.name);
    const cls = placeholderClass(p.kind, 'person') as NameClass;
    const entity = `${cls}:${p.id}`;
    written.set(entity, p.name);
    if (full.length) {
      for (const f of withArticle([full])) add(f, { cls, entity, first: false });
      if (full.length >= 3) add([full[0]!, full[full.length - 1]!], { cls, entity, first: false });
      if (full.length >= 2 && full[0]!.length >= 3 && hasLetter(full[0]!)) add([full[0]!], { cls, entity, first: true, needsContext: true });
    }
    const h = p.handle ? foldKey(p.handle) : [];
    if (h.length === 1 && h[0]!.length >= 3) add(h, { cls, entity, first: true, needsContext: true });
  }
  const ownDomains = new Set((r.ownDomains ?? []).map((d) => d.toLowerCase().trim().replace(/^@/, '')).filter(Boolean));
  // one key, two kinds: the kind that comes first in KIND_PRIORITY wins (a deterministic choice, whatever the order of the records)
  const put = <K>(m: Map<K, RecordKind>, k: K, kind: RecordKind) => { const had = m.get(k); if (!had || KIND_PRIORITY[kind] < KIND_PRIORITY[had]) m.set(k, kind); };
  const domains = new Map<string, RecordKind>();
  for (const d of ownDomains) if (!FREE_MAIL_DOMAINS.has(d)) put(domains, d, 'COLLEAGUE');
  const emails = new Map<string, RecordKind>();
  for (const e of r.emails ?? []) {
    const a = e.address.toLowerCase().trim();
    if (!a) continue;
    put(emails, a, e.kind);
    const d = emailDomain(a);
    if (d && !FREE_MAIL_DOMAINS.has(d)) put(domains, d, e.kind);
  }
  const phones = new Map<string, RecordKind>();
  for (const p of r.phones ?? []) { const d = p.phone.replace(/\D/g, ''); if (d.length >= 8) put(phones, d.slice(-8), p.kind); }
  const placeSet = new Set<string>();
  for (const p of r.protectedNames ?? []) { const k = foldKey(p).join(' '); if (k) placeSet.add(k); }
  const shared = r.placeKeys;
  const isPlace = (key: string): boolean => placeSet.has(key) || !!shared?.has(key);
  return { trie, ownDomains, domains, emails, phones, protected: prot, isPlace, keys, written };
}

/** The kind of a domain: our own (or a subdomain of it) is COLLEAGUE; a known one (or a subdomain of it) its records' kind; anything else OUTSIDE. */
export function kindOfDomain(dict: Dictionary, domain: string): PlaceholderKind {
  const d = domain.toLowerCase();
  for (const o of dict.ownDomains) if (d === o || d.endsWith(`.${o}`)) return 'COLLEAGUE';
  const parts = d.split('.');
  for (let i = 0; i < parts.length - 1; i++) { const k = dict.domains.get(parts.slice(i).join('.')); if (k) return k; }
  return 'OUTSIDE';
}
/** The kind of an address: a known address its record's kind (a customer's gmail address is a CUSTOMER_EMAIL), otherwise its domain's. */
export function kindOfAddress(dict: Dictionary, address: string): PlaceholderKind {
  const a = address.toLowerCase().trim();
  const known = dict.emails.get(a);
  if (known) return known;
  const d = a.split('@')[1];
  return d ? kindOfDomain(dict, d) : 'OUTSIDE';
}

export const EMPTY_DICTIONARY: Dictionary = buildDictionary({});
