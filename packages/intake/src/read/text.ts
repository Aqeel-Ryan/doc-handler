/** Small, dependency-free text helpers. Pure. Ported from the old Sales module (text.ts), with Arabic digits. */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: number, m: number, d: number): string | null => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};

/**
 * A date as people write it in an email to YYYY-MM-DD, or null. Numeric day/month/year is read DAY FIRST here (ambiguity.ts then applies the company
 * country's convention and states it); a two-digit year is 20xx; a missing year means the next time that day comes round after `today`.
 */
export function parseLooseDate(s: string, today: Date): string | null {
  const t = s.trim().replace(/^the\s+/i, '').replace(/(\d)(st|nd|rd|th)\b/gi, '$1').replace(/^(\d{1,2})\s+of\s+/i, '$1 ');
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) return iso(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  const dm = /^(\d{1,2})[/.](\d{1,2})$/.exec(t);
  if (dm && +dm[2]! >= 1 && +dm[2]! <= 12) {
    const y = today.getUTCFullYear();
    const thisYear = iso(y, +dm[2]!, +dm[1]!);
    return thisYear && thisYear >= today.toISOString().slice(0, 10) ? thisYear : iso(y + 1, +dm[2]!, +dm[1]!);
  }
  const end = /^(?:end|eom)(?: of)?\s+([A-Za-z]{3,9})\.?(?:,?\s+(\d{4}))?$/i.exec(t);
  if (end && MONTHS.indexOf(end[1]!.slice(0, 3).toLowerCase()) >= 0) {
    const mo = MONTHS.indexOf(end[1]!.slice(0, 3).toLowerCase());
    const y0 = end[2] ? +end[2] : today.getUTCFullYear();
    const last = (y: number) => new Date(Date.UTC(y, mo + 1, 0)).toISOString().slice(0, 10);
    return end[2] || last(y0) >= today.toISOString().slice(0, 10) ? last(y0) : last(y0 + 1);
  }
  const dmy = /^(\d{1,2})[\s/.-]+([A-Za-z]{3,9})\.?[\s/.,-]+(\d{2}|\d{4})$/.exec(t);
  if (dmy && MONTHS.indexOf(dmy[2]!.slice(0, 3).toLowerCase()) >= 0) return iso(dmy[3]!.length === 2 ? 2000 + +dmy[3]! : +dmy[3]!, MONTHS.indexOf(dmy[2]!.slice(0, 3).toLowerCase()) + 1, +dmy[1]!);
  m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:,?\s+(\d{4}))?$/.exec(t);
  const mon = m ? MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) : -1;
  if (m && mon >= 0) {
    if (m[3]) return iso(+m[3], mon + 1, +m[1]!);
    const y = today.getUTCFullYear();
    const thisYear = iso(y, mon + 1, +m[1]!);
    return thisYear && thisYear >= today.toISOString().slice(0, 10) ? thisYear : iso(y + 1, mon + 1, +m[1]!);
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(t);
  const mon2 = m ? MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) : -1;
  if (m && mon2 >= 0) return parseLooseDate(`${m[2]} ${m[1]}${m[3] ? ` ${m[3]}` : ''}`, today);
  return null;
}

/** The same numeric date read month first: "03/04/2026" is 4 March. Null when it is not a numeric date or the month is over 12. */
export function parseMonthFirst(s: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s.trim());
  return m ? iso(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[1]!, +m[2]!) : null;
}

/** Where a date may be written in a mail (the pattern the ready and needed-by readers capture). */
/** A month as written: the full name or the usual short form (so that "ready 03" is not read as a month and a day). */
const MONTH_NAME = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
export const DATE_SOURCE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?[\s/.-]+(?:of\s+)?${MONTH_NAME}\.?[\s/.,-]+(?:\d{4}|\d{2}(?![:\d]))|(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH_NAME}(?:,?\s+\d{4})?|${MONTH_NAME}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}[/.]\d{1,2}(?![/.\d]))`;

/** "1,850", "1.850,50", "1850.5" -> number. */
export function parseAmount(s: string): number | null {
  let t = s.replace(/[\s'’]/g, '');
  if (!/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (lastComma >= 0) t = /,\d{3}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
export const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
export const EMAIL_IN_TEXT = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** Arabic-Indic digits and separators to plain ones, so one set of patterns reads both. */
export const plainDigits = (t: string): string => t.replace(/[٠-٩]/g, (c) => String(AR_DIGITS.indexOf(c))).replace(/٫/g, '.').replace(/٬/g, ',');
export const hasArabic = (t: string): boolean => /[؀-ۿ]/.test(t);
