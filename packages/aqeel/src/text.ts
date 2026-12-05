// Small pure helpers: the language of a question, the "appears in the question" comparison, and the two-language picker.
export type Lang = 'en' | 'ar';
export const t = (lang: Lang, en: string, ar: string): string => (lang === 'ar' ? ar : en);

export const westernDigits = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** The language of the question when it has letters; else the person's own language. */
export function languageOf(question: string, fallback: Lang): Lang {
  const arabic = (question.match(/[ء-ي]/g) ?? []).length;
  const latin = (question.replace(/RFQ[- ]?\d{4}[- ]?\d+/gi, '').match(/[A-Za-z]/g) ?? []).length;
  if (!arabic && !latin) return fallback;
  return arabic >= latin / 2 ? 'ar' : 'en';
}

/** Letters and digits only, upper-cased: "rfq 2026 0042" and "RFQ-2026-0042" are the same. */
export const squash = (s: string): string => westernDigits(s).toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');
export const appearsIn = (value: string, text: string): boolean => squash(value).length >= 2 && squash(text).includes(squash(value));

/**
 * The words of `text` that `value` stands for (appearsIn compares letters and digits only), cut from `text` itself: what the person typed, character for character,
 * from the first letter or digit to the last, with the sentence mark that follows it. Null when `value` does not appear in `text`.
 */
export function typedSpan(value: string, text: string): string | null {
  const want = squash(value);
  if (want.length < 2) return null;
  let flat = '';
  const at: number[] = [], end: number[] = [];
  for (let i = 0; i < text.length;) {
    const cp = String.fromCodePoint(text.codePointAt(i)!);
    for (const ch of squash(cp)) { flat += ch; at.push(i); end.push(i + cp.length); }
    i += cp.length;
  }
  const k = flat.indexOf(want);
  if (k < 0) return null;
  const from = at[k]!;
  let to = end[k + want.length - 1]!;
  while (to < text.length && /[.!?؟…]/.test(text[to]!)) to++;
  return text.slice(from, to);
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const REFERENCE_RE = /^RFQ-\d{4}-\d{4,}$/i;
export const EMAIL_IN_TEXT = /[^\s@<>()[\]{}"',;:]+@[^\s@<>()[\]{}"',;:]+\.[^\s@<>()[\]{}"',;:.]+/g;

/** Over this many characters a message holds pasted text: the planner never sees it, and it is never stored. */
export const BULK_LIMIT = 400;
export interface SplitQuestion { /** What the person typed themselves: what the planner sees, what grounds ids, what is stored. */ own: string; shown: string; pasted: string | null }
export function splitBulk(question: string): SplitQuestion {
  const q = question.trim();
  if (q.length <= BULK_LIMIT) return { own: q, shown: q, pasted: null };
  const nl = q.indexOf('\n');
  const head = nl > 0 && nl <= 150 ? q.slice(0, nl).trim() : '';
  const rest = head ? q.slice(nl + 1).trim() : q;
  return { own: head, shown: `${head ? `${head} ` : ''}[pasted text, ${rest.length} characters]`, pasted: rest };
}
export const clipText = (s: string, n: number): string => { const a = Array.from(s.split('\u0000').join('')); return a.length > n ? `${a.slice(0, n).join('')}…` : a.join(''); };
