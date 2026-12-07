import { clipEvidence, type CargoFacts, type LengthUnit, type TempUnit, type WeightUnit } from '@spot/kernel/cargo';
import { plainDigits } from './text.ts';

/**
 * CARGO FACTS BY RULES (decision 49). Piece size, piece weight, stackable, dangerous goods and temperature, captured ONLY when the customer states them, each grounded in the sentence that says it
 * (at most 300 characters). The rules work on the customer's own words: a figure that is not in a sentence of the mail is never produced. Nothing is guessed, nothing is converted here (the unit is kept as
 * stated; the flags convert), and no model is involved: this is the RULES part of the enquiry reader. Since round 3.3 the enquiry model also reads the five facts (cargo-model.ts) and these rules are
 * the cross-check (cargo-merge.ts): where both agree the fact is shown, otherwise a person looks.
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

// ── NEGATIONS (round 3.0) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// A keyword with a negation word close to it ("no reefer needed", "Stackable: NO", "not temperature controlled") is never read as the positive fact. Where an explicit pattern settles the polarity
// (stackable = false, "not DG", "no reefer") that pattern is used; where nothing settles it, the fact is NOT shown (absent): a fact the rules are unsure of is not a fact.

/** A negation word, English or Arabic. */
const NEG_WORD = /^(?:no|not|nope|never|non|without|none|nothing|n\/a|nil|neither|nor|cannot|can'?t|don'?t|doesn'?t|isn'?t|aren'?t|won'?t|mustn'?t|لا|غير|بدون|ليس|ليست|دون)$/i;
/** "X: no", "X? nope", "X - N", "X = false": the answer written after the keyword. */
const ANSWER_NO = String.raw`\s*(?:[:?=\-–—]\s*)+(?:no|nope|n|none|nil|n\/a|false|x|لا)(?![\w])`;
const ANSWER_YES = String.raw`\s*(?:[:?=\-–—]\s*)+(?:yes|yep|y|ok|true|نعم)(?![\w])`;

/** A word that names a cargo fact of its own: a negation on the far side of it belongs to that fact, not to the keyword being checked. */
const FACT_WORD = /^(?:stack\w*|dg|haz\w*|hazmat|dangerous|imdg|imo|un\d*|flammable|corrosive|frozen|freezer|chilled|refrigerat\w*|reefer|temperature|temp|controlled|climate|تكديس|للتكديس|خطرة|مبرد|مبردة|تبريد|مجمد)$/i;
/** The clause around a position: not past a comma, a semicolon, a bracket or "but". */
const CLAUSE_CUT = /[,;()]|\bbut\b|،/i;
const wordsOf = (t: string) => t.split(/\s+/).map((w) => w.replace(/^[^\w؀-ۿ'/]+|[^\w؀-ۿ'/]+$/g, '')).filter(Boolean);
/** The post forms that negate the keyword before them: "X not required / needed / allowed / possible", "X: no", "X? nope". */
const POST_NEG = new RegExp(String.raw`^(?:\s*(?:is|are)?\s*(?:not|never)\s+(?:required|needed|necessary|allowed|possible|permitted|wanted)\b|${ANSWER_NO})`, 'i');

/**
 * Is the keyword at [index, index+length) negated? Only a negation BEFORE it in the same clause, at most three words back and with no other fact's word in between ("no reefer", "not temperature
 * controlled"; but not "no DG chilled", where the "no" is the DG's), or one of the post forms ("reefer not required", "Reefer: no").
 */
function negatedNear(s: string, index: number, length: number): boolean {
  const before = wordsOf(s.slice(0, index).split(CLAUSE_CUT).pop() ?? '');
  for (const w of before.slice(-3).reverse()) {
    if (NEG_WORD.test(w)) return true;
    if (FACT_WORD.test(w)) return false;
  }
  return POST_NEG.test(s.slice(index + length).split(CLAUSE_CUT)[0] ?? '');
}

/** Is there a negation word anywhere in the clause of the keyword at `index` (for stackable: a negation the patterns do not settle makes it unsure)? */
function negationInClause(s: string, index: number, length: number): boolean {
  const before = s.slice(0, index).split(CLAUSE_CUT).pop() ?? '', after = s.slice(index + length).split(CLAUSE_CUT)[0] ?? '';
  return [...wordsOf(before), ...wordsOf(after)].some((w) => NEG_WORD.test(w));
}

/** Every match of `re` (a global copy is made) in the sentence, with whether it is negated (bound to it) and whether its clause holds any negation at all. */
function hits(s: string, re: RegExp): Array<{ negated: boolean; clauseNeg: boolean }> {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  return [...s.matchAll(g)].map((m) => ({ negated: negatedNear(s, m.index!, m[0].length), clauseNeg: negationInClause(s, m.index!, m[0].length) }));
}

type Stack = NonNullable<CargoFacts['stackable']>;
const NOT_STACKABLE = new RegExp(String.raw`\b(?:non[- ]?stackable|not\s+stackable|un-?stackable|cannot\s+be\s+stacked|can'?t\s+be\s+stacked|can\s*not\s+(?:be\s+)?stack(?:ed)?|do\s+not\s+stack|don'?t\s+stack|no\s+stacking|must\s+not\s+be\s+stacked|not\s+to\s+be\s+stacked|(?:is|are)\s+not\s+stackable|stacking\s+(?:is\s+)?not\s+(?:allowed|possible|permitted))\b|\b(?:stackable|stacking|stack)${ANSWER_NO}|غير\s+قابل(?:ة)?\s+للتكديس|لا\s+يمكن\s+تكديس|بدون\s+تكديس|ممنوع\s+التكديس|قابل(?:ة)?\s+للتكديس${ANSWER_NO}`, 'i');
const STACKABLE = new RegExp(String.raw`\b(?:stackable|can\s+be\s+stacked|stacking\s+(?:is\s+)?(?:ok|allowed|possible|permitted))\b|\b(?:stackable|stacking)${ANSWER_YES}|قابل(?:ة)?\s+للتكديس`, 'i');
/** Any stacking word, to find one with a negation the patterns above do not settle. */
export const STACK_WORD = /\bstack(?:able|ing|ed)?\b|للتكديس|تكديس/i;
function stackable(sentences: string[]): Stack | null {
  let no: string | null = null, yes: string | null = null, unsure = false;
  for (const s of sentences) {
    if (NOT_STACKABLE.test(s)) { no ??= s; continue; }
    const ws = hits(s, STACK_WORD);
    if (!ws.length) continue;
    if (ws.some((w) => w.clauseNeg) && !new RegExp(String.raw`\b(?:stackable|stacking)${ANSWER_YES}`, 'i').test(s)) { unsure = true; continue; }
    if (STACKABLE.test(s)) yes ??= s;
  }
  if (no) return { value: false, unit: null, evidence: clipEvidence(no), how: 'read_by_rules' };
  if (unsure) return null;   // a stacking word with a negation the rules cannot place: not shown
  return yes ? { value: true, unit: null, evidence: clipEvidence(yes), how: 'read_by_rules' } : null;
}

type DG = NonNullable<CargoFacts['dangerous_goods']>;
const NOT_DG = new RegExp(String.raw`\b(?:non[- ]?(?:dg|haz(?:ardous)?|hazmat|dangerous)|not\s+(?:a\s+)?(?:dg|dangerous|hazardous|haz|hazmat|imo|imdg)|no\s+(?:dg|dangerous\s+goods|hazardous|hazmat|haz|imo|imdg)|nothing\s+(?:hazardous|dangerous)|(?:dg|dangerous\s+goods?|hazardous|haz|hazmat|imo|imdg)${ANSWER_NO})\b|ليست\s+خطرة|غير\s+خطرة|ليست\s+بضائع\s+خطرة`, 'i');
export const DG_WORD = /\b(?:dangerous\s+goods?|hazardous|hazmat|haz\b|imdg|imo|iata\s+dgr|msds|sds|flammable|corrosive|lithium\s+batter(?:y|ies)|DG)\b|بضائع\s+خطرة|مواد\s+خطرة|بضاعة\s+خطرة/i;
function dangerousGoods(sentences: string[]): DG | null {
  const un = new Set<string>(), classes = new Set<string>();
  let evidence: string | null = null;
  let unsure = false;
  for (const s of sentences) {
    const u = [...s.matchAll(/\bUN\s*(?:no\.?\s*)?(\d{4})\b/gi)].map((m) => m[1]!);
    const words = hits(s, DG_WORD);
    if (NOT_DG.test(s) || words.some((w) => w.negated)) {
      if (u.length) unsure = true;   // "not hazardous" in the same sentence as a UN number: the rules cannot tell which is meant
      continue;
    }
    const hasWord = words.length > 0;
    const c = [...s.matchAll(/\b(?:imdg|imo|dg|hazard(?:ous)?|dangerous(?:\s+goods)?)?\s*class\s*(?:no\.?\s*)?([1-9](?:\.\d)?)\b/gi)].filter((m) => hasWord || u.length > 0 || /\b(?:imdg|imo)\s*class/i.test(m[0])).map((m) => m[1]!);
    if (!u.length && !c.length && !hasWord) continue;
    u.forEach((x) => un.add(x)); c.forEach((x) => classes.add(x));
    evidence ??= clipEvidence(s);
  }
  if (unsure) return null;
  return evidence ? { value: { un: [...un].slice(0, 10), classes: [...classes].slice(0, 10) }, unit: null, evidence, how: 'read_by_rules' } : null;
}

type Temp = NonNullable<CargoFacts['temperature']>;
const DEG = String.raw`\s*(?:°|º|degrees?|deg\.?)?\s*([CF])?\b`;
export const FROZEN = /\b(?:frozen|deep[- ]?frozen|freezer)\b|مجمد/i;
export const CHILLED = /\b(?:chilled|refrigerated|refrigeration|cold\s+chain|reefer)\b|مبرد|مبردة|تبريد/i;
export const CONTROLLED = /\b(?:temperature[- ]controlled|controlled\s+temperature|climate[- ]controlled|temp(?:erature)?\s+control(?:led)?)\b/i;
/** A temperature-mode word in the sentence that is negated ("no reefer needed", "not temperature controlled", "reefer: no", "بدون تبريد"). */
const modeNegated = (s: string): boolean => [FROZEN, CHILLED, CONTROLLED].some((re) => hits(s, re).some((h) => h.negated));
function temperature(sentences: string[]): Temp | null {
  // a mode word that is negated anywhere makes every bare mode word of the mail unsure ("not frozen ... chilled" is left to a person); a stated figure is still read
  const anyNegated = sentences.some(modeNegated);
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
    if (anyNegated) continue;
    if (FROZEN.test(s)) return { value: { min: null, max: null, mode: 'frozen' }, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
    if (CHILLED.test(s)) return { value: { min: null, max: null, mode: 'chilled' }, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
    if (CONTROLLED.test(s)) return { value: { min: null, max: null, mode: 'controlled' }, unit: null, evidence: clipEvidence(s), how: 'read_by_rules' };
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
