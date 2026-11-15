import type { JobInput } from '../jobs.ts';
import type { Place, PortIndex } from './ports.ts';
import { parseLooseDate } from './text.ts';

/**
 * Never silently guess. When what the customer wrote could mean two things, the value is left blank and a question is kept, with
 * the choices, so the follow-up to the customer asks it. Three kinds are caught from the text itself (a place that names several
 * ports, a numeric date that reads two ways, "tons" that could be metric or US), plus anything the model says it is unsure of.
 */

export interface Ambiguity { field: string; said: string; options: Array<{ value: string; label: string }>; note?: string }

export const FIELD_LABEL: Record<string, string> = {
  origin_port: 'port of loading', destination_port: 'port of discharge', origin_country: 'origin country', destination_country: 'destination country', mode: 'FCL or LCL',
  commodity: 'cargo', container_type: 'container type', container_count: 'number of containers', weight_kg: 'weight', volume_cbm: 'volume', incoterm: 'Incoterm',
  ready_date: 'cargo ready date', required_by: 'date needed at destination',
};

/** The route fields: while any of these is in doubt, no rate request goes to a partner. */
export const ROUTE_FIELDS = ['origin_country', 'destination_country', 'origin_port', 'destination_port', 'mode'] as const;

const portLabel = (p: Place) => `${p.port ?? p.code} (${p.code})`;

/** A port the customer named only by a city or area that more than one port in our table answers to ("Doha"). */
function placeAmbiguity(field: 'origin_port' | 'destination_port', said: string | null | undefined, ports: PortIndex): Ambiguity | null {
  const first = (said ?? '').split(',')[0]?.trim();
  if (!first) return null;
  const hits = ports.candidates(first);
  if (hits.length < 2) return null;
  return { field, said: first, options: hits.map((p) => ({ value: p.port ?? p.code ?? '', label: portLabel(p) })).sort((a, b) => a.label.localeCompare(b.label)), note: `“${first}” could be more than one port` };
}

const NUMERIC_DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/g;
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const nice = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTH[m! - 1]} ${y}`; };

/** "03/04/2026": 3 April or 4 March? Only when both readings are real dates and they differ. */
function dateAmbiguities(text: string, e: JobInput): Ambiguity[] {
  const out: Ambiguity[] = [];
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12 || b > 12 || a === b || a < 1 || b < 1) continue;
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const iso = (mo: number, d: number) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dmy = iso(b, a); // 3/4 -> 3 April
    const mdy = iso(a, b); // 3/4 -> 4 March
    for (const field of ['ready_date', 'required_by'] as const) {
      const v = e[field];
      if (v && (v === dmy || v === mdy) && !out.some((x) => x.field === field)) {
        out.push({ field, said: m[0], options: [{ value: dmy, label: nice(dmy) }, { value: mdy, label: nice(mdy) }], note: `“${m[0]}” can be read two ways` });
      }
    }
  }
  return out;
}

const TONS = /(\d[\d,.]*)\s*tons?\b(?!\s*(?:ne|ne?s))/gi;

/** "5 tons": 5,000 kg (metric) or 4,536 kg (US short tons)? "tonnes" and "MT" are metric and are not asked about. */
function tonAmbiguity(text: string, e: JobInput): Ambiguity | null {
  for (const m of text.matchAll(TONS)) {
    if (/metric\s*$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0))) continue;
    const n = Number(m[1]!.replace(/,/g, ''));
    if (!n || !e.weight_kg) continue;
    const metric = Math.round(n * 1000);
    const us = Math.round(n * 907.185);
    if (Math.abs(e.weight_kg - metric) / metric < 0.01 || Math.abs(e.weight_kg - us) / us < 0.01) {
      return { field: 'weight_kg', said: m[0], options: [{ value: String(metric), label: `${metric.toLocaleString('en-US')} kg (metric tonnes)` }, { value: String(us), label: `${us.toLocaleString('en-US')} kg (US tons)` }], note: `“${m[0]}” is not clear about which ton` };
    }
  }
  return null;
}

/** Everything that is in doubt in what was read. Blanks the doubtful values in `e` (never guesses) and returns the questions. */
export function findAmbiguities(text: string, e: JobInput, ports: PortIndex, said: { origin?: string | null; destination?: string | null } = {}, unsure: string[] = []): Ambiguity[] {
  const out: Ambiguity[] = [];
  const push = (a: Ambiguity | null) => { if (a && !out.some((x) => x.field === a.field)) out.push(a); };
  push(placeAmbiguity('origin_port', said.origin ?? e.origin_port, ports));
  push(placeAmbiguity('destination_port', said.destination ?? e.destination_port, ports));
  for (const a of dateAmbiguities(text, e)) push(a);
  push(tonAmbiguity(text, e));
  if (e.mode === 'LCL' && e.container_count) push({ field: 'mode', said: 'LCL with containers', options: [{ value: 'FCL', label: 'Full container (FCL)' }, { value: 'LCL', label: 'Part container (LCL)' }], note: 'It names containers but says LCL' });
  // Whatever the reader itself was unsure of becomes a question with no fixed choices.
  for (const f of unsure) if (f in FIELD_LABEL && (e as Record<string, unknown>)[f] != null) push({ field: f, said: String((e as Record<string, unknown>)[f]), options: [], note: 'not sure what was meant' });
  for (const a of out) delete (e as Record<string, unknown>)[a.field];
  return out;
}

export interface Missing { field: string; label: string; question: string; blocking: boolean }

/**
 * What Sales still needs to quote. `blocking` ones stop the rate requests (the partners cannot price without them); the rest are asked
 * for in the same follow-up but do not hold the job.
 */
export function missingFor(j: JobInput, doubtful: string[] = []): Missing[] {
  const out: Missing[] = [];
  const need = (field: string, label: string, question: string, blocking: boolean) => { if (!doubtful.includes(field)) out.push({ field, label, question, blocking }); };
  if (!j.origin_country) need('origin_country', 'where it ships from', 'Which country and port or city will the cargo ship from?', true);
  if (!j.destination_country) need('destination_country', 'where it ships to', 'Which country and port or city should it be delivered to?', true);
  if (!j.mode) need('mode', 'FCL or LCL', 'Is it a full container (FCL) or a part load (LCL)?', true);
  if (j.origin_country && !j.origin_port) need('origin_port', 'port of loading', 'Which port or city will the cargo ship from?', false);
  if (j.destination_country && !j.destination_port) need('destination_port', 'port of discharge', 'Which port or city should it be delivered to?', false);
  if (!j.commodity) need('commodity', 'the cargo', 'What is the cargo?', false);
  if (j.mode === 'FCL' && !(j.container_type && j.container_count)) need('container_type', 'container size and number', 'Which container size (for example 20GP, 40HC) and how many?', false);
  if (j.mode === 'LCL' && !(j.weight_kg && j.volume_cbm)) need('weight_kg', 'weight and volume', 'What is the total weight (kg) and volume (cbm)?', false);
  if (!j.mode && !j.weight_kg && !j.container_type) need('weight_kg', 'size of the shipment', 'What is the size of the shipment (containers, or weight and volume)?', false);
  if (!j.ready_date) need('ready_date', 'when the cargo is ready', 'When will the cargo be ready for pick-up?', false);
  if (!j.incoterm) need('incoterm', 'the Incoterm', 'Which Incoterm applies (for example FOB, CIF, EXW)?', false);
  return out;
}

export const blocks = (missing: Missing[], amb: Ambiguity[]) => missing.some((m) => m.blocking) || amb.some((a) => (ROUTE_FIELDS as readonly string[]).includes(a.field));
export { parseLooseDate };
