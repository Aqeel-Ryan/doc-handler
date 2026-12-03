import { uiText } from './tr';

/** The company's exchange rates as the API sends them (GET /fx). No React here, so it can be tested. Every English text goes through uiText(). */
export interface FxRate {
  id: string; base: string; quote: string; rate: number; asOf: string; enteredBy: string | null; enteredAt: string; note: string | null; ageDays: number; stale: boolean; replaced?: boolean;
}
export interface FxData { today: string; maxAgeDays: number; latest: FxRate[]; history: FxRate[]; currencies: Array<{ code: string; name: string }>; canEdit: boolean }
/** One rate a price rests on (stored on a compare option, components.fx). */
export interface FxUsed { base: string; quote: string; rate: number; as_of: string; entered_by: string | null; age_days: number; stale: boolean }

/** "3 Dec" / "٣ ديسمبر": the day a rate is for, in the reader's language. */
export function dayWords(iso: string, lang: 'en' | 'ar'): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-QA-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
}
/** Trims 3.64000000 to 3.64 and keeps small rates readable (0.275). */
export const rateText = (n: number): string => (Number.isFinite(n) ? String(Number(n.toPrecision(10))) : '');

/** What the form shows while a person types: "USD 1 = QAR 3.64". Null until there is something sensible to say. */
export function liveCheck(base: string, quote: string, rate: string): string | null {
  const n = Number(rate.trim().replace(',', '.'));
  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote) || base === quote || rate.trim() === '' || !Number.isFinite(n) || n <= 0) return null;
  return `${base} 1 = ${quote} ${rateText(n)}`;
}

export const FX_WORDS = {
  stale: uiText('Stale'), fresh: uiText('Current'),
};
