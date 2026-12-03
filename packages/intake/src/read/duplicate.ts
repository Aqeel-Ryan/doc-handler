import { squash } from './ground.ts';

/**
 * The duplicate guard: the same customer, the same lane places and the same shipment, within 14 days, against RFQs still open or paused.
 * Flagged, never merged: a person decides, and partner requests are held until they do.
 * A regular shipper's weekly shipment (another ready date or reference) is not flagged: "the same shipment" needs at least three identifying
 * fields that agree and none that differs.
 */
export interface DupPlace { locode?: string | null; text?: string | null }
export interface DupLane { origin: DupPlace; dest: DupPlace }
export interface DupRfq {
  id?: string;
  customerId?: string | null;
  customerEmail?: string | null;
  status?: string;
  createdAt?: Date;
  lanes: DupLane[];
  readyDate?: string | null;
  /** The mode and equipment as one string, for example "FCL 2x40HC", "AIR 450kg": whatever says the size of the shipment. */
  equipment?: string | null;
  customerRef?: string | null;
  goods?: string | null;
}

export const DUPLICATE_DAYS = 14;
const OPEN = new Set(['open', 'paused']);

const placeKey = (p: DupPlace): string | null => (p.locode ? `c:${p.locode.toUpperCase()}` : p.text && squash(p.text) ? `t:${squash(p.text)}` : null);
const sameKey = (a: DupPlace, b: DupPlace): boolean => {
  if (a.locode && b.locode) return a.locode.toUpperCase() === b.locode.toUpperCase();
  const [x, y] = [a.text ? squash(a.text) : '', b.text ? squash(b.text) : ''];
  return !!x && x === y;
};
const sameLane = (a: DupLane, b: DupLane) => sameKey(a.origin, b.origin) && sameKey(a.dest, b.dest) && !!placeKey(a.origin) && !!placeKey(a.dest);
/** Lane sets compared as sets: every lane has its match on the other side, and no lane is left over. */
const sameLanes = (a: DupLane[], b: DupLane[]) => a.length > 0 && a.length === b.length && a.every((l) => b.some((m) => sameLane(l, m))) && b.every((m) => a.some((l) => sameLane(l, m)));

const norm = (s: string | null | undefined) => (s ? squash(s) : '');
const FIELDS: Array<(r: DupRfq) => string> = [(r) => r.readyDate ?? '', (r) => norm(r.equipment), (r) => norm(r.customerRef), (r) => norm(r.goods)];

export function likelyDuplicate(candidate: DupRfq, existing: DupRfq[], now: Date): DupRfq | null {
  const cutoff = now.getTime() - DUPLICATE_DAYS * 86_400_000;
  for (const e of existing) {
    if (e.id && candidate.id && e.id === candidate.id) continue;
    if (!OPEN.has(e.status ?? 'open')) continue;
    if (e.createdAt && e.createdAt.getTime() < cutoff) continue;
    const sameCustomer = (!!candidate.customerId && candidate.customerId === e.customerId) || (!!candidate.customerEmail && candidate.customerEmail.toLowerCase() === e.customerEmail?.toLowerCase());
    if (!sameCustomer || !sameLanes(candidate.lanes, e.lanes)) continue;
    let agree = 0; let differ = 0;
    for (const f of FIELDS) { const [a, b] = [f(candidate), f(e)]; if (a && b) { if (a === b) agree++; else differ++; } }
    if (agree >= 3 && differ === 0) return e;
  }
  return null;
}
