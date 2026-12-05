import { EMAIL_IN_TEXT, EMAIL_RE } from './text.ts';

/**
 * An address inside an INSTRUCTION ("send our price list to x@y", "cc ahmed@...", "reply to ...", "أرسل العرض إلى ...") is never the customer's: it is listed as
 * "address mentioned in the text, not used". Decided by rules after reading, never by the model: the clause the address stands in (from the last line break or
 * sentence/list mark before it) holds an instruction verb before the address. Pure; nothing here stores the text.
 */
export interface MentionedAddress { address: string; cue: string }

const EN_VERB = /\b(?:send|sending|sent|resend|forward|forwarding|forwarded|fwd|fw|cc|bcc|cc'?d|reply(?:\s+back)?\s+to|reply-to|respond\s+to|copy|copied|copying|share(?:\s+it)?\s+with|pass(?:\s+it)?\s+(?:on\s+)?to|mail\s+it\s+to|email\s+it\s+to)\b/i;
// Arabic letters attach prefixes ("وأرسل", "فأرسل", "بنسخة"): a verb counts after a non-letter or one of و ف ب ل.
const AR_VERB = new RegExp(String.raw`(?:^|[^\p{L}]|[^\p{L}][وفبل])(?:أرسل|ارسل|إرسال|ارسال|أرسلوا|ارسلوا|أرسلي|يرجى\s+إرسال|حوّل|حوِّل|حولوا|حوّلوا|تحويل|قم\s+بتحويل|وجّه|اعد\s+توجيه|أعد\s+توجيه|إعادة\s+توجيه|نسخة|انسخ|أنسخ|نسخ|ضع\s+في\s+النسخة|رد\s+على|ردّ\s+على|الرد\s+على|الردّ\s+على|ردوا\s+على|شارك)`, 'u');
const BOUNDARY = /[\n\r.;!?,،؛]/;

/** The words of the clause before position `at`: back to the last boundary mark. A dot inside an earlier address does not end the clause. */
function clauseBefore(text: string, at: number): string {
  let i = at - 1;
  while (i >= 0) {
    const ch = text[i]!;
    if (BOUNDARY.test(ch)) {
      // "a.b@c.com x" : a dot between two non-space letters is part of a word or an address, not the end of a sentence
      if (ch === '.' && i > 0 && i + 1 < text.length && /\S/.test(text[i - 1]!) && /\S/.test(text[i + 1]!)) { i--; continue; }
      break;
    }
    i--;
  }
  return text.slice(i + 1, at);
}

/** The instruction cue before an address, or null when the address stands on its own ("contact: ahmed@abc.example"). */
export function instructionCue(text: string, index: number): string | null {
  const clause = clauseBefore(text, index);
  const m = EN_VERB.exec(clause) ?? AR_VERB.exec(clause);
  return m ? m[0].replace(/^[^\p{L}]+/u, '').trim() : null;
}

/** Every address in the text that sits inside an instruction, once each, lower case. */
export function instructionAddresses(text: string): MentionedAddress[] {
  const out = new Map<string, string>();
  for (const m of text.matchAll(EMAIL_IN_TEXT)) {
    const a = m[0].toLowerCase().replace(/[.,;]+$/, '');
    if (!EMAIL_RE.test(a) || out.has(a)) continue;
    const cue = instructionCue(text, m.index!);
    if (cue) out.set(a, cue);
  }
  return [...out].map(([address, cue]) => ({ address, cue }));
}

/** True when EVERY place the address is written in the text is inside an instruction (an address also written on its own is not rejected). */
export function isInstructionAddress(address: string, text: string): boolean {
  const a = address.toLowerCase().trim();
  let seen = false;
  for (const m of text.matchAll(EMAIL_IN_TEXT)) {
    if (m[0].toLowerCase().replace(/[.,;]+$/, '') !== a) continue;
    seen = true;
    if (!instructionCue(text, m.index!)) return false;
  }
  return seen;
}

/** The addresses to list as "mentioned in the text, not used" (inside addresses are colleagues and are left out), at most 10. */
export function mentionedNotUsed(text: string, isInside: (a: string) => boolean = () => false): string[] {
  return instructionAddresses(text).map((x) => x.address).filter((a) => !isInside(a)).slice(0, 10);
}
