import { stripQuoted } from '@spot/mail';
import { appearsIn } from './ground.ts';

/**
 * The parties a mail NAMES on the shipment: the consignee, the shipper (exporter) and the notify party, read by RULES alone (English and Arabic; the model is not involved).
 *  - Only a labelled line is read: "Consignee: X", "Consignee name - X", "Notify party: X", "Notify: X", "Shipper: X", "Shipper/Exporter: X", "المرسل إليه: X", "الشاحن: X", "الطرف المُخطَر: X".
 *  - Only the NEW text of the mail: the quoted history (stripQuoted, and any line inside a "> " block) is never read.
 *  - Only the NAME is kept, cut at the end of the line, a comma (unless a legal suffix follows: "ABC Trading, LLC"), a bracket, a semicolon or a spaced dash. Never the address, never the rest of the line.
 *  - "To order", "same as consignee", "TBA", "N/A" and the like are not names: they are skipped and said so in `notes`. ("To order" is a Bill of Lading term, not a party.)
 *  - Every name must appear in the mail text (the grounding rule). The first labelled line of a role wins.
 * Pure. Nothing here stores or logs the text.
 */
export type PartyRole = 'consignee' | 'shipper' | 'notify';
export const PARTY_ROLES: readonly PartyRole[] = ['consignee', 'shipper', 'notify'];
export interface PartyRead { role: PartyRole; name: string }
export interface PartiesRead { parties: PartyRead[]; notes: string[] }

/** The vowel marks and the tatweel, so "المُخطَر" and "المخطر" are one word. */
const bare = (s: string): string => s.replace(/[ً-ْٰـ]/g, '');

const LABELS: Array<{ role: PartyRole; label: string }> = [
  { role: 'consignee', label: String.raw`consignee(?:\s+name)?|المرسل\s+(?:إليه|اليه)|المستلم` },
  { role: 'shipper', label: String.raw`shipper(?:\s*\/\s*exporter)?|exporter(?:\s*\/\s*shipper)?|الشاحن|المصدر` },
  { role: 'notify', label: String.raw`notify(?:ing)?(?:\s+party)?(?:\s+name)?|الطرف\s+المخطر|الجهة\s+المخطرة|المخطر` },
];

const LEGAL_AFTER_COMMA = /^\s*(?:LLC|L\.L\.C\.?|WLL|W\.L\.L\.?|Co\.?|Ltd\.?|Limited|Inc\.?|FZE|FZCO|FZC|Est\.?|Corp\.?|GmbH|S\.?A\.?|Pte\.?|PJSC|ش\.?\s?م\.?\s?م|ذ\.?\s?م\.?\s?م)(?![\p{L}\p{N}])/iu;
/** Values that say nothing about WHO: skipped. */
const NOT_A_NAME = /^(?:to\s+order(?:\s+of\b.*)?|to\s+the\s+order\s+of\b.*|same\s+as\s+(?:the\s+)?(?:consignee|shipper|notify|above|buyer|customer)\b.*|as\s+(?:per\s+)?(?:above|b\/?l|bl|l\/?c|lc|instructed)\b.*|tb[acd]|to\s+be\s+(?:advised|confirmed|notified|declared)|n\s*\/\s*a|na|nil|none|not\s+(?:known|stated|available|applicable)|unknown|will\s+(?:advise|follow|be\s+advised)|[^\p{L}\p{N}]*|عند\s+الطلب|لأمر.*|نفس\s+.*|كما\s+.*|لا\s+يوجد|غير\s+(?:محدد|معروف|متوفر)|سيتم\s+.*)$/iu;

/** Cuts a name from the text after the label. */
function cutName(raw: string): string {
  let head = raw.split(/[;([|\t]|\s[-–—]\s|\s{3,}/)[0] ?? '';
  const parts = head.split(/[,،]/);
  head = parts[0] ?? '';
  for (let i = 1; i < parts.length && LEGAL_AFTER_COMMA.test(parts[i]!); i++) head += `, ${parts[i]!.trim()}`;
  let t = head.trim().replace(/[\s,;:،-]+$/, '');
  if (/\.$/.test(t) && !/\b(?:Co|Ltd|Inc|Corp|Est|L\.L\.C|W\.L\.L|S\.A)\.$/i.test(t)) t = t.replace(/\.+$/, '');
  return t.slice(0, 200).trim();
}

export function readParties(rawText: string): PartiesRead {
  const text = bare(stripQuoted(rawText));
  const found = new Map<PartyRole, string>();
  const notes: string[] = [];
  for (const { role, label } of LABELS) {
    const re = new RegExp(String.raw`^[ \t]*(?:[*•·▪●-]\s*)?(?:${label})[ \t]*(?:[:：=]|[-–—](?=[ \t]))[ \t]*(.+)$`, 'gimu');
    for (const m of text.matchAll(re)) {
      if (found.has(role)) break;
      const name = cutName(m[1] ?? '');
      if (!name || NOT_A_NAME.test(name)) { notes.push(`${role}: "${(m[1] ?? '').trim().slice(0, 40)}" is not a name, so no ${role} was taken.`); continue; }
      if (name.length < 2 || !/\p{L}/u.test(name)) continue;
      if (!appearsIn(name, text)) continue;   // the grounding rule
      found.set(role, name);
    }
  }
  return { parties: PARTY_ROLES.filter((r) => found.has(r)).map((role) => ({ role, name: found.get(role)! })), notes };
}
