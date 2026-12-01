import type { FileSignalsLike } from './ops.ts';
import type { JobRow } from './jobs.ts';
import { samePortCode } from '@marsa/kernel';
import type { PortIndex } from './sales/ports.ts';

/**
 * The documents a customer sends are checked against EACH OTHER by the consistency engine. This checks them against the JOB: the enquiry Sales quoted. Documents that describe a different
 * consignment (other goods, another port, half the weight) must not pass as "in order", and Customs must not declare them. Only what can be told for certain is raised: a value that is
 * missing on either side, or a port the table does not know, says nothing.
 */
export interface Mismatch { field: 'destination' | 'origin' | 'weight' | 'containers' | 'goods' | 'incoterm'; label: string; job: string; documents: string }

const WEIGHT_TOLERANCE = 0.2; // a customer's estimate and the packing list differ a little; more than a fifth is another consignment
const STOP = new Set(['and', 'the', 'with', 'for', 'from', 'packed', 'pallets', 'pallet', 'wooden', 'shrink', 'wrapped', 'cartons', 'carton', 'boxes', 'box', 'goods', 'cargo', 'general', 'new', 'used', 'type', 'size']);

const num = (s: string | number | null | undefined): number | null => {
  if (s == null || s === '') return null;
  const m = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const words = (s: string | null | undefined): Set<string> => new Set((String(s ?? '').toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, '')));
const place = (port: string | null, country: string | null) => [port, country].filter(Boolean).join(', ');

function portDiffers(ports: PortIndex | null, doc: string | null | undefined, jobPort: string | null, jobCountry: string | null): boolean {
  if (!ports || !doc?.trim()) return false;
  // Documents print a port as "Jebel Ali AEJEA" (name and UN/LOCODE together): try the whole text, the code alone, and the name without the code.
  const code = /\b[A-Z]{5}\b/.exec(doc)?.[0];
  const d = ports.resolve(doc) ?? (code ? ports.resolve(code) : null) ?? (code ? ports.resolve(doc.replace(code, '').trim()) : null);
  if (!d) return false; // a port the table does not know: no judgement
  if (jobCountry && d.country && d.country.toUpperCase() !== jobCountry.toUpperCase()) return true;
  const j = jobPort ? ports.resolve(jobPort) : null;
  return !!(d.code && j?.code && !samePortCode(d.code, j.code));
}

export function jobFileMismatches(job: Pick<JobRow, 'origin_port' | 'origin_country' | 'destination_port' | 'destination_country' | 'weight_kg' | 'container_count' | 'commodity' | 'incoterm'> & { discharge_port?: string | null }, s: FileSignalsLike | null, ports: PortIndex | null): Mismatch[] {
  const f = s?.facts ?? {};
  const out: Mismatch[] = [];
  if (!s) return out;
  // The destination is the port of discharge OR, on a transshipment B/L, the place of delivery: a POD that is a hub (Jebel Ali for Hamad, Hamad for Kuwait) is fine when the place of delivery is the job's
  // destination. When neither matches it is still raised.
  if (portDiffers(ports, f['routing.pod'], job.discharge_port ?? job.destination_port, job.discharge_port && job.discharge_port !== job.destination_port ? null : job.destination_country) && (!f['routing.place_of_delivery']?.trim() || portDiffers(ports, f['routing.place_of_delivery'], job.destination_port, job.destination_country))) out.push({ field: 'destination', label: 'Destination', job: place(job.destination_port, job.destination_country), documents: f['routing.pod']!.trim() });
  if (portDiffers(ports, f['routing.pol'], job.origin_port, job.origin_country)) out.push({ field: 'origin', label: 'Origin', job: place(job.origin_port, job.origin_country), documents: f['routing.pol']!.trim() });
  const jw = num(job.weight_kg), dw = num(f['cargo.gross_weight_kg']);
  if (jw && dw && Math.abs(dw - jw) / jw > WEIGHT_TOLERANCE) out.push({ field: 'weight', label: 'Gross weight', job: `${jw.toLocaleString('en-US')} kg`, documents: `${dw.toLocaleString('en-US')} kg` });
  const jc = num(job.container_count);
  if (jc && s.containers?.length && s.containers.length !== jc) out.push({ field: 'containers', label: 'Containers', job: String(jc), documents: `${s.containers.length} (${s.containers.join(', ')})` });
  const jg = words(job.commodity), dg = words(f['cargo.goods_description']);
  if (jg.size && dg.size && ![...jg].some((w) => [...dg].some((x) => x === w || x.startsWith(w) || w.startsWith(x)))) out.push({ field: 'goods', label: 'Goods', job: String(job.commodity).slice(0, 80), documents: String(f['cargo.goods_description']).slice(0, 80) });
  const ji = job.incoterm?.trim().toUpperCase(), di = f['commercial.incoterm']?.trim().toUpperCase();
  if (ji && di && /^[A-Z]{3}$/.test(di) && ji !== di) out.push({ field: 'incoterm', label: 'Incoterm', job: ji, documents: di });
  return out;
}

/** One line each, for a person: "Destination: the documents say Jebel Ali AEJEA, the job says Hamad, QA". */
export const mismatchLines = (m: Mismatch[]): string[] => m.map((x) => `${x.label}: the documents say ${x.documents}, the job says ${x.job}`);
