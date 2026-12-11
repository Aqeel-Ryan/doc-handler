import type { Tx } from '@spot/db';
import { addTimeline, loadPortResolver, placeModeOf, recordPlaceConfirmation, suggestionFor, type Scope, type Suggestion } from '@spot/kernel';
import { currentImageValues, nameKey, senderScope, updateLane, IMAGE_LEARN_FIELDS } from '@spot/intake/service';

/**
 * THE SUGGESTED STAGE, as the screens see it (decision 46; docs/plans/LEARNING.md 3.5 and 3.6). The server decides what is shown: a value a learned entry offers is built here, after the reading, by code (never in a model
 * prompt), through the ONE guard function of @spot/kernel (`suggestionFor`). Each builder returns what to show; 'accept' (the person pressed the screen's own button) returns only what was really shown before.
 *
 * The four kinds wired:  place (a lane's written place -> LOCODE, company-wide), customer_name (for this sender), customer_pick (for this requester) and image_words (the goods and the container type read from the
 * customer's image). Nothing about price (the currency and unit of a partner's quote included), coverage, a sanctions match, an approval, Send, or a number from an image is ever built here.
 */
export interface SuggestionItem {
  kind: 'place' | 'customer_name' | 'customer_pick' | 'image_words';
  /** Where on the RFQ the value goes: lane1.origin, customer_name, customer_pick, image.goods, quote:<id>.unit. */
  target: string;
  field: string;
  /** The words as written or read (a place, a name, a sentence of the partner). */
  written: string;
  value: unknown;
  /** The value in words a person reads ("AEJEA Jebel Ali"). */
  display: string;
  recommended: boolean;
  from: number;
  /** The entry it comes from: "Stop recommending this" revokes it (POST /learning/entries/:id/revoke; the same rights as Revoke in Settings). */
  entryId: string;
  lane?: number; side?: 'origin' | 'dest';
}
/** 'peek': read-only (a screen's request). 'show': record that the person was shown it. 'accept': the person's button, only what was shown to them. */
type As = 'peek' | 'show' | 'accept';
const item = (kind: SuggestionItem['kind'], s: Suggestion, o: Pick<SuggestionItem, 'field' | 'written' | 'display'> & Partial<SuggestionItem>): SuggestionItem => ({ kind, target: s.target, value: s.value, recommended: s.recommended, from: s.from, entryId: s.entryId, ...o });

// ───────────── places ─────────────
export async function placeSuggestions(tx: Tx, actor: string, rfqId: string, as: As, only?: ReadonlySet<string>): Promise<SuggestionItem[]> {
  const lanes = (await tx.query(`SELECT seq, mode, origin_text, origin_locode, dest_text, dest_locode FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows as Array<Record<string, any>>;
  const out: SuggestionItem[] = [];
  let resolver: Awaited<ReturnType<typeof loadPortResolver>> | undefined;
  for (const l of lanes) {
    for (const side of ['origin', 'dest'] as const) {
      const text = l[`${side}_text`] as string | null;
      if (!text || l[`${side}_locode`] || (only && !only.has(`lane${l.seq}.${side}`))) continue;
      resolver ??= await loadPortResolver(tx);
      if (resolver.countryOf(text)) continue;
      const s = await suggestionFor(tx, {
        kind: 'place', field: 'locode', scope: { type: 'company', ref: '' }, mode: placeModeOf(l.mode), phrase: text, rfqId, actor, target: `lane${l.seq}.${side}`, as,
        resolves: async (v) => typeof v === 'string' && (await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [v])).rowCount === 1,
      });
      if (!s) continue;
      const ref = (await tx.query(`SELECT name FROM ref_unlocode WHERE code = $1`, [s.value])).rows[0];
      out.push(item('place', s, { field: 'locode', written: text, display: `${s.value as string} ${ref?.name ?? ''}`.trim(), lane: Number(l.seq), side }));
    }
  }
  return out;
}

/** Applies the places that were shown, the same way a person's edit of the lane does (updateLane), then records each as a review of a value the person saw (it becomes `accepted_as_shown`). */
export async function acceptPlaces(tx: Tx, actor: string, rfqId: string, skip: ReadonlySet<string> = new Set()): Promise<SuggestionItem[]> {
  const items = (await placeSuggestions(tx, actor, rfqId, 'accept')).filter((i) => !skip.has(i.target));
  const rfq = (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfqId])).rows[0] as { customer_id: string | null };
  for (const it of items) {
    const code = it.value as string;
    await updateLane(tx, actor, rfqId, it.lane!, it.side === 'origin' ? { originLocode: code } : { destLocode: code });
    const lane = (await tx.query(`SELECT mode FROM rfq_lane WHERE rfq_id = $1 AND seq = $2`, [rfqId, it.lane])).rows[0];
    await recordPlaceConfirmation(tx, actor, it.written, code, { rfqId, ctx: rfq.customer_id ? { type: 'customer', id: rfq.customer_id } : null, mode: placeModeOf(lane?.mode as string | null), target: it.target });
  }
  return items;
}

// ───────────── customer name ─────────────
export async function nameSuggestion(tx: Tx, actor: string, rfq: Record<string, any>, as: As, only?: ReadonlySet<string>): Promise<SuggestionItem | null> {
  if (!rfq.customer_id || (only && !only.has('customer_name'))) return null;
  const c = (await tx.query(`SELECT id, name, name_confirmed FROM customer WHERE id = $1`, [rfq.customer_id])).rows[0] as { id: string; name: string; name_confirmed: boolean } | undefined;
  if (!c || c.name_confirmed !== false) return null;
  const scope = await senderScope(tx, rfq.id as string, 'customer', { create: false });
  if (!scope) return null;
  const s = await suggestionFor(tx, {
    kind: 'customer_name', field: 'name', scope, phrase: c.name, rfqId: rfq.id as string, actor, target: 'customer_name', readValue: c.name, as,
    // the learned name must still be usable today: not empty, and no other customer already has it
    resolves: async (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200 && (await tx.query(`SELECT 1 FROM customer WHERE name_norm = $1 AND id <> $2`, [nameKey(v), c.id])).rowCount === 0,
  });
  return s ? item('customer_name', s, { field: 'name', written: c.name, display: s.value as string }) : null;
}

// ───────────── customer pick ─────────────
export async function pickSuggestion(tx: Tx, actor: string, rfq: Record<string, any>, as: As, only?: ReadonlySet<string>): Promise<SuggestionItem | null> {
  if (!rfq.customer_pick_needed || !rfq.customer_name_read || (only && !only.has('customer_pick'))) return null;
  const scope = await senderScope(tx, rfq.id as string, 'requester', { create: false });
  if (!scope) return null;
  const s = await suggestionFor(tx, {
    kind: 'customer_pick', field: 'customer', scope, phrase: rfq.customer_name_read as string, rfqId: rfq.id as string, actor, target: 'customer_pick', as,
    resolves: async (v) => {
      const x = v as { customerId?: string; contactId?: string | null } | null;
      if (!x?.customerId || !/^[0-9a-f-]{36}$/i.test(x.customerId)) return false;
      if (!(await tx.query(`SELECT 1 FROM customer WHERE id = $1`, [x.customerId])).rowCount) return false;   // a deleted customer is not applied
      if (x.contactId && !(await tx.query(`SELECT 1 FROM customer_contact WHERE id = $1 AND customer_id = $2`, [x.contactId, x.customerId])).rowCount) return false;
      if (rfq.customer_pick_needed === 'contact' && (!x.contactId || x.customerId !== rfq.customer_id)) return false;   // only the customer is open: a contact of another customer is no answer
      return true;
    },
  });
  if (!s) return null;
  const v = s.value as { customerId: string; contactId?: string | null };
  const row = (await tx.query(`SELECT c.name, k.name AS contact FROM customer c LEFT JOIN customer_contact k ON k.id = $2 AND k.customer_id = c.id WHERE c.id = $1`, [v.customerId, v.contactId ?? null])).rows[0] as { name: string; contact: string | null };
  return item('customer_pick', s, { field: 'customer', written: rfq.customer_name_read as string, display: row.contact ? `${row.name}, ${row.contact}` : row.name });
}

// ───────────── image words ─────────────
export async function imageSuggestions(tx: Tx, actor: string, rfq: Record<string, any>, as: As, only?: ReadonlySet<string>): Promise<SuggestionItem[]> {
  const stored = (rfq.image_read_fields ?? {}) as Record<string, { value?: unknown }>;
  if (!Object.keys(stored).length || rfq.image_confirmed_at) return [];
  const scope: Scope | null = rfq.customer_id ? { type: 'customer', ref: rfq.customer_id as string } : await senderScope(tx, rfq.id as string, 'customer', { create: false });
  if (!scope) return [];
  const cur = await currentImageValues(tx, rfq.id as string);
  const out: SuggestionItem[] = [];
  for (const name of IMAGE_LEARN_FIELDS) {
    const read = stored[name]?.value;
    if (typeof read !== 'string' || !read.trim() || cur[name as 'goods'] !== read || (only && !only.has(`image.${name}`))) continue;   // only a value still as it was read: a person's own edit stands
    const s = await suggestionFor(tx, { kind: 'image_words', field: name, scope, phrase: read, rfqId: rfq.id as string, actor, target: `image.${name}`, readValue: read, as, resolves: async (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200 });
    if (s) out.push(item('image_words', s, { field: name, written: read, display: s.value as string }));
  }
  return out;
}

/** What "Check the request" shows as recommended. READ-ONLY with `as: 'peek'`; 'show' records it as shown to this person (what the screen reports after it drew it). */
export async function buildSuggestions(tx: Tx, actor: string, rfq: Record<string, any>, as: 'peek' | 'show' = 'peek', only?: ReadonlySet<string>): Promise<SuggestionItem[]> {
  const items: SuggestionItem[] = [];
  const pick = await pickSuggestion(tx, actor, rfq, as, only); if (pick) items.push(pick);
  const name = await nameSuggestion(tx, actor, rfq, as, only); if (name) items.push(name);
  items.push(...(await imageSuggestions(tx, actor, rfq, as, only)));
  items.push(...(await placeSuggestions(tx, actor, rfq.id as string, as, only)));
  return items;
}

export async function noteAccepted(tx: Tx, actor: string, rfqId: string, items: SuggestionItem[]): Promise<void> {
  if (items.length) await addTimeline(tx, { rfqId, actor, kind: 'learning.accepted', data: { targets: items.map((i) => i.target), kinds: [...new Set(items.map((i) => i.kind))] } });
}

