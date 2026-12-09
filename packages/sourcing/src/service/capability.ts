import type { Tx } from '@spot/db';
import { audit, containerTypeOf, isReeferBox } from '@spot/kernel';
import { SourcingError, clip } from './errors.ts';

/**
 * What a partner can handle (decision 72): reefer, dangerous goods, oversized. Each is yes, no or unknown (a capability with no mark is unknown).
 * A person can set a mark. MARSA sets one from a partner's reply: a quote means yes; a clear refusal naming the capability means no, with the partner's sentence kept.
 * A mark a person set is never overwritten by a reply. Marks only ORDER the list of partners (yes, then unknown, then no): nobody is hidden and nobody is ticked for the person.
 */
export const CAPABILITIES = ['reefer', 'dangerous_goods', 'oversized'] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const MARKS = ['yes', 'no', 'unknown'] as const;
export type Mark = (typeof MARKS)[number];
export interface CapabilityEntry { mark: Mark; source: 'person' | 'reply'; at: string; by: string | null; sentence?: string }
export type Capabilities = Partial<Record<Capability, CapabilityEntry>>;

export const isCapability = (s: unknown): s is Capability => typeof s === 'string' && (CAPABILITIES as readonly string[]).includes(s);
export const isMark = (s: unknown): s is Mark => typeof s === 'string' && (MARKS as readonly string[]).includes(s);

/** The mark of one capability: 'unknown' when none was ever set. */
export function markOf(capabilities: unknown, cap: Capability): Mark {
  const m = (capabilities as Capabilities | null | undefined)?.[cap]?.mark;
  return isMark(m) ? m : 'unknown';
}

/** The capabilities a request needs: a reefer (the flag or a reefer box), dangerous goods, oversized (out of gauge, open top or flat rack). */
export function neededCapabilities(rfq: { reefer?: boolean | null; dangerous_goods?: boolean | null; out_of_gauge?: boolean | null }, equipments: unknown[]): Capability[] {
  const types = equipments.map((e) => containerTypeOf(e)).filter((t): t is string => !!t);
  const out: Capability[] = [];
  if (rfq.reefer || types.some((t) => isReeferBox(t))) out.push('reefer');
  if (rfq.dangerous_goods) out.push('dangerous_goods');
  if (rfq.out_of_gauge || types.some((t) => /(^|\d|\b)(OT|FR)$|open.?top|flat.?rack/i.test(t.trim()))) out.push('oversized');
  return out;
}

/** 0 = every needed capability is yes, 1 = at least one is unknown (none no), 2 = at least one is no. */
export function capabilityRank(capabilities: unknown, needs: Capability[]): 0 | 1 | 2 {
  if (!needs.length) return 0;
  const marks = needs.map((c) => markOf(capabilities, c));
  return marks.includes('no') ? 2 : marks.includes('unknown') ? 1 : 0;
}

/** Yes first, unknown next, no last; the order inside each group is kept. Nobody is dropped. */
export function orderByCapability<T extends { capabilities?: unknown }>(items: T[], needs: Capability[]): T[] {
  if (!needs.length) return items;
  return items.map((x, i) => ({ x, i, r: capabilityRank(x.capabilities, needs) })).sort((a, b) => a.r - b.r || a.i - b.i).map((e) => e.x);
}

const WORDS: Record<Capability, RegExp> = {
  reefer: /reefer|refrigerat|chilled|frozen|cold chain|temperature.?controlled|perishable/i,
  dangerous_goods: /dangerous|hazardous|\bdg\b|\bimdg\b|\bimo\b/i,
  oversized: /oversize|over.?size|out.?of.?gauge|\boog\b|over.?dimension|open.?top|flat.?rack/i,
};
const REFUSAL = /(not accept|cannot|can.?t|don.?t|do not|unable|no longer|not able|we only|not handle|not take)/i;

/** The capabilities a refusal sentence clearly names, among the ones the request needed. A refusal that names none of them is ambiguous: nothing is set. */
export function refusedCapabilities(sentence: string | null | undefined, needs: Capability[]): Capability[] {
  const s = (sentence ?? '').trim();
  if (!s || !REFUSAL.test(s)) return [];
  return needs.filter((c) => WORDS[c].test(s));
}

async function readMarks(tx: Tx, partnerId: string): Promise<Capabilities | null> {
  const r = (await tx.query(`SELECT capabilities FROM freight_partner WHERE id = $1 FOR UPDATE`, [partnerId])).rows[0];
  return r ? (r.capabilities as Capabilities) : null;
}

/** A person sets a mark. 'unknown' clears it (back to not known). Audited. */
export async function setCapability(tx: Tx, actor: string, partnerId: string, cap: Capability, mark: Mark): Promise<Capabilities> {
  if (!isCapability(cap) || !isMark(mark)) throw new SourcingError('invalid', 'That capability or mark is not one of the allowed ones.');
  const cur = await readMarks(tx, partnerId);
  if (!cur) throw new SourcingError('not_found', 'That partner could not be found.');
  const next: Capabilities = { ...cur };
  if (mark === 'unknown') delete next[cap]; else next[cap] = { mark, source: 'person', at: new Date().toISOString(), by: actor };
  await tx.query(`UPDATE freight_partner SET capabilities = $2::jsonb, updated_at = now() WHERE id = $1`, [partnerId, JSON.stringify(next)]);
  await audit(tx, { actor, action: 'partner.capability_set', entity: 'partner', entityId: partnerId, data: { capability: cap, mark } });
  return next;
}

/**
 * What a reply teaches (called after the reply is applied). outcome 'quote' with a quote: every needed capability is yes. outcome 'declined': a capability the
 * refusal sentence clearly names is no, with the sentence kept. Anything else sets nothing. A mark a person set stays. Returns what was set.
 */
export async function learnFromReply(tx: Tx, partnerId: string, needs: Capability[], reply: { outcome: string; quoteId?: string | null; note?: string | null }): Promise<Array<{ capability: Capability; mark: Mark }>> {
  if (!needs.length) return [];
  let marks: Array<{ capability: Capability; mark: Mark; sentence?: string }> = [];
  if (reply.outcome === 'quote' && reply.quoteId) marks = needs.map((capability) => ({ capability, mark: 'yes' as const }));
  else if (reply.outcome === 'declined') marks = refusedCapabilities(reply.note, needs).map((capability) => ({ capability, mark: 'no' as const, sentence: clip(reply.note ?? '', 300) }));
  if (!marks.length) return [];
  const cur = await readMarks(tx, partnerId);
  if (!cur) return [];
  const next: Capabilities = { ...cur };
  const done: Array<{ capability: Capability; mark: Mark }> = [];
  for (const m of marks) {
    if (cur[m.capability]?.source === 'person') continue;
    next[m.capability] = { mark: m.mark, source: 'reply', at: new Date().toISOString(), by: null, ...(m.sentence ? { sentence: m.sentence } : {}) };
    done.push({ capability: m.capability, mark: m.mark });
  }
  if (!done.length) return [];
  await tx.query(`UPDATE freight_partner SET capabilities = $2::jsonb, updated_at = now() WHERE id = $1`, [partnerId, JSON.stringify(next)]);
  await audit(tx, { actor: 'system', action: 'partner.capability_learned', entity: 'partner', entityId: partnerId, data: { marks: done } });
  return done;
}

/** The capabilities an RFQ needs, read from the database (the RFQ's flags and every lane's equipment). */
export async function rfqNeeds(tx: Tx, rfqId: string): Promise<Capability[]> {
  const r = (await tx.query(`SELECT reefer, dangerous_goods, out_of_gauge FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r) return [];
  const lanes = (await tx.query(`SELECT equipment FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows;
  return neededCapabilities(r, lanes.map((l) => l.equipment));
}
