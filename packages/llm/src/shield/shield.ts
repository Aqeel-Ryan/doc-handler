import { FREE_MAIL_DOMAINS, placeholderClass, type PlaceholderClass } from '@spot/kernel';
import { CLASS_PRIORITY, insertKey, kindOfAddress, kindOfDomain, newNode, type Dictionary, type Entry, type NameClass, type TrieNode } from './dictionary.ts';
import { foldKey, isArabicToken, plainDigitsSameLength, tokenize } from './fold.ts';
import { BUSINESS_CUE, CLOSING_LINE, COMMON, LINE_GREETINGS, LINE_LABELS, SALUTATION } from './words.ts';

/**
 * Shield one text (NAME-SHIELD.md sections 3 and 5): every email address, the known counterparties' bare domains, phone numbers, and the names of the company's records
 * (plus this text's own sender display names, labelled parties, and names after a salutation or in the signature) are replaced by placeholders that carry the kind code
 * decided from the records and nothing else (NAME-SHIELD.md 16): CUSTOMER_1, CUSTOMER_PERSON_1, CUSTOMER_EMAIL_1, PARTNER_1, PARTNER_EMAIL_1, OWN_COMPANY_1, COLLEAGUE_1,
 * COLLEAGUE_EMAIL_1, OUTSIDE_1 (a party), OUTSIDE_PERSON_1, OUTSIDE_EMAIL_1, OUTSIDE_PHONE_1, OUTSIDE_DOMAIN_1 ..., numbered per class in the order they first appear.
 * A sender's display name takes the kind of the sender's address; a name found only by a cue (a salutation, the signature) is OUTSIDE_PERSON. The same input always gives the same output
 * (the cassette key is the hash of the shielded text). The mapping placeholder -> the FIRST written form lives in the returned object only: the gateway keeps it for one call.
 * Never hidden: ports and places, cargo words, units, currencies, Incoterms, references, dates, figures, "MARSA Spot" (they decide the readers' answers).
 */
export type ShieldRule = 'names' | 'emails' | 'phones' | 'domains' | 'sender' | 'parties' | 'cues' | 'none';
export const ALL_RULES: readonly ShieldRule[] = ['names', 'emails', 'phones', 'domains', 'sender', 'parties', 'cues'];
export type ShieldClass = PlaceholderClass;

export interface Shielded {
  text: string;
  /** placeholder -> the written form it stands for (the first one seen). */
  mapping: Map<string, string>;
  /** Placeholders issued per class (counts only: safe to log). */
  counts: Partial<Record<ShieldClass, number>>;
}

interface Span { start: number; end: number; cls: ShieldClass; entity: string }

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const UNIT_AFTER = /^\s*(?:kg|kgs|kilos?|tons?|tonnes?|mt|cbm|m3|cm|mm|pcs|pallets?|cartons?|usd|aed|qar|sar|eur|days?)\b/i;
const PHONE_INTL = /(?<![\w+])(?:\+|00)[ \t]?\d(?:[ \t()./-]{0,2}\d){6,16}(?!\d)/g;
const PHONE_CUE = /(?:(?<![\p{L}])(?:tel|telephone|phone|ph|mob|mobile|cell|whatsapp|direct|fax|landline|hotline)(?![\p{L}])\.?|هاتف|الهاتف|جوال|الجوال|موبايل|واتساب|تلفون)[ \t]*(?:no\.?|number|#)?[ \t]*[:.-]?[ \t]*(\+?\d(?:[ \t()./-]{0,2}\d){5,16})(?!\d)/giud;
const DIGIT_RUN = /(?<![A-Za-z0-9])\+?\d(?:[ \t()./-]?\d){6,16}(?!\d)/g;
const HEADER_NAME = /^[ \t>]*(?:From|To|Cc|Sender|Reply-To)[ \t]*:[ \t]*"?([^"<>\n@]{2,80}?)"?[ \t]*<([^<>\n]+)>/gim;
const PARTY_LINE = /^[ \t>]*(?:[*•·▪●-][ \t]*)?(?:consignee(?:\s+name)?|shipper(?:\s*\/\s*exporter)?|exporter(?:\s*\/\s*shipper)?|notify(?:ing)?(?:\s+party)?(?:\s+name)?|المرسل\s+(?:إليه|اليه)|المستلم|الشاحن|المصدر|الطرف\s+المخطر|الجهة\s+المخطرة|المخطر)[ \t]*(?:[:：=]|[-–—](?=[ \t]))[ \t]*(.+)$/gimu;
const NOT_A_NAME = /^(?:to\s+order.*|to\s+the\s+order.*|same\s+as.*|as\s+(?:per\s+)?(?:above|b\/?l|bl|l\/?c|lc|instructed).*|tb[acd]|to\s+be\s+.*|n\s*\/\s*a|na|nil|none|not\s+.*|unknown|will\s+.*|عند\s+الطلب|لأمر.*|نفس\s+.*|كما\s+.*|لا\s+يوجد|غير\s+.*|سيتم\s+.*)$/iu;
const SALUTE_NAME = /(?<![\p{L}])(?:[Dd]ear|[Hh]i|[Hh]ello|[Aa]ttn|ATTN|[Aa]ttention)[ \t]*:?[ \t]+((?:(?:Mr|Mrs|Ms|Dr|Eng)\.?[ \t]+)?\p{Lu}[\p{L}'’-]+(?:[ \t]+\p{Lu}[\p{L}'’-]+)?)/gu;
const SIGN_NAME = /^[ \t]*(\p{Lu}[\p{L}'’.-]*(?:[ \t]+\p{Lu}[\p{L}'’.-]*){0,3})[ \t]*$/u;
const SIGN_NAME_AR = /^[ \t]*([ء-ي\p{M}ـ]+(?:[ \t]+[ء-ي\p{M}ـ]+){0,3})[ \t]*$/u;
const TITLES = new Set(['mr', 'mrs', 'ms', 'dr', 'eng']);
const COMMON_SET = new Set(COMMON);
const LABEL_PREFIX = new RegExp(String.raw`^[ \t>]*(?:[*•·▪●-][ \t]*)?(?:(?:${LINE_LABELS})[ \t]*[:：–-]|(?:${LINE_GREETINGS})[ \t]*[:,]?)[ \t]*$`, 'iu');

/** The separator between two tokens of one name: spaces, a little punctuation, at most one line break. */
const joins = (s: string): boolean => s.length <= 6 && /^[ \t.,&'’/-]*\n?[ \t]*$/.test(s) && !/[.,]\s*\n/.test(s);

function cutName(raw: string): string {
  const head = (raw.split(/[;([|\t]|\s[-–—]\s|\s{3,}/)[0] ?? '').split(/[,،]/)[0] ?? '';
  return head.trim().replace(/[\s,;:،.-]+$/, '').slice(0, 200).trim();
}

export function shieldText(text: string, dict: Dictionary, rules: readonly ShieldRule[] = ALL_RULES): Shielded {
  if (rules.includes('none') || !text) return { text, mapping: new Map(), counts: {} };
  const on = (r: ShieldRule): boolean => rules.includes(r);
  const d = plainDigitsSameLength(text);
  const spans: Span[] = [];
  const taken: Array<[number, number]> = [];
  const free = (s: number, e: number): boolean => !taken.some(([a, b]) => s < b && a < e);
  const take = (sp: Span): boolean => {
    if (sp.end <= sp.start || !free(sp.start, sp.end)) return false;
    spans.push(sp); taken.push([sp.start, sp.end]);
    return true;
  };

  // 1. addresses, whole, with their kind (the readers tell ours from a customer's, a partner's or an outsider's)
  const domainsHere = new Set<string>();
  if (on('emails')) for (const m of d.matchAll(EMAIL_RE)) {
    const addr = m[0].toLowerCase(), dom = addr.split('@')[1]!;
    if (!FREE_MAIL_DOMAINS.has(dom)) domainsHere.add(dom);
    take({ start: m.index!, end: m.index! + m[0].length, cls: placeholderClass(kindOfAddress(dict, addr), 'email'), entity: `@${addr}` });
  }
  // 2. bare domains of known counterparties and of the addresses in this text (never a free-mail domain)
  if (on('domains')) {
    const all = [...new Set([...dict.domains.keys(), ...domainsHere])].filter((x) => !FREE_MAIL_DOMAINS.has(x)).sort((a, b) => b.length - a.length || a.localeCompare(b));
    for (const dom of all) {
      const re = new RegExp(String.raw`(?<![A-Za-z0-9.@_-])(?:https?:\/\/)?(?:www\.)?${esc(dom)}(?![A-Za-z0-9_-]|\.[A-Za-z0-9])`, 'gi');
      for (const m of d.matchAll(re)) take({ start: m.index!, end: m.index! + m[0].length, cls: placeholderClass(kindOfDomain(dict, dom), 'domain'), entity: `#${dom}` });
    }
  }
  // 3. phone numbers: international form, after a phone word, or a known number (last 8 digits); never a figure with a unit
  if (on('phones')) {
    // never inside an identifier: a UUID (the planner's known-id list holds record ids), a hex id, or a token that goes on with a letter (round 3.3 finish: "…-0000000000a1" was taken for a phone)
    const ids = [...d.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?<![\w])[0-9a-f]*[a-f][0-9a-f]*\d[0-9a-f]*(?![\w])|(?<![\w])[0-9a-f]*\d[0-9a-f]*[a-f][0-9a-f]*(?![\w])/gi)].map((m) => [m.index!, m.index! + m[0].length] as const);
    const phone = (start: number, raw: string, min: number) => {
      const end = start + raw.length;
      if (ids.some(([a, b]) => start < b && end > a) || /[A-Za-z]/.test(d.charAt(end))) return;
      const digits = raw.replace(/\D/g, '').replace(/^00/, '');
      if (digits.length < min || digits.length > 15 || UNIT_AFTER.test(d.slice(start + raw.length, start + raw.length + 12))) return;
      take({ start, end: start + raw.length, cls: placeholderClass(dict.phones.get(digits.slice(-8)) ?? 'OUTSIDE', 'phone'), entity: `tel:${digits.slice(-9)}` });
    };
    for (const m of d.matchAll(PHONE_INTL)) phone(m.index!, m[0], 8);
    for (const m of d.matchAll(PHONE_CUE)) { const [s] = m.indices![1]!; phone(s, m[1]!, 7); }
    if (dict.phones.size) for (const m of d.matchAll(DIGIT_RUN)) { const digits = m[0].replace(/\D/g, ''); if (digits.length >= 8 && dict.phones.has(digits.slice(-8))) phone(m.index!, m[0], 8); }
  }
  // 4. names: the company's records, and this text's own sender names, labelled parties and names after a cue
  const toks = tokenize(text);
  const extras = newNode();
  const addExtra = (name: string, cls: NameClass, kind: string, splitTokens: boolean) => {
    const k = foldKey(name);
    if (!k.length || k.every((t) => COMMON_SET.has(t) || TITLES.has(t) || dict.protected.has(t))) return;
    const entity = `${cls}:~${kind}:${k.join(' ')}`;
    insertKey(extras, k, { cls, entity, first: false }, dict.protected);
    if (splitTokens && k.length > 1) for (const t of k) if (t.length >= 3 && !COMMON_SET.has(t) && !TITLES.has(t) && !dict.protected.has(t) && /\p{L}/u.test(t)) insertKey(extras, [t], { cls, entity, first: false }, dict.protected);
  };
  if (on('sender')) for (const m of text.matchAll(HEADER_NAME)) {
    const addr = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(plainDigitsSameLength(m[2]!))?.[0];
    addExtra(m[1]!.trim(), placeholderClass(addr ? kindOfAddress(dict, addr) : 'OUTSIDE', 'person') as NameClass, 's', true);
  }
  if (on('parties')) for (const m of text.matchAll(PARTY_LINE)) { const n = cutName(m[1] ?? ''); if (n.length >= 2 && /\p{L}/u.test(n) && !NOT_A_NAME.test(n)) addExtra(n, 'OUTSIDE', 'p', false); }
  const lines = text.split('\n');
  const lineStart: number[] = [];
  { let p = 0; for (const l of lines) { lineStart.push(p); p += l.length + 1; } }
  const signLines = new Set<number>();
  lines.forEach((l, i) => { if (CLOSING_LINE.test(l)) for (let k = i + 1; k <= i + 6 && k < lines.length; k++) signLines.add(k); });
  if (on('cues')) {
    for (const m of text.matchAll(SALUTE_NAME)) addExtra(m[1]!.replace(/^(?:Mr|Mrs|Ms|Dr|Eng)\.?[ \t]+/, ''), 'OUTSIDE_PERSON', 'c', true);
    lines.forEach((l, i) => {
      if (!CLOSING_LINE.test(l)) return;
      for (let k = i + 1; k <= i + 2 && k < lines.length; k++) {
        if (!lines[k]!.trim()) continue;
        const m = SIGN_NAME.exec(lines[k]!) ?? SIGN_NAME_AR.exec(lines[k]!);
        if (m) addExtra(m[1]!, 'OUTSIDE_PERSON', 'c', true);
        break;
      }
    });
  }
  const lineOf = (pos: number): number => { let lo = 0, hi = lineStart.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStart[mid]! <= pos) lo = mid; else hi = mid - 1; } return lo; };
  const cue = (i: number, j: number, start: number): boolean => {
    const next = toks[j + 1], prev = toks[i - 1];
    if (next && joins(text.slice(toks[j]!.end, next.start)) && BUSINESS_CUE.has(next.f)) return true;
    if (prev && /^[ \t.:,]{0,3}$/.test(text.slice(prev.end, toks[i]!.start)) && SALUTATION.has(prev.f)) return true;
    const ln = lineOf(start);
    if (LABEL_PREFIX.test(text.slice(lineStart[ln]!, start))) return true;
    return signLines.has(ln);
  };
  const choose = (entries: Entry[]): { cls: NameClass; entity: string; needsContext: boolean; first: boolean } => {
    const best = Math.min(...entries.map((e) => CLASS_PRIORITY[e.cls]));
    const top = entries.filter((e) => CLASS_PRIORITY[e.cls] === best);
    const ids = [...new Set(top.map((e) => e.entity))];
    return { cls: top[0]!.cls, entity: ids.length === 1 ? ids[0]! : `${top[0]!.cls}:~same:${ids.sort().join('|')}`, needsContext: top.every((e) => e.needsContext), first: top.every((e) => e.first) };
  };
  const scan = (matched: ReadonlySet<string>, commit: boolean): Set<string> => {
    const found = new Set<string>();
    const tries: TrieNode[] = on('names') ? [dict.trie, extras] : [extras];
    let i = 0;
    while (i < toks.length) {
      const t0 = toks[i]!;
      const firsts: Array<{ f: string; start: number }> = [{ f: t0.f, start: t0.start }];
      if (isArabicToken(t0.f) && t0.f.length > 3 && /^[وفبل]/.test(t0.f)) {
        // the clitic letter and any vowel mark on it stay outside the placeholder
        const skip = /^.\p{M}*/u.exec(text.slice(t0.start, t0.end))![0].length;
        firsts.push({ f: t0.f.slice(1), start: t0.start + skip });
      }
      const cands: Array<{ j: number; start: number; entries: Entry[] }> = [];
      for (const trie of tries) for (const first of firsts) {
        let node = trie.next.get(first.f);
        let j = i;
        while (node) {
          if (node.entries.length) cands.push({ j, start: first.start, entries: node.entries });
          const nx = toks[j + 1];
          if (!nx || !joins(text.slice(toks[j]!.end, nx.start))) break;
          node = node.next.get(nx.f);
          j++;
        }
      }
      cands.sort((a, b) => b.j - a.j || a.start - b.start);
      let done = false;
      for (const c of cands) {
        const pick = choose(c.entries);
        // "W.L.L." keeps its last dot inside the placeholder
        const end = toks[c.j]!.end + (toks[c.j]!.f.length === 1 && text[toks[c.j]!.end] === '.' && c.j > i ? 1 : 0);
        const ok = !pick.needsContext || (pick.first ? matched.has(pick.entity) || cue(i, c.j, c.start) : cue(i, c.j, c.start));
        if (!ok || !free(c.start, end)) continue;
        if (!pick.first) found.add(pick.entity);
        if (commit) take({ start: c.start, end, cls: pick.cls, entity: pick.entity });
        i = c.j + 1;
        done = true;
        break;
      }
      if (!done) i++;
    }
    return found;
  };
  scan(scan(new Set(), false), true);

  // 5. placeholders, per class, in order of first appearance
  spans.sort((a, b) => a.start - b.start);
  const counters: Partial<Record<ShieldClass, number>> = {};
  const byEntity = new Map<string, string>();
  const mapping = new Map<string, string>();
  let out = '', at = 0;
  for (const s of spans) {
    let ph = byEntity.get(`${s.cls}\u0000${s.entity}`);
    if (!ph) {
      const n = (counters[s.cls] ?? 0) + 1;
      counters[s.cls] = n;
      ph = `${s.cls}_${n}`;
      byEntity.set(`${s.cls}\u0000${s.entity}`, ph);
      mapping.set(ph, text.slice(s.start, s.end));
    }
    out += text.slice(at, s.start) + ph;
    at = s.end;
  }
  out += text.slice(at);
  return { text: out, mapping, counts: counters };
}
