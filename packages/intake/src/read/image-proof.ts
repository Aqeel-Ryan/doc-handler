/**
 * IMAGE RULE 7 (a) (docs/plans/LEARNING.md 3.7, round 3.5): a figure read from the customer's request IMAGE is "confirmed by the mail's text" only when the SAME figure, WITH ITS UNIT, stands in ONE sentence
 * of the mail's own text. Evaluated by code at intake, while the mail is in hand; only the sentence (300 characters at most, the same class as the field's evidence) is kept, never the mail.
 *
 * What it is NOT: it is never learned from history (no entry, no count, no earlier RFQ is read), it never changes a figure, and it never confirms anything by itself: the person's one tick and the step's button
 * still confirm every field (the plan's three groups are what the person is asked to look at first). A bare number elsewhere, a phone number, a date, or the digits in another sentence do not count.
 * Dates have no unit to tie them to a sentence, so a date is never proved this way.
 * Rule 7 (b) (round 4.0, the owner's order of 8 Dec 2026): proveFigureByArithmetic below, an identity inside the image's own sentence for the figure; the same grouping only.
 */
export const PROVABLE_FIELDS = ['container_count', 'trucks', 'pallets', 'weight_kg', 'volume_cbm'] as const;
export type ProvableField = (typeof PROVABLE_FIELDS)[number];
/** `how` 'text': `sentence` is the mail's sentence (rule 7 (a)). `how` 'arithmetic': `sentence` is the sum shown, from the image's own sentence (rule 7 (b)), for example "3 x 450 = 1,350". */
export interface FigureProof { how: 'text' | 'arithmetic'; sentence: string }

const SENTENCE_MAX = 300;
/** The unit that must follow the figure (after optional spaces), per field. Arabic forms included (decision 52: Arabic is read from images, and a mail may carry Arabic text). */
const UNIT: Record<ProvableField, RegExp> = {
  weight_kg: /^\s*(?:kgs?|kilos?|kilograms?|kilogrammes?|كغ|كجم|كلغ|كيلو(?:غرام|جرام)?)(?![\p{L}\p{N}])/iu,
  volume_cbm: /^\s*(?:cbm|m3|m³|cu\.?\s?m|cubic\s+met(?:er|re)s?|متر\s+مكعب|م3)(?![\p{L}\p{N}])/iu,
  container_count: /^\s*(?:[x×]\s*(?:20|40|45)(?![\d])|(?:20|40|45)\s?(?:['’]|ft|hc|hq|gp|dv|rf|ot|fr)|containers?(?![\p{L}])|cntrs?(?![\p{L}])|ctnrs?(?![\p{L}])|حاوي)/iu,
  pallets: /^\s*(?:pallets?|plts?|skids?|طبلي(?:ة|ات)?|منص(?:ة|ات))(?![\p{L}\p{N}])/iu,
  trucks: /^\s*(?:trucks?|lorr(?:y|ies)|trailers?|شاحن(?:ة|ات))(?![\p{L}\p{N}])/iu,
};

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const westernDigits = (s: string) => s.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10));

/** The sentences of a text: split at line breaks and after a full stop, question or exclamation mark that is followed by a space (so "1.5 cbm" stays whole). */
export function sentencesOf(text: string): string[] {
  return westernDigits(text ?? '').split(/\r?\n+|(?<=[.!?؟])\s+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * The figures written in a sentence that are followed by the unit, as numbers. A figure written d.ddd ("12.000 kg": 12 or 12,000?) is ambiguous and never counts; neither do digits that are part of a phone
 * number, a date, a time or a reference (joined to other digits by + - / : or a dot).
 */
function figuresWithUnit(sentence: string, unit: RegExp): Array<{ n: number; at: number }> {
  const out: Array<{ n: number; at: number }> = [];
  const re = /(?<![\d.,+\-/:\p{L}])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\d]|[,.:/-]\d)/gu;
  for (let m = re.exec(sentence); m; m = re.exec(sentence)) {
    if (m[2] !== undefined && m[2].length === 3 && !m[1]!.includes(',')) continue;   // "12.000": a dotted figure, both readings possible
    if (!unit.test(sentence.slice(m.index + m[0].length))) continue;
    out.push({ n: Number(`${m[1]!.replace(/,/g, '')}${m[2] !== undefined ? `.${m[2]}` : ''}`), at: m.index });
  }
  return out;
}

const clip = (s: string, at: number): string => {
  if (s.length <= SENTENCE_MAX) return s;
  const from = Math.max(0, Math.min(at - Math.floor(SENTENCE_MAX / 2), s.length - SENTENCE_MAX));
  return s.slice(from, from + SENTENCE_MAX);
};

/** Rule 7 (a): the sentence of the mail's text that states this figure with its unit, or null. Pure. */
export function proveFigureByText(field: string, value: unknown, text: string | null | undefined): FigureProof | null {
  if (!(PROVABLE_FIELDS as readonly string[]).includes(field) || !text) return null;
  const want = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(want) || want <= 0) return null;
  for (const s of sentencesOf(text)) {
    const hit = figuresWithUnit(s, UNIT[field as ProvableField]).find((f) => Math.abs(f.n - want) < 1e-9);
    if (hit) return { how: 'text', sentence: clip(s, hit.at) };
  }
  return null;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const same = (a: number, b: number) => Math.abs(r2(a) - r2(b)) < 0.005;
const fmt = (x: number) => r2(x).toLocaleString('en-US', { maximumFractionDigits: 2 });
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
/** Up to three words after a figure ("pallets", "kg", "40'"), never the sign of the next step. */
const WORDS = String.raw`(?:\s*(?![x=+])[\p{L}'’./]+){0,3}`;
const toNumber = (x: string) => Number(x.replace(/,/g, ''));

/**
 * IMAGE RULE 7 (b) for a figure of the CUSTOMER's request image, where it applies (round 4.0): the figure's OWN transcribed sentence (the evidence the image reader gave for it) holds an arithmetic identity
 * whose result is the figure: "3 pallets x 450 kg = 1,350 kg" (a x b = c) or "800 kg + 550 kg = 1,350 kg" (the parts add up to the total), to the cent after rounding each figure to 2 places.
 * Only the counts, the weight and the volume (a date has no identity). Pure; null when no identity of the sentence has the figure as its result or the identity does not hold. Confirms nothing by itself.
 */
export function proveFigureByArithmetic(field: string, value: unknown, sentence: string | null | undefined): FigureProof | null {
  if (!(PROVABLE_FIELDS as readonly string[]).includes(field) || !sentence) return null;
  const want = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(want) || want <= 0) return null;
  const text = westernDigits(sentence).replace(/[×✕*]/g, 'x');
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\d.,])(${NUM})${WORDS}\s*x\s*(${NUM})${WORDS}\s*=\s*(${NUM})(?![\d])`, 'gu'))) {
    const a = toNumber(m[1]!), b = toNumber(m[2]!), c = toNumber(m[3]!);
    if (same(c, want) && same(r2(a * b), c)) return { how: 'arithmetic', sentence: `${fmt(a)} x ${fmt(b)} = ${fmt(c)}` };
  }
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\d.,])((?:${NUM})${WORDS}(?:\s*\+\s*(?:${NUM})${WORDS})+)\s*=\s*(${NUM})(?![\d])`, 'gu'))) {
    const parts = [...m[1]!.matchAll(new RegExp(NUM, 'g'))].map((x) => toNumber(x[0]));
    const c = toNumber(m[2]!);
    if (parts.length >= 2 && same(c, want) && same(parts.reduce((t, x) => t + x, 0), c)) return { how: 'arithmetic', sentence: `${parts.map(fmt).join(' + ')} = ${fmt(c)}` };
  }
  return null;
}
