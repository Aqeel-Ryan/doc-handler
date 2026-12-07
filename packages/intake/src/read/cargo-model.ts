import { z } from 'zod';
import { clipEvidence, type CargoFacts, type LengthUnit, type TempUnit, type WeightUnit } from '@spot/kernel/cargo';
import { CHILLED, CONTROLLED, DG_WORD, FROZEN, STACK_WORD } from './cargo-facts.ts';
import { numberAppears, squash } from './ground.ts';

/**
 * CARGO FACTS BY THE MODEL (round 3.3, the owner's order; decision 49). The enquiry reader's schema asks for the five facts (piece size, piece weight, stackable, dangerous goods, temperature), each with
 * the customer's sentence copied verbatim. Nothing the model says is kept unless the CODE finds (1) the sentence in the mail and (2) the value in that sentence. What passes is only the model's reading:
 * it is never shown on its own; cargo-merge.ts sets it beside the rules (cargo-facts.ts) and shows a fact only where both agree. Arithmetic only, no advice, nothing about price.
 */

const sentence = { type: 'string', description: 'the one sentence or line of the email that states it, copied exactly as written; empty when not stated' };
const num = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, description: string) => ({ type: 'object', description, properties, required: Object.keys(properties), additionalProperties: false });

/** The five facts in the enquiry schema. Plain fields (the API refuses many optional ones): 0, "" or "not_stated" mean the customer did not state it. */
export const CARGO_MODEL_PROPERTIES = {
  piece_size: obj({
    length: num('the longest side of ONE piece as written; 0 when not stated'), width: num('its width as written; 0 when not stated'), height: num('its height as written; 0 when not stated'),
    unit: { type: 'string', enum: ['mm', 'cm', 'm', 'in', 'ft', 'none'], description: 'the length unit written with the size; none when not stated' }, sentence,
  }, 'the size of one piece, only when the customer states it'),
  piece_weight: obj({
    value: num('the weight of ONE piece (each, per piece, the heaviest piece) as written; 0 when not stated. A total weight of the shipment is not a piece weight'),
    unit: { type: 'string', enum: ['kg', 't', 'lb', 'none'], description: 'the weight unit written; none when not stated' }, sentence,
  }, 'the weight of one piece, only when the customer states it'),
  stackable: obj({ value: { type: 'string', enum: ['yes', 'no', 'not_stated'], description: 'yes when the customer says the cargo can be stacked, no when it must not be stacked' }, sentence }, 'whether the pieces can be stacked'),
  dangerous_goods: obj({
    value: { type: 'string', enum: ['yes', 'no', 'not_stated'], description: 'yes when the customer says the cargo is dangerous or hazardous goods (or gives a UN number or a DG class); no when the customer says it is not' },
    un_numbers: { type: 'array', items: { type: 'string' }, description: 'each UN number written, four digits (1263); empty when none' },
    classes: { type: 'array', items: { type: 'string' }, description: 'each dangerous goods class written (3, 8, 2.1); empty when none' }, sentence,
  }, 'dangerous goods, only when the customer states it'),
  temperature: obj({
    mode: { type: 'string', enum: ['range', 'controlled', 'chilled', 'frozen', 'not_stated'], description: 'range when a temperature figure is given; otherwise the word the customer uses' },
    min: { type: 'string', description: 'the lowest temperature written, as a number (for example "2" or "-18"); empty when not stated' },
    max: { type: 'string', description: 'the highest temperature written, as a number; empty when not stated' },
    unit: { type: 'string', enum: ['C', 'F', 'none'], description: 'the temperature unit written; none when not stated' }, sentence,
  }, 'the temperature the cargo must be kept at, only when the customer states it'),
} as const;
export const CARGO_MODEL_KEYS = Object.keys(CARGO_MODEL_PROPERTIES) as Array<keyof typeof CARGO_MODEL_PROPERTIES>;

const S = z.string().max(600);
export const CargoModelZ = z.object({
  piece_size: z.object({ length: z.number().min(0).max(1e6), width: z.number().min(0).max(1e6), height: z.number().min(0).max(1e6), unit: z.enum(['mm', 'cm', 'm', 'in', 'ft', 'none']), sentence: S }),
  piece_weight: z.object({ value: z.number().min(0).max(1e9), unit: z.enum(['kg', 't', 'lb', 'none']), sentence: S }),
  stackable: z.object({ value: z.enum(['yes', 'no', 'not_stated']), sentence: S }),
  dangerous_goods: z.object({ value: z.enum(['yes', 'no', 'not_stated']), un_numbers: z.array(z.string().max(20)).max(20), classes: z.array(z.string().max(10)).max(20), sentence: S }),
  temperature: z.object({ mode: z.enum(['range', 'controlled', 'chilled', 'frozen', 'not_stated']), min: z.string().max(20), max: z.string().max(20), unit: z.enum(['C', 'F', 'none']), sentence: S }),
});
export type ModelCargo = z.infer<typeof CargoModelZ>;

/** The sentence is in the mail: the same comparison as every other model value (squash: case, accents, punctuation and Arabic digits ignored, words whole and in order). At least three characters. */
export function sentenceInMail(s: string | null | undefined, mail: string): boolean {
  const v = squash(s ?? '');
  return v.length >= 3 && ` ${squash(mail)} `.includes(` ${v} `);
}
/** The figure is written in the sentence (signs are not compared: a minus is checked by the rules' cross-check). */
const inSentence = (n: number, s: string): boolean => numberAppears(Math.abs(n), s, [1]);
const NEGATION = /\b(?:no|not|non|never|cannot|can'?t|don'?t|do\s+not|must\s+not|un-?stackable)\b|لا|غير|بدون/i;
const tempNumber = (t: string): number | null => {
  const x = t.trim().replace(/^\+/, '').replace('−', '-').replace(/^minus\s+/i, '-');
  if (!/^-?\d{1,3}(?:\.\d+)?$/.test(x)) return null;
  const v = Number(x);
  return Math.abs(v) <= 80 ? v : null;
};

/**
 * The model's five facts, kept only where its sentence is in the mail and its value is in that sentence. `mail` is the text the rules read (subject and the customer's own words).
 * A fact that fails either check is dropped whole (never corrected, never half kept). Returns the model's readings, each `how: 'read_by_model'`.
 */
export function groundModelCargo(m: ModelCargo, mail: string): CargoFacts {
  const out: CargoFacts = {};
  const ok = (s: string) => sentenceInMail(s, mail);
  const sz = m.piece_size;
  if (sz.length > 0 && sz.unit !== 'none' && ok(sz.sentence) && [sz.length, sz.width, sz.height].every((v) => v === 0 || inSentence(v, sz.sentence))) {
    out.piece_size = { value: { length: sz.length, width: sz.width > 0 ? sz.width : null, height: sz.height > 0 ? sz.height : null }, unit: sz.unit as LengthUnit, evidence: clipEvidence(sz.sentence), how: 'read_by_model' };
  }
  const wt = m.piece_weight;
  if (wt.value > 0 && wt.unit !== 'none' && ok(wt.sentence) && inSentence(wt.value, wt.sentence)) out.piece_weight = { value: wt.value, unit: wt.unit as WeightUnit, evidence: clipEvidence(wt.sentence), how: 'read_by_model' };
  const st = m.stackable;
  if (st.value !== 'not_stated' && ok(st.sentence) && STACK_WORD.test(st.sentence) && (st.value === 'yes' || NEGATION.test(st.sentence))) out.stackable = { value: st.value === 'yes', unit: null, evidence: clipEvidence(st.sentence), how: 'read_by_model' };
  const dg = m.dangerous_goods;
  if (dg.value === 'yes' && ok(dg.sentence)) {
    const un = [...new Set(dg.un_numbers.map((u) => u.replace(/^\s*UN\s*/i, '').trim()))];
    const classes = [...new Set(dg.classes.map((c) => c.replace(/^\s*(?:class|imo|imdg)\s*/i, '').trim()))];
    const unOk = un.every((u) => /^\d{4}$/.test(u) && new RegExp(`(?<!\\d)${u}(?!\\d)`).test(dg.sentence));
    const clOk = classes.every((c) => /^[1-9](?:\.\d)?$/.test(c) && inSentence(Number(c), dg.sentence));
    if (unOk && clOk && (un.length > 0 || classes.length > 0 || DG_WORD.test(dg.sentence))) out.dangerous_goods = { value: { un: un.slice(0, 10), classes: classes.slice(0, 10) }, unit: null, evidence: clipEvidence(dg.sentence), how: 'read_by_model' };
  }
  const tp = m.temperature;
  if (tp.mode !== 'not_stated' && ok(tp.sentence)) {
    const lo = tp.min ? tempNumber(tp.min) : null, hi = tp.max ? tempNumber(tp.max) : null;
    const badFigure = (tp.min && lo == null) || (tp.max && hi == null);
    const figures = [lo, hi].filter((v): v is number => v != null);
    const unit: TempUnit | null = figures.length ? (tp.unit === 'F' ? 'F' : 'C') : null;
    const word = tp.mode === 'frozen' ? FROZEN : tp.mode === 'chilled' ? CHILLED : tp.mode === 'controlled' ? CONTROLLED : null;
    const grounded = figures.length ? figures.every((v) => inSentence(v, tp.sentence)) : !!word && word.test(tp.sentence);
    if (!badFigure && grounded) {
      const min = lo != null && hi != null ? Math.min(lo, hi) : lo ?? hi, max = lo != null && hi != null ? Math.max(lo, hi) : hi ?? lo;
      out.temperature = { value: { min, max, mode: figures.length ? 'range' : tp.mode }, unit, evidence: clipEvidence(tp.sentence), how: 'read_by_model' };
    }
  }
  return out;
}
