import type { Tx } from '@spot/db';
import { addTimeline, audit, recordReview } from '@spot/kernel';
import { SanctionsError } from './errors.ts';
import { HIT_SELECT, hitView, screenRfq, type HitView, type ScreenResult } from './screen.ts';

/**
 * The parties named on a shipment: a consignee, a shipper and a notify party, all optional, one of each at most (rfq_party).
 * The intake writes them from the mail (source 'mail', the name only); a person edits them on the RFQ page (source 'person'). Every edit is audited, goes on the RFQ timeline and
 * screens the RFQ again (trigger 'rfq_change'): a name on a loaded list opens a review for that role; a cleared party is not asked again; a country on the blocked list opens one too.
 */
export const PARTY_ROLES = ['consignee', 'shipper', 'notify'] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];
export interface PartyView { role: PartyRole; name: string; country: string | null; addressText: string | null; source: 'mail' | 'person'; readBy: string | null; updatedAt: Date }
export type PartyInput = { name: string; country?: string | null; addressText?: string | null } | null;
export type PartiesInput = Partial<Record<PartyRole, PartyInput>>;

const ORDER = `CASE role WHEN 'consignee' THEN 1 WHEN 'shipper' THEN 2 ELSE 3 END`;
export async function getRfqParties(tx: Tx, rfqId: string): Promise<PartyView[]> {
  return (await tx.query(`SELECT role, name, trim(country) AS country, address_text, source, read_by, updated_at FROM rfq_party WHERE rfq_id = $1 ORDER BY ${ORDER}`, [rfqId])).rows
    .map((r) => ({ role: r.role, name: r.name, country: r.country || null, addressText: r.address_text, source: r.source, readBy: r.read_by, updatedAt: r.updated_at }));
}

const clean = (v: PartyInput): { name: string; country: string | null; addressText: string | null } | null => {
  if (v === null) return null;
  const name = String(v.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return null;   // an empty name clears the party
  if (name.length > 200) throw new SanctionsError('invalid', 'A party name is at most 200 characters.');
  const country = v.country ? String(v.country).trim().toUpperCase() : null;
  if (country && !/^[A-Z]{2}$/.test(country)) throw new SanctionsError('invalid', 'A country is the two-letter code, for example QA.');
  const addressText = v.addressText ? String(v.addressText).replace(/\s+/g, ' ').trim().slice(0, 300) || null : null;
  return { name, country, addressText };
};

/**
 * Sets, changes or clears the parties given (a role left out is not touched; null or an empty name clears it) and screens the RFQ again. Only what changed is written, audited and put on the timeline.
 * The caller has already checked that the person may edit the RFQ.
 */
export async function setRfqParties(tx: Tx, actor: string, rfqId: string, input: PartiesInput): Promise<{ parties: PartyView[]; changed: PartyRole[]; screen: ScreenResult | null }> {
  if (!(await tx.query(`SELECT 1 FROM rfq WHERE id = $1`, [rfqId])).rowCount) throw new SanctionsError('not_found', 'That could not be found.');
  const before = new Map((await getRfqParties(tx, rfqId)).map((p) => [p.role, p]));
  const changed: PartyRole[] = [];
  const from: Record<string, string | null> = {}, to: Record<string, string | null> = {};
  for (const role of PARTY_ROLES) {
    if (!(role in input)) continue;
    const next = clean(input[role] ?? null);
    const cur = before.get(role) ?? null;
    if (!next) {
      if (!cur) continue;
      await tx.query(`DELETE FROM rfq_party WHERE rfq_id = $1 AND role = $2`, [rfqId, role]);
      changed.push(role); from[role] = cur.name; to[role] = null;
      continue;
    }
    if (cur && cur.name === next.name && (cur.country ?? null) === next.country && (cur.addressText ?? null) === next.addressText) continue;
    await tx.query(
      `INSERT INTO rfq_party (tenant_id, rfq_id, role, name, country, address_text, source, read_by, created_by, updated_by)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'person', NULL, $6, $6)
       ON CONFLICT (rfq_id, role) DO UPDATE SET name = EXCLUDED.name, country = EXCLUDED.country, address_text = EXCLUDED.address_text, source = 'person', read_by = NULL, updated_by = $6, updated_at = now()`,
      [rfqId, role, next.name, next.country, next.addressText, actor]);
    changed.push(role); from[role] = cur?.name ?? null; to[role] = next.name;
  }
  if (!changed.length) return { parties: [...before.values()], changed, screen: null };
  await tx.query(`UPDATE rfq SET updated_at = now() WHERE id = $1`, [rfqId]);
  await audit(tx, { actor, action: 'rfq.parties_edited', entity: 'rfq', entityId: rfqId, data: { roles: changed, before: from, after: to } });
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.parties_edited', data: { roles: changed } });
  // review log R30: one row per party the person changed (system = the name as read or earlier stored; person = the new name, null when cleared)
  const customerId = ((await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.customer_id as string | null | undefined) ?? null;
  for (const role of changed) await recordReview(tx, { kind: 'parties', actor, field: role, rfqId, ctx: customerId ? { type: 'customer', id: customerId } : null, systemAnswer: from[role] ?? null, personAnswer: to[role] ?? null });
  const screen = await screenRfq(tx, actor, rfqId, 'rfq_change');
  return { parties: await getRfqParties(tx, rfqId), changed, screen };
}

export interface OpenHitRow extends HitView { reference: string | null; subjectName: string | null }
/** The open hits of every subject (an RFQ, a customer, a partner), newest first, for the Owner and the reviewers (the list in Settings > Sanctions). */
export async function openHitsOverview(tx: Tx): Promise<OpenHitRow[]> {
  const rows = (await tx.query(`${HIT_SELECT} WHERE h.status = 'open' ORDER BY h.created_at DESC, h.id LIMIT 200`)).rows.map(hitView);
  const out: OpenHitRow[] = [];
  for (const h of rows) {
    const reference = h.rfqId ? ((await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [h.rfqId])).rows[0]?.reference as string | undefined) ?? null : null;
    const subjectName = h.subjectKind === 'customer' ? (await tx.query(`SELECT name FROM customer WHERE id = $1`, [h.subjectId])).rows[0]?.name ?? null
      : h.subjectKind === 'partner' ? (await tx.query(`SELECT name FROM freight_partner WHERE id = $1`, [h.subjectId])).rows[0]?.name ?? null : null;
    out.push({ ...h, reference, subjectName });
  }
  return out;
}
