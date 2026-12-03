import type { Assumption, Equipment, Mode, Question, ReadPlace } from './types.ts';

/**
 * What could mean two things in a customer's mail, and what to do about it. Two outcomes, chosen by what it would cost to be wrong:
 *   - a QUESTION, for what decides what the partners price: a place that names several ports, the equipment, the mode. The value is left
 *     blank and the customer is asked, with the choices. Partner requests wait.
 *   - an ASSUMPTION, for the rest (a numeric date, "tons"): the likelier reading for the company's country is taken (day/month and metric
 *     tons everywhere except the US and, for dates, the Philippines), stated, and corrected the moment the customer says otherwise.
 * Ported from the old ambiguity.ts; re-keyed to one lane with five modes.
 */

/** The conventions of the company's country: where numeric dates are month-first and "tons" are short tons. Everywhere else: day/month, metric. */
export function conventionsFor(country: string) {
  const c = country.trim().toUpperCase();
  return { monthFirst: c === 'US' || c === 'PH', shortTons: c === 'US' };
}

export const FIELD_LABEL: Record<string, string> = {
  origin: 'where it ships from', destination: 'where it ships to', mode: 'the mode (FCL, LCL, air, FTL or LTL)', container_type: 'container type', count: 'number of containers',
  cbm: 'volume', kg: 'weight', pieces: 'pieces', chargeable_kg: 'chargeable weight', trucks: 'number of trucks', truck_type: 'truck type', pallets: 'pallets',
  goods: 'the cargo', incoterm: 'the Incoterm', ready_date: 'when the cargo is ready', needed_by: 'date needed at destination', weight_kg: 'weight', volume_cbm: 'volume',
};

/** What decides the partners' price: while any of these is in doubt, no partner request goes out. */
export const BLOCKING_FIELDS: readonly string[] = ['origin', 'destination', 'mode', 'container_type', 'count', 'cbm', 'kg', 'pieces', 'trucks', 'pallets', 'weight_kg', 'volume_cbm'];

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const nice = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTH[m! - 1]} ${y}`; };

const NUMERIC_DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/g;

export interface DateFacts { readyDate?: string | null; neededBy?: string | null }

/** "03/04/2026": 3 April or 4 March? The country's usual reading is taken, stated, and the other kept as the alternative. Changes `facts` in place. */
export function dateAssumptions(text: string, facts: DateFacts, monthFirst: boolean): Assumption[] {
  const out: Assumption[] = [];
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12 || b > 12 || a === b || a < 1 || b < 1) continue;
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const iso = (mo: number, d: number) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dmy = iso(b, a);
    const mdy = iso(a, b);
    for (const [field, key] of [['ready_date', 'readyDate'], ['needed_by', 'neededBy']] as const) {
      const v = facts[key];
      if (v && (v === dmy || v === mdy) && !out.some((x) => x.field === field)) {
        const [taken, other] = monthFirst ? [mdy, dmy] : [dmy, mdy];
        facts[key] = taken;
        const note = `“${m[0]}” read as ${monthFirst ? 'month/day' : 'day/month'}`;
        out.push({ field, said: m[0], text: `${note}: ${nice(taken)}`, taken: { value: taken, label: nice(taken) }, alternatives: [{ value: other, label: nice(other) }], note });
      }
    }
  }
  return out;
}

const TONS = /(\d[\d,.]*)\s*tons?\b(?!\s*ne)/gi;

/** "5 tons": metric (5,000 kg) or US short (4,536 kg). Taken as metric except in the US; stated; the other kept. Changes `facts.weightKg` in place. */
export function tonAssumption(text: string, facts: { weightKg?: number | null }, shortTons: boolean): Assumption | null {
  for (const m of text.matchAll(TONS)) {
    if (/metric\s*$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0))) continue;
    const n = Number(m[1]!.replace(/,/g, ''));
    if (!n || !facts.weightKg) continue;
    const metric = Math.round(n * 1000);
    const us = Math.round(n * 907.185);
    if (Math.abs(facts.weightKg - metric) / metric < 0.01 || Math.abs(facts.weightKg - us) / us < 0.01) {
      const M = { value: String(metric), label: `${metric.toLocaleString('en-US')} kg (metric tonnes)` };
      const U = { value: String(us), label: `${us.toLocaleString('en-US')} kg (US tons)` };
      const [taken, other] = shortTons ? [U, M] : [M, U];
      facts.weightKg = Number(taken.value);
      const note = `“${m[0]}” taken as ${shortTons ? 'US tons' : 'metric tonnes'}`;
      return { field: 'weight_kg', said: m[0], text: `${note}: ${taken.label}`, taken, alternatives: [other], note };
    }
  }
  return null;
}

/** A place that names several ports ("Doha port" is Doha or Hamad Port): a question with the choices. An unknown name is not a question: a person confirms it. */
export function placeQuestion(field: 'origin' | 'destination', p: ReadPlace): Question | null {
  if (p.status !== 'uncertain' || p.reason !== 'ambiguous') return null;
  const options = p.suggestions.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` })).sort((a, b) => a.label.localeCompare(b.label));
  return { field, said: p.text, text: `“${p.text}” could be more than one place. Which one?`, options, note: `“${p.text}” could be more than one place` };
}

/** What the customer's own words contradict: LCL with containers. Asked, not picked. */
export function modeContradiction(mode: Mode | null | undefined, hasContainers: boolean): Question | null {
  if (mode !== 'LCL' || !hasContainers) return null;
  return { field: 'mode', said: 'LCL with containers', text: 'It names containers but says LCL. Is it a full container or a part load?', options: [{ value: 'FCL', label: 'Full container (FCL)' }, { value: 'LCL', label: 'Part container (LCL)' }], note: 'It names containers but says LCL' };
}

export const MODE_OPTIONS = [{ value: 'FCL', label: 'Full container (FCL)' }, { value: 'LCL', label: 'Part container (LCL)' }, { value: 'AIR', label: 'Air freight' }, { value: 'FTL', label: 'Full truck (FTL)' }, { value: 'LTL', label: 'Part truck load (LTL)' }];

export interface Missing { field: string; label: string; question: string; blocking: boolean }

/** What the mode's lane and cargo facts hold, for deciding what is still needed. */
export interface LaneFacts {
  mode?: Mode | null;
  origin?: { status: string } | null;
  destination?: { status: string } | null;
  equipment?: Equipment;
  goods?: string | null;
  weightKg?: number | null;
  volumeCbm?: number | null;
  readyDate?: string | null;
  incoterm?: string | null;
}

/**
 * What is still needed to quote, by mode. `blocking` ones (the places, the mode and the mode's equipment) stop partner requests, because partners
 * cannot price without them; the rest (goods, dates, Incoterm, the other half of a weight and volume) are asked in the same reply but do not hold the RFQ.
 * `doubtful` are fields already asked about as questions: not listed twice.
 */
export function missingFor(j: LaneFacts, doubtful: string[] = []): Missing[] {
  const out: Missing[] = [];
  const need = (field: string, label: string, question: string, blocking: boolean) => { if (!doubtful.includes(field)) out.push({ field, label, question, blocking }); };
  const eq = j.equipment ?? {};
  const kg = eq.kg ?? j.weightKg ?? null, cbm = eq.cbm ?? j.volumeCbm ?? null;
  if (!j.origin || j.origin.status === 'empty') need('origin', 'where it ships from', 'Which country and port, airport or city will the cargo ship from?', true);
  if (!j.destination || j.destination.status === 'empty') need('destination', 'where it ships to', 'Which country and port, airport or city should it be delivered to?', true);
  if (!j.mode) need('mode', 'the mode', 'Is it a full container (FCL), a part container (LCL), air freight, a full truck (FTL) or a part truck load (LTL)?', true);
  switch (j.mode) {
    case 'FCL':
      if (!eq.container_type) need('container_type', 'container type', 'Which container type (for example 20GP, 40GP, 40HC)?', true);
      if (!eq.count) need('count', 'number of containers', 'How many containers?', true);
      break;
    case 'LCL':
      if (!cbm && !kg) need('cbm', 'weight and volume', 'What is the total volume (cbm) and weight (kg)?', true);
      else if (!cbm || !kg) need(cbm ? 'kg' : 'cbm', cbm ? 'weight' : 'volume', cbm ? 'What is the total weight (kg)?' : 'What is the total volume (cbm)?', false);
      break;
    case 'AIR':
      // Air is charged on the chargeable weight (the greater of actual and volumetric): a weight, a volume or the pieces are needed, weight and volume both are better.
      if (!cbm && !kg && !eq.pieces && !eq.chargeable_kg) need('kg', 'weight and volume', 'What is the total weight (kg) and volume (cbm) of the cargo?', true);
      else if (!eq.chargeable_kg && (!cbm || !kg)) need(cbm ? 'kg' : 'cbm', cbm ? 'weight' : 'volume', cbm ? 'What is the actual weight (kg)? The chargeable weight is the greater of the actual and the volumetric weight.' : 'What is the volume (cbm)? The chargeable weight is the greater of the actual and the volumetric weight.', false);
      break;
    case 'FTL':
      if (!eq.trucks) need('trucks', 'number of trucks', 'How many trucks, and which type (for example tautliner, flatbed, reefer)?', true);
      else if (!eq.truck_type) need('truck_type', 'truck type', 'Which truck type (for example tautliner, flatbed, reefer)?', false);
      break;
    case 'LTL':
      if (!eq.pallets && !kg && !cbm) need('pallets', 'size of the load', 'What is the weight (kg), the number of pallets or the volume (cbm)?', true);
      break;
    default: break;
  }
  if (!j.goods) need('goods', 'the cargo', 'What is the cargo?', false);
  if (!j.readyDate) need('ready_date', 'when the cargo is ready', 'When will the cargo be ready for pick-up?', false);
  if (!j.incoterm) need('incoterm', 'the Incoterm', 'Which Incoterm applies (for example FOB, CIF, EXW)?', false);
  return out;
}

/** Do the partner requests wait? A blocking gap, a blocking question, or a place a person has not confirmed. */
export const blocks = (missing: Missing[], questions: Array<{ field: string }>, places: Array<{ status: string }> = []) =>
  missing.some((m) => m.blocking) || questions.some((q) => BLOCKING_FIELDS.includes(q.field)) || places.some((p) => p.status !== 'known');
