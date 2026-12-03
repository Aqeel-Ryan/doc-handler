import { DATE_SOURCE, parseAmount, parseLooseDate, parseMonthFirst, plainDigits } from './text.ts';

/**
 * "Every value must appear in the mail." A model's value is kept only when the mail's own text holds it (normalised): a name, a place, a goods
 * line, an Incoterm, an address; a number as a figure written in the mail (or the same figure in tonnes); a date as a date written in the mail.
 * Pure. Nothing here logs or stores the text.
 */

/** Case, accents, punctuation and Arabic digits ignored; words kept. */
export const squash = (s: string): string => plainDigits(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The value's words appear, in order and whole, in the text. */
export function appearsIn(value: string | null | undefined, text: string): boolean {
  const v = squash(value ?? '');
  return v.length > 0 && ` ${squash(text)} `.includes(` ${v} `);
}

/** An address that is written in the mail, exactly (case ignored). */
export const emailAppears = (email: string | null | undefined, text: string): boolean => !!email && text.toLowerCase().includes(email.toLowerCase().trim());

/** Every figure the text writes. */
export function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of plainDigits(text).matchAll(/\d[\d,.']*\d|\d/g)) {
    const n = parseAmount(m[0]);
    if (n != null) out.add(n);
    for (const part of m[0].split(/[.,']/)) { const k = Number(part); if (part && Number.isFinite(k)) out.add(k); }
  }
  return out;
}

/** The figure is in the text, or is that figure in tonnes (5 tons -> 5000), or in metres (1.2 m -> 120 cm). */
export function numberAppears(n: number | null | undefined, text: string, scales: number[] = [1, 1000]): boolean {
  if (n == null || !Number.isFinite(n)) return false;
  const all = numbersIn(text);
  const eq = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 0.0005);
  return scales.some((k) => [...all].some((x) => eq(x * k, n)));
}

/** Every date the text writes, as YYYY-MM-DD (a numeric date both ways round, because the convention is applied later). */
export function datesIn(text: string, today: Date): Set<string> {
  const out = new Set<string>();
  const t = plainDigits(text);
  for (const m of t.matchAll(new RegExp(DATE_SOURCE, 'gi'))) {
    for (const d of [parseLooseDate(m[1]!, today), parseMonthFirst(m[1]!)]) if (d) out.add(d);
  }
  for (const m of t.matchAll(/\b(?:end|eom)(?: of)?\s+[A-Za-z]{3,9}\.?(?:,?\s+\d{4})?/gi)) { const d = parseLooseDate(m[0], today); if (d) out.add(d); }
  return out;
}
