import { clipEvidence, type CargoFacts, type LengthUnit, type TempUnit, type WeightUnit } from '@spot/kernel/cargo';
import { plainDigits } from './text.ts';

/**
 * CARGO FACTS BY RULES (decision 49). Piece size, piece weight, stackable, dangerous goods and temperature, captured ONLY when the customer states them, each grounded in the sentence that says it
 * (at most 300 characters). The rules work on the customer's own words: a figure that is not in a sentence of the mail is never produced. Nothing is guessed, nothing is converted here (the unit is kept as
 * stated; the flags convert), and no model is involved: this is the RULES part of the enquiry reader. The prompt and the schema the model sees are not touched.
 * English first (decision 52); Arabic digits and a few Arabic words are read because the rules already read them elsewhere.
 */

/** Sentences of the mail's new text, each at most 300 characters when kept as evidence. A line break ends a sentence; a full stop followed by a space does too (a decimal point does not). */
export function sentencesOf(text: string): string[] {
  return plainDigits(text).split(/\r?\n+|(?<=[.!?؟])\s+(?=[A-Z0-9"“(؀-ۿ])/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length > 2);
}

const num = (v: string): number => Number(v.replace(/,/g, ''));
const LEN_UNIT = String.raw`(mm|cm|m|metres?|meters?|inch(?:es)?|in|ft|feet|foot|ملم|سم|متر|م)`;
const normLen = (u: string): LengthUnit => {
  const x = u.toLowerCase();
  if (x === 'mm' || x === 'ملم') return 'mm';
  if (x === 'cm' || x === 'سم') return 'cm';
  if (x === 'in' || x.startsWith('inch')) return 'in';
  if (x === 'ft' || x === 'feet' || x === 'foot') return 'ft';
  return 'm';
};
const WT_UNIT = String.raw`(kgs?|kilograms?|kilos?|tonnes?|tons?|mts?|t|lbs?|pounds?|كجم|كغم|كغ|كيلو|طن)`;
const normWt = (u: string): WeightUnit => {
  const x = u.toLowerCase();
  if (/^(ton|tonne|mt|t|طن)/.test(x)) return 't';
  if (/^(lb|pound)/.test(x)) return 'lb';
  return 'kg';
};

type PieceSize = NonNullable<CargoFacts['piece_size']>;

function pieceSize(sentences: string[]): PieceSize | null {
  let best: { s: string; length: number; width: number | null; height: number | null; unit: LengthUnit; metres: number } | null = null;
  const consider = (s: string, length: number, width: number | null, height: number | null, unit: LengthUnit) => {
    const metres = length * ({ mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 } as const)[unit];
    if (!(length > 0) || metres > 40) return;   // nothing a customer ships is longer than 40 m: it is a misread
    if (!best || metres > best.metres) best = { s, length, width, height, unit, metres };
  };
  for (const s of sentences) {
    // "120 x 80 x 100 cm", "120*80*100cm", "13.2 x 2.4 x 2.5 m"; a size with no unit is not taken (a bare figure is not a stated length)
    for (const m of s.matchAll(new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(?:${LEN_UNIT})?\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(?:${LEN_UNIT})?\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*${LEN_UNIT}(?![\w])`, 'gi'))) {
      consider(s, num(m[1]!.replace(',', '.')), num(m[3]!.replace(',', '.')), num(m[5]!.replace(',', '.')), normLen(m[6]!));
    }
    // "length 13.2 m", "13.2 m long", "longest piece is 13 metres", "طول 13 متر"
    for (const m of s.matchAll(new RegExp(String.raw`(?:\b(?:length|longest(?:\s+piece)?|piece\s+length|long)\b|طول)\D{0,25}?(\d+(?:[.,]\d+)?)\s*${LEN_UNIT}(?![\w])|(\d+(?:[.,]\d+)?)\s*${LEN_UNIT}\s+(?:long|in length|length)\b`, 'gi'))) {
      const v = m[1] ?? m[3], u = m[2] ?? m[4];
      if (v && u) consider(s, num(v.replace(',', '.')), null, null, normLen(u));
    }
  }
  const b = best as { s: string; length: number; width: number | null; height: number | null; unit: LengthUnit } | null;
  return b ? { value: { length: b.length, width: b.width, height: b.height }, unit: b.unit, evidence: clipEvidence(b.s), how: 'read_by_rules' } : null;
}

type PieceWeight = NonNullable<CargoFacts['piece_weight']>;

/** A weight is one piece's only when the sentence says "each", "per piece", "a piece weighs", "heaviest piece"; a bare total weight is the RFQ's weight, not a piece's. */
function pieceWeight(sentences: string[]): PieceWeight | null {
  let best: { s: string; value: number; unit: WeightUnit; kg: number } | null = null;
  const KG = { kg: 1, t: 1000, lb: 0.45359237 } as const;
  for (const s of sentences) {
    const hits: Array<{ v: number; u: WeightUnit }> = [];
    const re1 = new RegExp(String.raw`(\d[\d,]*(?:\.\d+)?)\s*${WT_UNIT}\s*(?:each|per\s+(?:piece|pallet|pc|pcs|package|crate|box|unit|item)|\/\s*(?:pc|pcs|piece|pallet|unit)|لكل|للقطعة)`, 'gi');
    const re2 = new RegExp(String.raw`(?:each\s+(?:piece|pallet|package|crate|box|unit|item)\s+(?:weighs?|is|at)?|(?:piece|pallet|package|crate|unit|item)\s+(?:weighs?|weight(?:\s+is)?|of)|heaviest(?:\s+(?:piece|pallet|package|crate|item|unit))?(?:\s+(?:weighs?|is|at))?|single\s+(?:piece|item|unit)\s+(?:weighs?|is)|وزن\s+(?:القطعة|الطرد|المنصة)|piece\s+weight)\s*(?::|-|=)?\s*(\d[\d,]*(?:\.\d+)?)\s*${WT_UNIT}`, 'gi');
    for (const m of s.matchAll(re1)) hits.push({ v: num(m[1]!), u: normWt(m[2]!) });
    for (const m of s.matchAll(re2)) hits.push({ v: num(m[1]!), u: normWt(m[2]!) });
    for (const h of hits) {
      if (!(h.v > 0)) continue;
      const kg = h.v * KG[h.u];
      if (!best || kg > best.kg) best = { s, value: h.v, unit: h.u, kg };
    }
  }
  const b = best as { s: string; value: number; unit: WeightUnit } | null;
  return b ? { value: b.value, unit: b.unit, evidence: clipEvidence(b.s), how: 'read_by_rules' } : null;
}

type Stack = NonNullable<CargoFacts['stackable']>;
const NOT_STACKABLE = /\b(?:non[- ]?stackable|not\s+stackable|un-?stackable|cannot\s+be\s+stacked|can'?t\s+be\s+stacked|can\s*not\s+stack|do\s+not\s+stack|don'?t\s+stack|no\s+stacking|must\s+not\s+be\s+stacked|not\s+to\s+be\s+stacked|stacking\s+(?:is\s+)?not\s+(?:allowed|possible|permitted))\b|غير\s+قابل(?:ة)?\s+للتكديس|لا\s+يمكن\s+تكديس|بدون\s+تكديس|ممنوع\s+التكديس/i;
const STACKABLE = /\b(?:stackable|can\s+be\s+stacked|stacking\s+(?:is\s+)?(?:ok|allowed|possible|permitted))\b|قابل(?:ة)?\s+للتكديس/i;
function stackable(sentences: string[]): Stack | null {
  for (const s of sentences) if (NOT_STACKABLE.test(s)) return { value: false, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
  for (const s of sentences) if (STACKABLE.test(s)) return { value: true, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
  return null;
}

type DG = NonNullable<CargoFacts['dangerous_goods']>;
const NOT_DG = /\b(?:non[- ]?(?:dg|haz(?:ardous)?|dangerous)|not\s+(?:dangerous|hazardous)|no\s+(?:dg|dangerous\s+goods|hazardous))\b|ليست\s+خطرة|غير\s+خطرة/i;
const DG_WORD = /\b(?:dangerous\s+goods?|hazardous|hazmat|haz\b|imdg|imo|iata\s+dgr|msds|sds|flammable|corrosive|lithium\s+batter(?:y|ies)|DG)\b|بضائع\s+خطرة|مواد\s+خطرة|بضاعة\s+خطرة/i;
function dangerousGoods(sentences: string[]): DG | null {
  const un = new Set<string>(), classes = new Set<string>();
  let evidence: string | null = null;
  for (const s of sentences) {
    if (NOT_DG.test(s)) continue;
    const u = [...s.matchAll(/\bUN\s*(?:no\.?\s*)?(\d{4})\b/gi)].map((m) => m[1]!);
    const hasWord = DG_WORD.test(s);
    const c = [...s.matchAll(/\b(?:imdg|imo|dg|hazard(?:ous)?|dangerous(?:\s+goods)?)?\s*class\s*(?:no\.?\s*)?([1-9](?:\.\d)?)\b/gi)].filter((m) => hasWord || u.length > 0 || /\b(?:imdg|imo)\s*class/i.test(m[0])).map((m) => m[1]!);
    if (!u.length && !c.length && !hasWord) continue;
    u.forEach((x) => un.add(x)); c.forEach((x) => classes.add(x));
    evidence ??= clipEvidence(s);
  }
  return evidence ? { value: { un: [...un].slice(0, 10), classes: [...classes].slice(0, 10) }, unit: null, evidence, how: 'read_by_rules' } : null;
}

type Temp = NonNullable<CargoFacts['temperature']>;
const DEG = String.raw`\s*(?:°|º|degrees?|deg\.?)?\s*([CF])?\b`;
function temperature(sentences: string[]): Temp | null {
  for (const s of sentences) {
    // "+2 to +8 °C", "2-8C", "between 2 and 8 degrees C", "+2°C to +8°C"; minus signs: -, − or the word "minus"
    const n = String.raw`((?:[-+−]|minus\s+)?\d{1,3}(?:\.\d+)?)`;
    const toNum = (x: string) => Number(x.replace(/minus\s+/i, '-').replace('−', '-').replace('+', ''));
    const range = new RegExp(String.raw`(?:between\s+)?${n}\s*(?:°|º|degrees?|deg\.?)?\s*([CF])?\s*(?:to|and|-|–|—|~)\s*${n}${DEG}`, 'i').exec(s);
    if (range && /(?:°|º|degree|deg\b|\b[CF]\b|temperature|reefer|chill|cold|frozen|controlled)/i.test(s)) {
      const a = toNum(range[1]!), b = toNum(range[3]!);
      const unit = (range[2] ?? range[4] ?? 'C').toUpperCase() as TempUnit;
      if (Math.abs(a) <= 80 && Math.abs(b) <= 80) return { value: { min: Math.min(a, b), max: Math.max(a, b), mode: 'range' }, unit, evidence: clipEvidence(s), how: 'read_by_rules' };
    }
    const one = new RegExp(String.raw`(?:set\s*(?:point|at)?|keep(?:\s+at)?|maintain(?:ed)?(?:\s+at)?|at|temperature(?:\s+of)?|temp\.?)?\s*${n}\s*(?:°|º|degrees?|deg\.?)\s*([CF])?\b`, 'i').exec(s);
    if (one) {
      const v = toNum(one[1]!);
      if (Math.abs(v) <= 80) return { value: { min: v, max: v, mode: 'range' }, unit: (one[2] ?? 'C').toUpperCase() as TempUnit, evidence: clipEvidence(s), how: 'read_by_rules' };
    }
    if (/\b(?:frozen|deep[- ]?frozen|freezer)\b|مجمد/i.test(s)) return { value: { min: null, max: null, mode: 'frozen' }, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
    if (/\b(?:chilled|refrigerated|cold\s+chain|reefer)\b|مبرد|مبردة|تبريد/i.test(s)) return { value: { min: null, max: null, mode: 'chilled' }, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
    if (/\b(?:temperature[- ]controlled|controlled\s+temperature|climate[- ]controlled|temp(?:erature)?\s+control)\b/i.test(s)) return { value: { min: null, max: null, mode: 'controlled' }, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
  }
  return null;
}

/** The facts the customer stated, each with its sentence. Takes the subject and the new text of the mail (the quoted history is never passed). A fact not stated is absent. */
export function readCargoFacts(text: string): CargoFacts {
  const sentences = sentencesOf(text);
  const out: CargoFacts = {};
  const size = pieceSize(sentences); if (size) out.piece_size = size;
  const weight = pieceWeight(sentences); if (weight) out.piece_weight = weight;
  const stack = stackable(sentences); if (stack) out.stackable = stack;
  const dg = dangerousGoods(sentences); if (dg) out.dangerous_goods = dg;
  const temp = temperature(sentences); if (temp) out.temperature = temp;
  return out;
}
