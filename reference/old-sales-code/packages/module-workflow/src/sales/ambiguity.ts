import type { JobInput } from '../jobs.ts';
import type { Place, PortIndex } from './ports.ts';
import { parseLooseDate } from './text.ts';

/**
 * What could mean two things in a customer's mail, and what to do about it. Two outcomes, chosen by what it would cost to be wrong:
 *   - a QUESTION, for what decides what the partners price: the route (a place that names several ports, "Doha"), the equipment (FCL or
 *     LCL, the container) and whatever the reader itself is unsure of there. The value is left blank and the customer is asked, with the
 *     choices. The rate requests wait.
 *   - an ASSUMPTION, for the rest (a numeric date, "tons"): the likelier reading for the company's country is taken (day/month and metric
 *     tons in the Gulf), it is written on the job, STATED in the reply to the customer ("we have taken this as …") and corrected the moment
 *     they say otherwise. Nothing is guessed silently and nothing waits on it.
 */

export interface Ambiguity { field: string; said: string; options: Array<{ value: string; label: string }>; note?: string }
/** A reading we took. `taken` is what the job holds; `alternatives` are the other readings. */
export interface Assumption { field: string; said: string; taken: { value: string; label: string }; alternatives: Array<{ value: string; label: string }>; note?: string }

export const FIELD_LABEL: Record<string, string> = {
  origin_port: 'port of loading', destination_port: 'port of discharge', origin_country: 'origin country', destination_country: 'destination country', mode: 'FCL or LCL',
  commodity: 'cargo', container_type: 'container type', container_count: 'number of containers', weight_kg: 'weight', volume_cbm: 'volume', incoterm: 'Incoterm',
  ready_date: 'cargo ready date', required_by: 'date needed at destination',
  consignee_name: 'consignee', notify_party: 'notify party', shipper_name: 'shipper', vgm_kg: 'VGM',
};

/** What decides the partners' price: while any of these is in doubt, no rate request goes out. */
export const ROUTE_FIELDS = ['origin_country', 'destination_country', 'origin_port', 'destination_port', 'mode'] as const;
export const EQUIPMENT_FIELDS = ['mode', 'container_type', 'container_count', 'volume_cbm'] as const;
const BLOCKING_FIELDS: readonly string[] = [...ROUTE_FIELDS, ...EQUIPMENT_FIELDS];

const portLabel = (p: Place) => `${p.port ?? p.code} (${p.code})`;

/** A port the customer named only by a city or area that more than one port in our table answers to ("Doha"). */
function placeAmbiguity(field: 'origin_port' | 'destination_port', said: string | null | undefined, ports: PortIndex, mode?: string | null): Ambiguity | null {
  const first = (said ?? '').split(',')[0]?.trim();
  if (!first) return null;
  // By air or road a place is a city or an airport, not a seaport: a name the table gives to exactly one place ("Doha") is that place, not a question.
  if ((mode === 'AIR' || mode === 'FTL' || mode === 'LTL') && ports.resolve(first)?.port) return null;
  const hits = ports.candidates(first);
  if (hits.length < 2) return null;
  return { field, said: first, options: hits.map((p) => ({ value: p.port ?? p.code ?? '', label: portLabel(p) })).sort((a, b) => a.label.localeCompare(b.label)), note: `“${first}” could be more than one port` };
}

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const nice = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTH[m! - 1]} ${y}`; };

/** The conventions of the company's country: where numeric dates are month-first and "tons" are short tons. Everywhere else: day/month, metric. */
export function conventionsFor(country: string) {
  const c = country.trim().toUpperCase();
  return { monthFirst: c === 'US' || c === 'PH', shortTons: c === 'US' };
}

const NUMERIC_DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/g;

/** "03/04/2026": 3 April or 4 March? The country's usual reading is taken, stated, and the other kept as the alternative. */
function dateAssumptions(text: string, e: JobInput, monthFirst: boolean): Assumption[] {
  const out: Assumption[] = [];
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12 || b > 12 || a === b || a < 1 || b < 1) continue;
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const iso = (mo: number, d: number) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dmy = iso(b, a);
    const mdy = iso(a, b);
    for (const field of ['ready_date', 'required_by'] as const) {
      const v = e[field];
      if (v && (v === dmy || v === mdy) && !out.some((x) => x.field === field)) {
        const [taken, other] = monthFirst ? [mdy, dmy] : [dmy, mdy];
        (e as Record<string, unknown>)[field] = taken;
        out.push({ field, said: m[0], taken: { value: taken, label: nice(taken) }, alternatives: [{ value: other, label: nice(other) }], note: `“${m[0]}” read as ${monthFirst ? 'month/day' : 'day/month'}` });
      }
    }
  }
  return out;
}

const TONS = /(\d[\d,.]*)\s*tons?\b(?!\s*ne)/gi;

/** "5 tons": metric (5,000 kg) or US short (4,536 kg). Taken as metric except in the US; stated; the other kept. */
function tonAssumption(text: string, e: JobInput, shortTons: boolean): Assumption | null {
  for (const m of text.matchAll(TONS)) {
    if (/metric\s*$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0))) continue;
    const n = Number(m[1]!.replace(/,/g, ''));
    if (!n || !e.weight_kg) continue;
    const metric = Math.round(n * 1000);
    const us = Math.round(n * 907.185);
    if (Math.abs(e.weight_kg - metric) / metric < 0.01 || Math.abs(e.weight_kg - us) / us < 0.01) {
      const M = { value: String(metric), label: `${metric.toLocaleString('en-US')} kg (metric tonnes)` };
      const U = { value: String(us), label: `${us.toLocaleString('en-US')} kg (US tons)` };
      const [taken, other] = shortTons ? [U, M] : [M, U];
      e.weight_kg = Number(taken.value);
      return { field: 'weight_kg', said: m[0], taken, alternatives: [other], note: `“${m[0]}” taken as ${shortTons ? 'US tons' : 'metric tonnes'}` };
    }
  }
  return null;
}

export interface Doubts { questions: Ambiguity[]; assumptions: Assumption[] }

/**
 * Everything in doubt in what was read. Questions blank their value (never guessed); assumptions keep the likelier reading, in `e`.
 * `unsure` are fields the model itself marked: a question when they decide the price, an assumption (kept as stated, to check) when not.
 */
export function findAmbiguities(text: string, e: JobInput, ports: PortIndex, said: { origin?: string | null; destination?: string | null } = {}, unsure: string[] = [], country = 'QA'): Doubts {
  const questions: Ambiguity[] = [];
  const assumptions: Assumption[] = [];
  const ask = (a: Ambiguity | null) => { if (a && !questions.some((x) => x.field === a.field)) questions.push(a); };
  ask(placeAmbiguity('origin_port', said.origin ?? e.origin_port, ports, e.mode));
  ask(placeAmbiguity('destination_port', said.destination ?? e.destination_port, ports, e.mode));
  if (e.mode === 'LCL' && e.container_count) ask({ field: 'mode', said: 'LCL with containers', options: [{ value: 'FCL', label: 'Full container (FCL)' }, { value: 'LCL', label: 'Part container (LCL)' }], note: 'It names containers but says LCL' });
  const conv = conventionsFor(country);
  assumptions.push(...dateAssumptions(text, e, conv.monthFirst));
  const ton = tonAssumption(text, e, conv.shortTons);
  if (ton) assumptions.push(ton);
  for (const f of unsure) {
    const v = (e as Record<string, unknown>)[f];
    if (!(f in FIELD_LABEL) || v == null || questions.some((q) => q.field === f) || assumptions.some((a) => a.field === f)) continue;
    if (BLOCKING_FIELDS.includes(f)) ask({ field: f, said: String(v), options: [], note: 'not sure what was meant' });
    else assumptions.push({ field: f, said: String(v), taken: { value: String(v), label: String(v) }, alternatives: [], note: 'read from the mail, not certain' });
  }
  for (const q of questions) delete (e as Record<string, unknown>)[q.field];
  return { questions, assumptions };
}

export interface Missing { field: string; label: string; question: string; blocking: boolean }

/**
 * What Sales still needs to quote. `blocking` ones (the route and the equipment: FCL or LCL, the container, the size of an LCL load) stop the rate
 * requests, because the partners cannot price without them; the rest are asked for in the same reply but do not hold the job.
 */
export function missingFor(j: JobInput, doubtful: string[] = []): Missing[] {
  const out: Missing[] = [];
  const need = (field: string, label: string, question: string, blocking: boolean) => { if (!doubtful.includes(field)) out.push({ field, label, question, blocking }); };
  if (!j.origin_country) need('origin_country', 'where it ships from', 'Which country and port or city will the cargo ship from?', true);
  if (!j.destination_country) need('destination_country', 'where it ships to', 'Which country and port or city should it be delivered to?', true);
  if (!j.mode) need('mode', 'FCL or LCL', 'Is it a full container (FCL) or a part load (LCL)?', true);
  if (j.origin_country && !j.origin_port) need('origin_port', 'port of loading', 'Which port or city will the cargo ship from?', false);
  if (j.destination_country && !j.destination_port) need('destination_port', 'port of discharge', 'Which port or city should it be delivered to?', false);
  if (j.mode === 'FCL' && !(j.container_type && j.container_count)) need('container_type', 'container size and number', 'Which container size (for example 20GP, 40HC) and how many?', true);
  if (j.mode === 'LCL' && !(j.volume_cbm || j.weight_kg)) need('volume_cbm', 'weight and volume', 'What is the total volume (cbm) and weight (kg)?', true);
  // Air is charged on the chargeable weight (the greater of actual and volumetric): a weight or a volume is needed, both are better. A part-load truck is charged per kg, pallet or CBM.
  if ((j.mode === 'AIR' || j.mode === 'LTL') && !(j.volume_cbm || j.weight_kg || (j.mode === 'LTL' && j.pallet_count))) need('weight_kg', 'weight and volume', j.mode === 'AIR' ? 'What is the total weight (kg) and volume (cbm) of the cargo?' : 'What is the weight (kg), the number of pallets or the volume (cbm)?', true);
  if (j.mode === 'AIR' && (j.volume_cbm || j.weight_kg) && !(j.volume_cbm && j.weight_kg)) need(j.volume_cbm ? 'weight_kg' : 'volume_cbm', j.volume_cbm ? 'weight' : 'volume', j.volume_cbm ? 'What is the actual weight (kg)? The chargeable weight is the greater of the actual and the volumetric weight.' : 'What is the volume (cbm)? The chargeable weight is the greater of the actual and the volumetric weight.', false);
  if (j.mode === 'LCL' && (j.volume_cbm || j.weight_kg) && !(j.volume_cbm && j.weight_kg)) need(j.volume_cbm ? 'weight_kg' : 'volume_cbm', j.volume_cbm ? 'weight' : 'volume', j.volume_cbm ? 'What is the total weight (kg)?' : 'What is the total volume (cbm)?', false);
  if (!j.commodity) need('commodity', 'the cargo', 'What is the cargo?', false);
  if (!j.mode && !j.weight_kg && !j.container_type) need('weight_kg', 'size of the shipment', 'What is the size of the shipment (containers, or weight and volume)?', false);
  if (!j.ready_date) need('ready_date', 'when the cargo is ready', 'When will the cargo be ready for pick-up?', false);
  if (!j.incoterm) need('incoterm', 'the Incoterm', 'Which Incoterm applies (for example FOB, CIF, EXW)?', false);
  return out;
}

export const blocks = (missing: Missing[], amb: Ambiguity[]) => missing.some((m) => m.blocking) || amb.some((a) => BLOCKING_FIELDS.includes(a.field));
export { parseLooseDate };
