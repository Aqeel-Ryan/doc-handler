import type { Tx } from '@spot/db';
import { addTimeline, audit, factsOf, invalidateFor, recordFieldSources, recordReviewRow, rememberConfirmation } from '@spot/kernel';
import { rfqReadiness } from './readiness.ts';
import { updateLane, LaneError } from './lanes.ts';
import { upsertQuestionsDraft } from './drafts.ts';

/**
 * REPEAT ORDER, "Same as RFQ-<n>" (decision 44e). One press copies the CONFIRMED facts of an earlier RFQ of the SAME customer onto this one, as ONE confirmation:
 *   copied: the places (both, when both were confirmed), the mode and equipment, the cargo (goods, weight, volume, pieces, dangerous goods, reefer, out of gauge) and the Incoterm.
 *   NEVER copied: a price, a partner or a partner choice, a quote, the comparison, a quotation, the customer, the contact, the customer's name or address confirmation, dates (an order has its own), the parties (consignee, shipper, notify),
 *   and anything that was read from an image on the earlier RFQ (a number read from an image is never carried).
 * Offered ONLY from RFQs this person holds or held: assigned to them now, or passed on by them. Never another person's RFQ: one that is not theirs does not exist for them (not_found, the same answer as an unknown id).
 * It fills ONLY what is still empty or unconfirmed on this RFQ (a field the current mail stated is never overwritten) and says which fields it skipped. It is refused (409 already_asked) once partner requests were sent or a quotation was sent.
 * The earlier RFQ must have been checked: its places confirmed and its equipment complete (the partner-request readiness of that RFQ is the test).
 */
export class RepeatError extends Error { constructor(readonly code: 'not_found' | 'other_customer' | 'not_ready' | 'nothing_to_copy' | 'closed' | 'lane' | 'already_asked', message: string, readonly extra: Record<string, unknown> = {}) { super(message); } }

export interface RepeatSource { id: string; reference: string; origin: string | null; destination: string | null; mode: string | null; status: string; createdAt: string }

/** The earlier RFQs of THIS customer that this person holds or held, newest first (the select on "Check the request"). The same customer only; this RFQ itself never. */
export async function repeatSources(tx: Tx, userId: string, rfqId: string): Promise<RepeatSource[]> {
  const t = (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!t?.customer_id) return [];
  const rows = (await tx.query(
    `SELECT r.id, r.reference, r.status, r.created_at, l.mode, COALESCE(l.origin_text, l.origin_locode) AS origin, COALESCE(l.dest_text, l.dest_locode) AS destination
       FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = 1
      WHERE r.customer_id = $1 AND r.id <> $2 AND (r.assignee_id = $3 OR r.passed_from_id = $3) AND r.created_at < (SELECT created_at FROM rfq WHERE id = $2)
      ORDER BY r.created_at DESC LIMIT 20`, [t.customer_id, rfqId, userId])).rows;
  return rows.map((r) => ({ id: r.id, reference: r.reference, origin: r.origin, destination: r.destination, mode: r.mode, status: r.status, createdAt: new Date(r.created_at).toISOString() }));
}

const FROM_IMAGE: Record<string, readonly string[]> = {
  places: ['origin', 'destination'], equipment: ['mode', 'container_type', 'container_count', 'trucks', 'pallets'],
  goods: ['goods'], weight_kg: ['weight_kg'], volume_cbm: ['volume_cbm'], incoterm: ['incoterm'], flags: ['dangerous_goods', 'reefer'],
};

export interface RepeatResult { copied: string[]; skipped: string[]; from: { id: string; reference: string } }

/** The copy. Inside the caller's transaction; the route claims an unassigned RFQ and checks that the person may change this one. */
export async function copyFromRfq(tx: Tx, actor: string, userId: string, rfqId: string, sourceId: string): Promise<RepeatResult> {
  const t = (await tx.query(`SELECT customer_id, status FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!t) throw new RepeatError('not_found', 'That RFQ could not be found.');
  if (t.status !== 'open' && t.status !== 'paused') throw new RepeatError('closed', 'This RFQ is closed, so nothing can be copied onto it.');
  // only this person's own earlier RFQs of this customer; anything else answers exactly like an id that does not exist
  const s = (await tx.query(
    `SELECT r.id, r.reference, r.customer_id, r.goods, r.weight_kg, r.volume_cbm, r.pieces, r.dangerous_goods, r.reefer, r.out_of_gauge, r.incoterm, r.image_read_fields
       FROM rfq r WHERE r.id = $1 AND (r.assignee_id = $2 OR r.passed_from_id = $2) AND r.id <> $3`, [sourceId, userId, rfqId])).rows[0];
  if (!s) throw new RepeatError('not_found', 'That earlier RFQ could not be found.');
  if (!t.customer_id || t.customer_id !== s.customer_id) throw new RepeatError('other_customer', 'That RFQ belongs to another customer.');
  const ready = await rfqReadiness(tx, sourceId);
  if (!ready.partnerRequests.ok) throw new RepeatError('not_ready', `${s.reference} was not fully checked, so it cannot be copied.`, { missing: ready.partnerRequests.missing.map((m) => m.field) });
  const lane = (await tx.query(`SELECT mode, origin_text, origin_locode, dest_text, dest_locode, equipment FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [sourceId])).rows[0];
  if (!lane) throw new RepeatError('nothing_to_copy', 'That RFQ has no lane to copy.');
  const asked = (await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' AND status IN ('sending', 'sent') UNION ALL SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status IN ('sent', 'accepted') LIMIT 1`, [rfqId])).rowCount;
  if (asked) throw new RepeatError('already_asked', 'The partners were already asked, or a quotation was sent, so nothing can be copied onto this RFQ any more.');
  const fromImage = new Set(Object.keys((s.image_read_fields ?? {}) as Record<string, unknown>));
  const blocked = (group: string) => (FROM_IMAGE[group] ?? []).some((f) => fromImage.has(f));
  const copied: string[] = [], skipped: string[] = [];
  const mine = (await tx.query(`SELECT goods, weight_kg, volume_cbm, pieces, incoterm, dangerous_goods, reefer, out_of_gauge FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  const here = (await tx.query(`SELECT mode, origin_text, origin_locode, dest_text, dest_locode, equipment FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [rfqId])).rows[0];
  const filled: string[] = [];   // exactly what this copy filled in: what an Undo takes out again

  // the lane: only the places that are not confirmed yet, and the mode and equipment only when none is stated
  const patch: Parameters<typeof updateLane>[4] = {};
  if (blocked('places') || !lane.origin_locode || !lane.dest_locode) skipped.push('places');
  else {
    if (!here?.origin_locode) { patch.originText = lane.origin_text; patch.originLocode = lane.origin_locode; filled.push('origin'); }
    if (!here?.dest_locode) { patch.destText = lane.dest_text; patch.destLocode = lane.dest_locode; filled.push('destination'); }
    if (filled.length) copied.push('places'); else skipped.push('places');
  }
  const hasEquipment = !!here?.mode && Object.keys((here?.equipment ?? {}) as Record<string, unknown>).length > 0;
  if (blocked('equipment') || !lane.mode || hasEquipment) skipped.push('equipment');
  else { patch.mode = lane.mode; patch.equipment = (lane.equipment ?? {}) as Record<string, unknown>; copied.push('equipment'); filled.push('equipment'); }
  if (Object.keys(patch).length) {
    try { await updateLane(tx, actor, rfqId, 1, patch); } catch (e) { if (e instanceof LaneError) throw new RepeatError('lane', e.message, { code: e.code }); throw e; }
  }

  // the cargo and the Incoterm: only a field that is still empty
  const cols: Record<string, unknown> = {};
  const take = (group: string, name: string, col: string, v: unknown, have: unknown) => {
    if (blocked(group) || v === null || v === undefined || v === false) { skipped.push(name); return; }
    if (have !== null && have !== undefined && have !== '') { skipped.push(name); return; }
    cols[col] = v; copied.push(name); filled.push(name);
  };
  take('goods', 'goods', 'goods', s.goods, mine.goods);
  take('weight_kg', 'weight', 'weight_kg', s.weight_kg, mine.weight_kg);
  take('volume_cbm', 'volume', 'volume_cbm', s.volume_cbm, mine.volume_cbm);
  take('incoterm', 'incoterm', 'incoterm', s.incoterm, mine.incoterm);
  if (!blocked('flags')) for (const k of ['dangerous_goods', 'reefer', 'out_of_gauge'] as const) if (s[k] && !mine[k]) { cols[k] = true; copied.push(k); filled.push(k); }
  if (!blocked('goods') && Array.isArray(s.pieces) && s.pieces.length && (!Array.isArray(mine.pieces) || mine.pieces.length === 0)) { cols.pieces = JSON.stringify(s.pieces); copied.push('pieces'); filled.push('pieces'); }
  const keys = Object.keys(cols);
  if (keys.length) {
    await tx.query(`UPDATE rfq SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [rfqId, ...keys.map((k) => cols[k])]);
    await invalidateFor(tx, rfqId, factsOf(keys), actor, 'edit');
  }
  if (!copied.length) throw new RepeatError('nothing_to_copy', 'Nothing could be copied from that RFQ.');
  await recordFieldSources(tx, { rfqId, how: 'confirmed_by_person', actor, evidence: `Same as ${s.reference}`, fields: filled.map((f) => (f === 'weight' ? 'weight_kg' : f === 'volume' ? 'volume_cbm' : f)) });

  // what the copied places and cargo answered is no longer asked of the customer
  const answered = new Set<string>([...(copied.includes('places') ? ['origin', 'destination'] : []), ...(copied.includes('equipment') ? ['mode', 'container_type', 'count', 'trucks', 'pallets'] : []), ...(copied.includes('incoterm') ? ['incoterm'] : [])]);
  const open = ((await tx.query(`SELECT open_questions FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.open_questions ?? []) as Array<{ field?: string }>;
  const kept = open.filter((q) => !q.field || !answered.has(q.field));
  if (kept.length !== open.length) await tx.query(`UPDATE rfq SET open_questions = $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify(kept)]);

  // ONE confirmation, recorded once: a single row (what it filled, so an Undo takes exactly that out again), one review row, one timeline entry
  await rememberConfirmation(tx, { rfqId, field: 'place', targetKey: 'copy', text: `same as ${s.reference}`, answer: { filled, from: s.reference, beforeMode: here?.mode ?? null }, basis: 'copied', actor, sourceRfqId: sourceId, sourceRef: `rfq:${sourceId}` });
  await recordReviewRow(tx, { kind: 'repeat_order', actor, field: 'same_as', rfqId, systemAnswer: null, personAnswer: copied, basis: 'copied', sourceRef: `rfq:${sourceId}` });
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.copied_from', data: { from: s.reference, copied, skipped } });
  await audit(tx, { actor, action: 'rfq.copied_from', entity: 'rfq', entityId: rfqId, data: { from: sourceId, reference: s.reference, copied, skipped } });
  await upsertQuestionsDraft(tx, rfqId, actor);
  return { copied, skipped, from: { id: sourceId, reference: s.reference } };
}
