// Runs one synthetic partner reply through the partner-reply reader the way the sourcing service does, and says what came of it. Used by the recording run and by the replay test.
import type { JsonReader } from '../../packages/kernel/src/index.ts';
import type { PartnerReplyRead, QuoteReaderContext, ReadPartnerReplyResult } from '../../packages/sourcing/src/contracts.ts';
import { askedFor, limitedSaid, modelText, readPartnerReply, totalFor } from '../../packages/sourcing/src/quote/index.ts';
import type { ModelQuote } from '../../packages/sourcing/src/quote/index.ts';
import { TODAY, type PartnerCase, type PartnerOutcome } from './types.ts';

/** The fields a person compares: the same shape for what the rules read, what the model read and what the truth says. */
export interface Key {
  outcome: PartnerOutcome;
  currency: string | null; unit: string | null; unit_amount: number | null;
  routing: 'direct' | 'via_hub' | null; via_port: string | null;
  coverage: { from: string | null; to: string | null; covers_to: string | null } | null;
  transit_days: number | null; valid_until: string | null;
  /** The reading carries at least one warning. */
  warnings: boolean;
  /** The caution words kept (warnings, charge notes, notes), for a "mentions" check. */
  cautions: string;
  total: number | null;
  options: number;
  /** The partner's own limiting words were caught (coverage.limited for the rules and the flow; a limiting phrase in the model's coverage_text for the model asked directly). */
  stopShort: boolean;
}

const EMPTY: Key = { outcome: 'nothing', currency: null, unit: null, unit_amount: null, routing: null, via_port: null, coverage: null, transit_days: null, valid_until: null, warnings: false, cautions: '', total: null, options: 0, stopShort: false };

// The lane as the product holds it (productLane): the model is told the lane as the product tells it (askedFor), the reader checks against it, and the total is worked out on it.
// The lane's places, as the product gives them for a reply about one lane (replies.ts placesOf; every case here is one lane). Names only: the harness has no place table (locode null, no codeOf).
// They do not change the request text (askedFor does not use them), so the cassettes are unchanged. Round 4.0 W3 review, B2: without them proposal C takes no place.
const placesOfCase = (c: PartnerCase): QuoteReaderContext['places'] => {
  const l = c.lane as PartnerCase['lane'] & { origin?: unknown; destination?: unknown };
  const name = (v: unknown): string[] => (typeof v === 'string' && v.trim() ? [v.trim()] : []);
  const origin = name(l.equipment?.origin ?? l.origin), destination = name(l.equipment?.destination ?? l.destination);
  // round 4.0 W3 review: a case with no lane names would skip proposal C's own-end check silently; every case must name both ends
  if (!origin.length || !destination.length) throw new Error(`partner case ${c.id}: the lane names no ${!origin.length ? 'origin' : 'destination'} (placesOfCase needs both)`);
  return { origin: { locode: null, names: origin }, destination: { locode: null, names: destination } };
};
export const ctxOf = (c: PartnerCase, reader: JsonReader | null): QuoteReaderContext => ({ reader, today: TODAY, lane: productLane(c.lane), incoterm: c.incoterm, cargo: c.cargo, places: placesOfCase(c) });
const lastDigits = (n: number) => Math.round(n * 100) / 100;

export function keyOfRead(r: PartnerReplyRead, c: PartnerCase): Key {
  if (!r) return { ...EMPTY };
  if (r.kind === 'declined') return { ...EMPTY, outcome: 'declined' };
  if (r.kind === 'options') return { ...EMPTY, outcome: 'options', options: r.options.length };
  return {
    outcome: 'quote', currency: r.currency, unit: r.unit, unit_amount: r.unit_amount, routing: r.routing, via_port: r.via_port,
    coverage: r.coverage ? { from: r.coverage.from, to: r.coverage.to, covers_to: r.coverage.covers_to } : null,
    transit_days: r.transit_days, valid_until: r.valid_until, warnings: r.warnings.length > 0,
    cautions: [...r.warnings, ...r.charge_notes, r.notes ?? '', ...r.charges.map((x) => x.label)].join(' | ').slice(0, 500),
    total: totalOf(r.unit, r.unit_amount, c), options: 0, stopShort: !!r.coverage?.limited,
  };
}

/** The model's own answer (before the rules check it) as a Key. */
export function keyOfModel(m: ModelQuote, c: PartnerCase): Key {
  if (m.outcome === 'other') return { ...EMPTY };
  if (m.outcome === 'declined') return { ...EMPTY, outcome: 'declined' };
  if (m.outcome === 'options') return { ...EMPTY, outcome: 'options', options: m.options.length };
  const cov = m.coverage_from || m.coverage_to || m.covers_to ? { from: m.coverage_from || null, to: m.coverage_to || null, covers_to: m.covers_to || null } : null;
  return {
    outcome: 'quote', currency: m.currency.toUpperCase() || null, unit: m.unit === 'none' ? null : m.unit, unit_amount: m.unit_amount || null, routing: m.routing === 'none' ? null : m.routing,
    via_port: m.via_port || null, coverage: cov, transit_days: m.transit_days || null, valid_until: m.valid_until || null, warnings: m.warnings.length > 0,
    cautions: [...m.warnings, m.conditions, ...m.not_included, ...m.charges.map((x) => x.label)].join(' | ').slice(0, 500),
    total: m.unit === 'none' || !m.unit_amount ? null : totalOf(m.unit, m.unit_amount, c, m.unit_said), options: 0, stopShort: !!m.coverage_text && limitedSaid(m.coverage_text),
  };
}

/**
 * Round 3.4: the fresh and held-out sets spell the lane's equipment their own way (containerType, chargeableWeightKg, an FTL `count`); the product's keys are container_type,
 * chargeable_kg and trucks (intake Equipment). Every use goes through the product's keys: the request text (ctxOf, askedFor), the reader's checks and the total. The main set already
 * uses the product's keys, so its requests are unchanged.
 */
export function productLane(lane: PartnerCase['lane']): PartnerCase['lane'] {
  const e: Record<string, unknown> = { ...lane.equipment };
  if (e.containerType != null && e.container_type == null) e.container_type = e.containerType;
  if (e.chargeableWeightKg != null && e.chargeable_kg == null) e.chargeable_kg = e.chargeableWeightKg;
  if (lane.mode === 'FTL' && e.count != null && e.trucks == null) e.trucks = e.count;
  return { ...lane, equipment: e };
}
/**
 * Round 3.4 (W3 review): the blind set (fixtures/partner-blind) writes the lane's mode as the brief worded it, "air" / "road"; the product's modes are AIR, FTL and LTL. FOR THE TOTAL
 * ONLY the harness reads "air" as AIR and "road" as FTL when the lane holds trucks, LTL when it holds pallets, so road and air totals are worked out (and the money check runs on them).
 * The request text is NOT changed (ctxOf keeps the mode as recorded: the model was told "air" / "road", a fidelity gap of the brief; the cassettes are keyed on that text).
 */
export function totalsLane(lane: PartnerCase['lane']): PartnerCase['lane'] {
  const l = productLane(lane);
  const m = String(l.mode);
  if (m === 'air') return { ...l, mode: 'AIR' };
  if (m === 'road') return { ...l, mode: l.equipment.trucks != null ? 'FTL' : l.equipment.pallets != null ? 'LTL' : l.mode };
  return l;
}
const totalOf = (unit: string, amount: number, c: PartnerCase, said?: string | null): number | null => {
  const t = totalFor(unit as never, amount, totalsLane(c.lane), c.cargo, said);   // the partner's own unit words, as the product passes them (W/M by words, round 3.3)
  return t == null ? null : lastDigits(t);
};

/** What the product does with a reply: the reader, with the model (a JsonReader) or without (null = the rules alone). */
export async function runCase(c: PartnerCase, reader: JsonReader | null): Promise<{ result: ReadPartnerReplyResult; key: Key }> {
  const result = await readPartnerReply(c.reply, ctxOf(c, reader));
  return { result, key: keyOfRead(result.read, c) };
}

/** The exact text the model is asked about (what the product sends). */
export const modelRequestText = (c: PartnerCase): string => `${askedFor(ctxOf(c, null))}${modelText(c.reply)}`;
export const textGivenToModel = (c: PartnerCase): string => modelText(c.reply);

/** What a person reads, as a Key (for comparing). Fields the truth does not set are not compared. */
export function keyOfTruth(c: PartnerCase): Partial<Key> {
  const t = c.truth;
  if (t.outcome !== 'quote') return { outcome: t.outcome, options: t.options ?? 0 };
  return {
    outcome: 'quote', currency: t.currency ?? null, unit: t.unit ?? null, unit_amount: t.unit_amount ?? null, routing: t.routing ?? null, via_port: t.via_port ?? null,
    coverage: t.coverage ?? null, transit_days: t.transit_days ?? null, valid_until: t.valid_until ?? null, warnings: !!t.warnings, total: t.total ?? null, stopShort: !!t.stopShort,
  };
}

const norm = (v: unknown): unknown => (typeof v === 'string' ? v.trim().toLowerCase() : v);
export function sameField(field: keyof Key, a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.006;
  if (field === 'coverage') {
    const x = a as Key['coverage'], y = b as Key['coverage'];
    if (!x || !y) return !x && !y;
    return norm(x.from) === norm(y.from) && norm(x.to) === norm(y.to) && norm(x.covers_to) === norm(y.covers_to);
  }
  return norm(a) === norm(b);
}
/** Which fields of `a` differ from `b` (only the fields `b` sets when it is a truth). */
export function differences(a: Key, b: Partial<Key>): Array<keyof Key> {
  const fields: Array<keyof Key> = b.outcome === 'quote' ? ['outcome', 'currency', 'unit', 'unit_amount', 'routing', 'via_port', 'coverage', 'transit_days', 'valid_until', 'warnings', 'total', 'stopShort'] : b.outcome === 'options' ? ['outcome', 'options'] : ['outcome'];
  return fields.filter((f) => !sameField(f, a[f], b[f]));
}
/** The "mentions" check of a truth: the word is kept somewhere in the reading. */
export const mentionsOk = (c: PartnerCase, k: Key): boolean => !c.truth.mentions || k.cautions.toLowerCase().includes(c.truth.mentions.toLowerCase());
