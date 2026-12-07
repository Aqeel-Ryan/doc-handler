import { foldAr } from '@spot/kernel';

/**
 * The folds of the name shield. They reuse the repo's own: foldAr (the same set as intake's foldArabic: NFKC, marks, tatweel and bidi controls dropped, one alef, ya for alef maksura,
 * ha for ta marbuta) and the squash of the grounding check (accents dropped, case folded), so the shield and the readers agree on what a name is. Arabic-Indic digits become plain.
 * Folding is done token by token, and every token keeps its offsets in the ORIGINAL text, so a replacement cuts the original characters, never folded ones.
 */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
/** Arabic-Indic and Persian digits as plain ones, one character for one (offsets are kept). */
export const plainDigitsSameLength = (s: string): string =>
  s.replace(/[٠-٩]/g, (c) => String(AR_DIGITS.indexOf(c))).replace(/[۰-۹]/g, (c) => String(FA_DIGITS.indexOf(c)));

export const foldToken = (raw: string): string => plainDigitsSameLength(foldAr(raw)).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface Tok { start: number; end: number; f: string }
/** Letter and digit runs (marks and tatweel stay inside a word). */
const TOKEN_RE = /[\p{L}\p{N}\p{M}]+/gu;
export function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const f = foldToken(m[0]);
    if (f) out.push({ start: m.index!, end: m.index! + m[0].length, f });
  }
  return out;
}
/** A name as the sequence of its folded tokens. */
export const foldKey = (s: string): string[] => tokenize(s).map((t) => t.f);

export const isArabicToken = (f: string): boolean => /[ء-ي]/.test(f);
export const hasLetter = (f: string): boolean => /\p{L}/u.test(f);
