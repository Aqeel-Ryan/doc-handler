import { appearsIn, datesIn, parseAmount, plainDigits } from '@spot/intake';
import type { QuoteUnit } from '../contracts.ts';
import { BARE_DOLLAR, CURRENCY_ALT, codeOk, normaliseCurrencyWords } from './currencies.ts';

/**
 * THE CHECKS the model's reading must pass. Pure. The model returns every value together with the SENTENCE of the mail it came from; nothing here reads a price,
 * it only says whether a value and its sentence are really in the mail. A value that fails is dropped by the caller, never corrected.
 */

/** The mail as it is compared: case, runs of spaces, Arabic and Latin digits, quote marks, dashes, Arabic marks and bidi controls ignored. */
export const squashText = (s: string): string =>
  plainDigits(s).normalize('NFKC').replace(/\p{Cf}/gu, '').replace(new RegExp(String.fromCharCode(0x640), 'g'), '').replace(/\p{Mn}/gu, '')
    .replace(/[‘’‚′`´]/g, "'").replace(/[“”„″«»]/g, '"').replace(/[–—−]/g, '-').toLowerCase().replace(/\s+/g, ' ').trim();

/** A sentence as the model may have copied it: list marks, wrapping quotes and a closing full stop are not part of what must match. */
const clean = (s: string): string => squashText(s).replace(/^[\s\-*•·>]+/, '').replace(/[\s.,;:]+$/, '').replace(/^["']+|["']+$/g, '').replace(/[\s.,;:]+$/, '').trim();

/** The sentence is in the mail (both squashed with squashText). At least three characters: a one-letter "sentence" proves nothing. */
export function evidenceIn(evidence: string | null | undefined, mailSquashed: string): string | null {
  const e = clean(evidence ?? '');
  return e.length >= 3 && mailSquashed.includes(e) ? (evidence ?? '').trim().replace(/\s+/g, ' ') : null;
}

/** Every figure the text writes, as numbers: "1.450,00", "1,450.00", "1 450", Arabic-Indic digits; "1.5k" is 1500 ONLY because the text writes the k. */
export function figuresIn(text: string): number[] {
  const t = plainDigits(text);
  const out = new Set<number>();
  const add = (n: number | null) => { if (n != null && Number.isFinite(n)) out.add(n); };
  for (const m of t.matchAll(/\d[\d,.']*\d|\d/g)) {
    add(parseAmount(m[0]));
    for (const part of m[0].split(/[.,']/)) if (part) add(Number(part));
  }
  for (const m of t.matchAll(/(?<![\d,.])\d{1,3}(?:[^\S\r\n]\d{3})+(?:[.,]\d{1,2})?(?![\d])/g)) add(parseAmount(m[0]));
  for (const m of t.matchAll(/(?<![\w.,])(\d+(?:[.,]\d+)?)\s?[kK](?![A-Za-z])/g)) { const n = parseAmount(m[1]!); if (n != null) add(n * 1000); }
  return [...out];
}
export const hasFigure = (n: number, figures: number[]): boolean => figures.some((x) => Math.abs(x - n) < 0.006);
/** The figure is in its evidence sentence, or anywhere in the mail. */
export const figureOk = (n: number, evidence: string | null, mail: string): boolean => (evidence != null && hasFigure(n, figuresIn(evidence))) || hasFigure(n, figuresIn(mail));

/** A dot and exactly three digits ("3.700"): 3.7 or 3,700. The token, when the figure is that one (either reading). */
export function dottedToken(amount: number, text: string): string | null {
  for (const m of plainDigits(text).matchAll(/(?<![\d.,])([1-9]\d{0,2}\.\d{3})(?!\d|[.,]\d)/g)) {
    const v = Number(m[1]);
    if (Math.abs(v - amount) < 0.0006 || Math.abs(v * 1000 - amount) < 0.5) return m[1]!;
  }
  return null;
}

/** The ISO codes the text names (a code, a symbol, or the usual words). "$" is read as USD only. */
export function currenciesIn(text: string): Set<string> {
  const t = normaliseCurrencyWords(plainDigits(text));
  const out = new Set<string>();
  for (const m of t.matchAll(new RegExp(CURRENCY_ALT, 'gi'))) if (codeOk(m[0])) out.add(m[0].toUpperCase());
  if (/US\$/.test(t) || new RegExp(BARE_DOLLAR, 'i').test(t)) out.add('USD');   // a bare '$' is USD (decision 64); a bare "dollar(s)" is not read (many dollars: a person reads it)
  if (/€|يورو/.test(t)) out.add('EUR');   // the words euro/euros come from the ONE table (normaliseCurrencyWords: next to a figure only)
  if (/£|\bpounds? sterling\b/i.test(t)) out.add('GBP');
  return out;
}

/** Is the currency stated? In the evidence sentence when that names one (and then it must be this one); otherwise the one currency the mail names. */
export function currencyStated(cur: string, evidence: string | null, mail: string): 'evidence' | 'mail' | false {
  const code = cur.toUpperCase();
  const inEv = evidence ? currenciesIn(evidence) : new Set<string>();
  if (inEv.size) return inEv.has(code) ? 'evidence' : false;
  const inMail = currenciesIn(mail);
  return inMail.size === 1 && inMail.has(code) ? 'mail' : false;
}

const UNIT_WORDS: Record<Exclude<QuoteUnit, 'lump_sum'>, RegExp> = {
  per_container: /\b(?:container|containers|cntr|ctr|feu|teu|fcl|equipment|box)\b|(?<![\d.,])(?:20|40|45)\s*['’]?\s*(?:ft|foot|feet|gp|dc|hc|hq|high\s*cube|st|std)\b|حاوية|حاويات|حاويتين|حاويتان|كونتينر|كونتينير|وحدة\s*(?:20|40|45)|(?:20|40|45)\s*قدم/i,
  per_cbm: /\bcbm\b|cubic\s+met|\bm3\b|m³|\bw\s*\/\s*m\b|\br\s*\/\s*t\b|rev(?:enue)?\.?\s*ton|frt\s*ton|متر\s*(?:ال)?مكعب/i,
  per_kg: /(?<![a-z])kgs?\b|\bkilo(?:gram)?s?\b|كجم|كيلو|كغ/i,
  per_truck: /\b(?:truck|trucks|truckload|trip|load|trailer|vehicle|ftl|lorry)\b|شاحنة|شاحنات|شاحنتين|شاحنتان|رحلة|تريلا|تريلة|تريلات|برادة(?!\s+(?:ال)?(?:حديد|خشب))|برادات/i,
  per_pallet: /\bpallets?\b|\bplt\b|طبلية|طبليات|طبليتين|منصة|منصات|منصتين|بالت|باليت/i,
};
const LUMP_STRICT = /\b(?:total|lump\s*sum|flat|in\s+total)\b|(?<![\d.,])(?:[2-9]|[1-9]\d+)\s*[x×]\s*(?:\d{2}\s*['’]?\s*(?:ft|gp|dc|hc|hq|st)|container|cntr|feu|teu|truck|pallet)|\bfor\s+the\s+(?:whole\s+|entire\s+)?(?:shipment|consignment|trip|job|load)\b|إجمالي|الإجمالي|المجموع|مقطوع/i;
const LUMP_LOOSE = /\ball[- ]?in(?:clusive)?\b|\bonly\b|\bnett?\b/i;

/** The units the words of a text stand for. */
export function unitsIn(text: string): Set<QuoteUnit> {
  const out = new Set<QuoteUnit>();
  for (const [u, re] of Object.entries(UNIT_WORDS) as Array<[QuoteUnit, RegExp]>) if (re.test(text)) out.add(u);
  if (LUMP_STRICT.test(text)) out.add('lump_sum');
  return out;
}

/** Is the unit stated? In the evidence sentence when that names a unit (this one must be among them); otherwise anywhere in the mail. */
export function unitStated(unit: QuoteUnit, evidence: string | null, mail: string): 'evidence' | 'mail' | false {
  const inEv = evidence ? unitsIn(evidence) : new Set<QuoteUnit>();
  if (inEv.size) return inEv.has(unit) ? 'evidence' : false;
  if (unit === 'lump_sum' && evidence && LUMP_LOOSE.test(evidence)) return 'evidence';
  return unitsIn(mail).has(unit) ? 'mail' : false;
}

/** The partner's words for a direct service. Not "indirect", not "not direct", not "no direct". */
export const DIRECT_WORDS = /(?<!\bnot\s)(?<!\bno\s)(?<!\bnon-)\bdirect\b|\bnon-?stop\b|\bno\s+trans-?s?hip(?:ment)?\b|\bwithout\s+trans-?s?hip(?:ment)?\b|مباشر|بدون\s+(?:ترانزيت|تحويل|تفريغ)/i;
/** The partner's words for a routing through a hub. */
export const VIA_WORDS = /\b(?:via|v\/a|t\/s|trans-?s?hip(?:ment|ped|ping)?|connect(?:s|ing|ion)?|through)\b|عبر|ترانزيت|عن\s+طريق/i;

/** The first line of the text that matches (trimmed), for evidence the code found itself. */
export const lineWith = (text: string, re: RegExp): string | null => text.split('\n').map((l) => l.trim()).find((l) => l && re.test(l)) ?? null;

/** Dates the text writes (a numeric date both ways round is in the set), for checking the model's YYYY-MM-DD. */
export const dateOk = (iso: string, evidence: string | null, mail: string, today: Date): boolean => (evidence != null && datesIn(evidence, today).has(iso)) || datesIn(mail, today).has(iso);

export { appearsIn };

/** The words that make a kind of place plausible in a coverage phrase: the check for a start or an end the rules' phrasing table does not state itself. */
export const PLACE_WORDS: Record<'port' | 'airport' | 'door', RegExp> = {
  door: /door|factory|warehouse|premises|gate|pick-?up|deliver(?:y|ed)|\bDAP\b|\bDDP\b|\bplant\b|\bsite\b|الباب|توصيل|تسليم|مصنع|مستودع/i,
  port: /port|terminal|\bCY\b|\bCFS\b|\bICD\b|depot|harbou?r|ميناء|محطة/i,
  airport: /airport|\bapt\b|مطار/i,
};
