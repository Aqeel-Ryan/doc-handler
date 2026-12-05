import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { matchEntry, normalizeName } from '../match.ts';
import { loadActiveLists, PSEUDO_SHA, type LoadedList } from './lists.ts';
import { SanctionsError } from './errors.ts';

/**
 * Screening: a NAME CHECK against the lists the company loaded, never clearance.
 *  - Who is screened. The RFQ: its customer (company and the customer's contacts), the customer name as read when no customer is picked yet, each freight PARTNER with a request or a quote on the RFQ,
 *    the PARTIES NAMED ON THE SHIPMENT (consignee, shipper, notify party: rfq_party, read from the mail or typed by a person; their hits belong to the RFQ), and the ROUTE COUNTRIES (origin, destination and
 *    via-hub country of the lanes) and each named party's own country (when a person gave one) against the Owner's own blocked-country list.
 *  - A hit belongs to the thing that was screened: a customer's hit to the customer (so it is decided once, for every RFQ of that customer), a partner's to the partner, a contact-less name or a country to the RFQ.
 *  - A hit's fingerprint is sha256(subject, party role, normalised party name, entry hash): a decided hit is not asked again unless the listed entry itself changed. A party that was corrected (or an entry
 *    that left the list) closes its open hit ('closed').
 *  - Every screening stores the list versions and dates, the threshold and the result; with no list loaded the result is 'no_lists' and nothing is blocked by it.
 */
export type SubjectKind = 'rfq' | 'customer' | 'partner';
export const SUBJECT_KINDS: readonly SubjectKind[] = ['rfq', 'customer', 'partner'];
export type Trigger = 'send' | 'create' | 'rename' | 'list_import' | 'manual' | 'rfq_change';
export interface Party { role: string; name: string }
export interface RfqParty extends Party { subject: { kind: SubjectKind; id: string } }
export interface ScreenResult { result: 'clear' | 'hits' | 'no_lists'; screeningId: string | null; open: number; newHits: number; parties: number; unchanged: boolean }

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const partyKey = (p: Party) => `${p.role}|${normalizeName(p.name)}`;
export const hitFingerprint = (subject: { kind: string; id: string }, party: Party, entryHash: string): string => sha([subject.kind, subject.id, party.role.trim().toLowerCase(), normalizeName(party.name), entryHash].join('|'));
const NO_LONGER = 'The party or the list changed: this no longer matches.';

// ── who is screened ──

/** The partners with a live request or a quote on the RFQ. */
export async function rfqPartnerIds(tx: Tx, rfqId: string): Promise<string[]> {
  const rows = (await tx.query(
    `SELECT partner_id FROM rfq_message WHERE rfq_id = $1 AND partner_id IS NOT NULL AND kind LIKE 'partner\\_%' AND status IN ('draft', 'sending', 'sent')
     UNION SELECT partner_id FROM partner_quote WHERE rfq_id = $1 AND partner_id IS NOT NULL`, [rfqId])).rows;
  return rows.map((r) => r.partner_id as string);
}

/** The countries the lanes pass through (origin, destination, the via-hub), as two-letter codes that are on the company's blocked list. */
export async function blockedRouteCountries(tx: Tx, rfqId: string): Promise<string[]> {
  const blocked = await blockedCountries(tx);
  if (!blocked.length) return [];
  const rows = (await tx.query(
    `SELECT u.country FROM rfq_lane l JOIN ref_unlocode u ON u.code IN (l.origin_locode, l.dest_locode) WHERE l.rfq_id = $1
     UNION SELECT u.country FROM rfq r JOIN ref_unlocode u ON u.code = r.via_hub_locode WHERE r.id = $1`, [rfqId])).rows;
  const here = new Set(rows.map((r) => String(r.country).trim().toUpperCase()));
  return blocked.filter((c) => here.has(c));
}
/** The consignee, shipper and notify party of the RFQ by name, and the country of each (role 'consignee_country' ...) when it is on the company's blocked list. */
export async function rfqNamedParties(tx: Tx, rfqId: string): Promise<Party[]> {
  const rows = (await tx.query(`SELECT role, name, trim(country) AS country FROM rfq_party WHERE rfq_id = $1 ORDER BY CASE role WHEN 'consignee' THEN 1 WHEN 'shipper' THEN 2 ELSE 3 END`, [rfqId])).rows;
  if (!rows.length) return [];
  const blocked = new Set(await blockedCountries(tx));
  const out: Party[] = [];
  for (const r of rows) {
    out.push({ role: r.role as string, name: r.name as string });
    const c = r.country ? String(r.country).trim().toUpperCase() : '';
    if (c && blocked.has(c)) out.push({ role: `${r.role}_country`, name: c });
  }
  return out;
}
/** A role whose name is a country code that is checked against the blocked-country list instead of the sanctions lists. */
const isCountryRole = (role: string): boolean => role === 'country' || role.endsWith('_country');

async function blockedCountries(tx: Tx): Promise<string[]> {
  const v = (await tx.query(`SELECT blocked_countries FROM company_setting`)).rows[0]?.blocked_countries as string[] | string | null | undefined;
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.replace(/[{}]/g, '').split(',') : [];
  return arr.map((c) => c.trim().toUpperCase()).filter(Boolean);
}

async function customerParties(tx: Tx, customerId: string): Promise<Party[]> {
  const c = (await tx.query(`SELECT name FROM customer WHERE id = $1`, [customerId])).rows[0];
  if (!c) return [];
  const contacts = (await tx.query(`SELECT name FROM customer_contact WHERE customer_id = $1 ORDER BY name`, [customerId])).rows;
  return [{ role: 'customer', name: c.name as string }, ...contacts.map((k) => ({ role: 'contact', name: k.name as string }))];
}
async function partnerParties(tx: Tx, partnerId: string): Promise<Party[]> {
  const p = (await tx.query(`SELECT name, contact_name FROM freight_partner WHERE id = $1`, [partnerId])).rows[0];
  if (!p) return [];
  return [{ role: 'partner', name: p.name as string }, ...(p.contact_name ? [{ role: 'contact', name: p.contact_name as string }] : [])];
}

/** Everyone and everything an RFQ screens, each with the subject (the RFQ, its customer, a partner) that owns the result. The RFQ's own contact is among the customer's contacts. */
export async function partiesOfRfq(tx: Tx, rfqId: string): Promise<RfqParty[]> {
  const r = (await tx.query(`SELECT customer_id, contact_id, customer_name_read FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r) throw new SanctionsError('not_found', 'That could not be found.');
  const out: RfqParty[] = [];
  if (r.customer_id) {
    const cu = (await tx.query(`SELECT name FROM customer WHERE id = $1`, [r.customer_id])).rows[0];
    if (cu) out.push({ role: 'customer', name: cu.name, subject: { kind: 'customer', id: r.customer_id } });
    if (r.contact_id) {
      const k = (await tx.query(`SELECT name FROM customer_contact WHERE id = $1`, [r.contact_id])).rows[0];
      if (k) out.push({ role: 'contact', name: k.name, subject: { kind: 'customer', id: r.customer_id } });
    }
  } else if (r.customer_name_read && String(r.customer_name_read).trim().length >= 2) out.push({ role: 'customer', name: r.customer_name_read, subject: { kind: 'rfq', id: rfqId } });
  for (const pid of await rfqPartnerIds(tx, rfqId)) for (const p of (await partnerParties(tx, pid)).slice(0, 1)) out.push({ ...p, subject: { kind: 'partner', id: pid } });
  for (const p of await rfqNamedParties(tx, rfqId)) out.push({ ...p, subject: { kind: 'rfq', id: rfqId } });
  for (const c of await blockedRouteCountries(tx, rfqId)) out.push({ role: 'country', name: c, subject: { kind: 'rfq', id: rfqId } });
  return out;
}

// ── one screening of one subject ──

async function pseudoListId(tx: Tx): Promise<string> {
  const have = (await tx.query(`SELECT id FROM sanction_list WHERE file_sha256 = $1 AND name = '(blocked countries)'`, [PSEUDO_SHA])).rows[0];
  if (have) return have.id as string;
  return (await tx.query(
    `INSERT INTO sanction_list (tenant_id, name, format, file_sha256, entry_count, imported_by, superseded_at) VALUES (app_current_tenant(), '(blocked countries)', 'csv', $1, 0, 'system:sanctions', now()) RETURNING id`, [PSEUDO_SHA])).rows[0].id as string;
}

interface Found { party: Party; listId: string; entryId: string | null; entryName: string; entryHash: string; score: number }

/** Who is told of a possible match: the sanctions reviewers the Owner named, and nobody else (owner's answer, 5 Dec 2026: the Owner gets no sanctions alert). The alert carries no RFQ link: the Owner cannot open RFQs, and a reviewer reads the match on the Sanctions page. */
export async function sanctionsRecipients(tx: Tx): Promise<string[]> {
  return (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND sanctions_reviewer AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows.map((r) => r.id as string);
}
async function ownerAlert(tx: Tx, _rfqId: string | null, text: string): Promise<void> {
  for (const id of await sanctionsRecipients(tx)) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'sanctions', NULL, $2)`, [id, text]);
}

async function screenSubject(
  tx: Tx, actor: string,
  o: { subject: { kind: SubjectKind; id: string }; rfqId: string | null; trigger: Trigger; parties: Party[]; lists: LoadedList[]; threshold: number },
): Promise<ScreenResult> {
  const { subject, lists, threshold } = o;
  const seen = new Set<string>();
  const parties = o.parties.filter((p) => { const k = partyKey(p); if (p.name.trim().length < 1 || seen.has(k)) return false; seen.add(k); return true; });
  const hash = sha(JSON.stringify([subject, parties.map(partyKey).sort(), lists.map((l) => l.id).sort(), threshold]));
  const openNow = async () => Number((await tx.query(`SELECT count(*) AS n FROM sanction_hit WHERE subject_kind = $1 AND subject_id = $2 AND status = 'open'`, [subject.kind, subject.id])).rows[0].n);
  if (o.trigger === 'rfq_change') {
    const last = (await tx.query(`SELECT parties_hash, result FROM sanction_screening WHERE subject_kind = $1 AND subject_id = $2 ORDER BY screened_at DESC, id DESC LIMIT 1`, [subject.kind, subject.id])).rows[0];
    if (last?.parties_hash === hash) return { result: last.result, screeningId: null, open: await openNow(), newHits: 0, parties: parties.length, unchanged: true };
  }

  const found: Found[] = [];
  for (const party of parties) {
    if (isCountryRole(party.role)) { found.push({ party, listId: '', entryId: null, entryName: party.name.toUpperCase(), entryHash: sha(`country:${party.name.toUpperCase()}`), score: 1 }); continue; }
    for (const l of lists) for (const e of l.entries) {
      const m = matchEntry({ role: party.role, name: party.name }, e, threshold);
      if (m) found.push({ party, listId: l.id, entryId: e.entryId, entryName: e.name, entryHash: e.entryHash, score: m.score });
    }
  }
  if (found.some((f) => isCountryRole(f.party.role))) { const pid = await pseudoListId(tx); for (const f of found) if (isCountryRole(f.party.role)) f.listId = pid; }

  const listRefs = lists.map((l) => ({ id: l.id, name: l.name, list_date: l.listDate, imported_at: l.importedAt }));
  const screeningId = (await tx.query(
    `INSERT INTO sanction_screening (tenant_id, subject_kind, subject_id, rfq_id, trigger, parties_hash, lists, threshold, result)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, 'clear') RETURNING id`,
    [subject.kind, subject.id, o.rfqId, o.trigger, hash, JSON.stringify(listRefs), threshold])).rows[0].id as string;

  const fps = new Set<string>();
  let newHits = 0;
  for (const f of found) {
    const fp = hitFingerprint(subject, f.party, f.entryHash);
    fps.add(fp);
    const ins = await tx.query(
      `INSERT INTO sanction_hit (tenant_id, screening_id, subject_kind, subject_id, rfq_id, party_role, party_name, list_id, entry_id, entry_name, entry_hash, score, fingerprint)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (tenant_id, subject_kind, subject_id, fingerprint) DO NOTHING RETURNING id`,
      [screeningId, subject.kind, subject.id, o.rfqId, f.party.role, f.party.name, f.listId, f.entryId, f.entryName, f.entryHash, f.score, fp]);
    if (ins.rowCount) { newHits++; continue; }
    const have = (await tx.query(`SELECT id, status FROM sanction_hit WHERE subject_kind = $1 AND subject_id = $2 AND fingerprint = $3`, [subject.kind, subject.id, fp])).rows[0];
    if (have.status === 'open') await tx.query(`UPDATE sanction_hit SET screening_id = $2, list_id = $3, entry_id = $4, entry_name = $5, score = $6, rfq_id = COALESCE(rfq_id, $7) WHERE id = $1`, [have.id, screeningId, f.listId, f.entryId, f.entryName, f.score, o.rfqId]);
    else if (have.status === 'closed') { // it matched before, was closed when the party or entry went away, and it is back: asked again
      await tx.query(`UPDATE sanction_hit SET status = 'open', decided_by = NULL, decided_at = NULL, note = NULL, screening_id = $2, list_id = $3, entry_id = $4, entry_name = $5, score = $6, rfq_id = COALESCE($7, rfq_id) WHERE id = $1`, [have.id, screeningId, f.listId, f.entryId, f.entryName, f.score, o.rfqId]);
      newHits++;
    } // not_same and confirmed stay as decided: never asked again for the same party and the same entry
  }
  const stale = (await tx.query(`SELECT id, fingerprint FROM sanction_hit WHERE subject_kind = $1 AND subject_id = $2 AND status = 'open'`, [subject.kind, subject.id])).rows.filter((r) => !fps.has(r.fingerprint));
  for (const g of stale) await tx.query(`UPDATE sanction_hit SET status = 'closed', decided_at = now(), note = $2 WHERE id = $1`, [g.id, NO_LONGER]);

  const open = await openNow();
  const result: ScreenResult['result'] = open > 0 ? 'hits' : lists.length ? 'clear' : 'no_lists';
  await tx.query(`UPDATE sanction_screening SET result = $2 WHERE id = $1`, [screeningId, result]);
  await audit(tx, { actor, action: 'sanctions.screened', entity: subject.kind, entityId: subject.id, data: { trigger: o.trigger, result, parties: parties.length, lists: lists.map((l) => `${l.name} ${l.listDate ?? ''}`.trim()), new_hits: newHits, open, closed: stale.length } });
  if (newHits) {
    const ref = o.rfqId ? ((await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [o.rfqId])).rows[0]?.reference as string | undefined) : undefined;
    await ownerAlert(tx, o.rfqId, `${ref ? `${ref}: ` : ''}A possible sanctions match is waiting for review.`);
  }
  return { result, screeningId, open, newHits, parties: parties.length, unchanged: false };
}

async function settings(tx: Tx): Promise<{ threshold: number }> {
  return { threshold: Number((await tx.query(`SELECT sanctions_review_threshold AS t FROM company_setting`)).rows[0]?.t ?? 0.88) };
}

/** Screens everything an RFQ rests on (see the top of this file) against the lists loaded now. Safe to repeat: a decided hit is not asked again. */
export async function screenRfq(tx: Tx, actor: string, rfqId: string, trigger: Trigger = 'manual'): Promise<ScreenResult> {
  const r = (await tx.query(`SELECT customer_id, customer_name_read FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r) throw new SanctionsError('not_found', 'That could not be found.');
  const lists = await loadActiveLists(tx);
  const { threshold } = await settings(tx);
  const base = { rfqId, trigger, lists, threshold };
  const own: Party[] = [];
  if (!r.customer_id && r.customer_name_read && String(r.customer_name_read).trim().length >= 2) own.push({ role: 'customer', name: r.customer_name_read });
  own.push(...await rfqNamedParties(tx, rfqId));   // consignee, shipper, notify party (and the blocked country of each)
  for (const c of await blockedRouteCountries(tx, rfqId)) own.push({ role: 'country', name: c });
  const runs: ScreenResult[] = [await screenSubject(tx, actor, { ...base, subject: { kind: 'rfq', id: rfqId }, parties: own })];
  if (r.customer_id) runs.push(await screenSubject(tx, actor, { ...base, subject: { kind: 'customer', id: r.customer_id }, parties: await customerParties(tx, r.customer_id) }));
  const partnerIds = await rfqPartnerIds(tx, rfqId);
  for (const pid of partnerIds) runs.push(await screenSubject(tx, actor, { ...base, subject: { kind: 'partner', id: pid }, parties: await partnerParties(tx, pid) }));
  const open = (await tx.query(`SELECT count(*) AS n FROM sanction_hit h WHERE h.status = 'open' AND ${MEMBER_SQL}`, [rfqId, partnerIds])).rows[0].n;
  const result = Number(open) > 0 ? 'hits' : lists.length ? 'clear' : 'no_lists';
  return { result, screeningId: runs[0]!.screeningId, open: Number(open), newHits: runs.reduce((n, x) => n + x.newHits, 0), parties: runs.reduce((n, x) => n + x.parties, 0), unchanged: runs.every((x) => x.unchanged) };
}

/** Called by the API after a customer is created or renamed (and after a list import for customers not yet screened against the new version). */
export async function screenCustomer(tx: Tx, actor: string, customerId: string, trigger: Trigger = 'create'): Promise<ScreenResult> {
  if (!(await tx.query(`SELECT 1 FROM customer WHERE id = $1`, [customerId])).rowCount) throw new SanctionsError('not_found', 'That could not be found.');
  return screenSubject(tx, actor, { subject: { kind: 'customer', id: customerId }, rfqId: null, trigger, parties: await customerParties(tx, customerId), lists: await loadActiveLists(tx), threshold: (await settings(tx)).threshold });
}

/** Called by the API after a freight partner is created or renamed. */
export async function screenPartner(tx: Tx, actor: string, partnerId: string, trigger: Trigger = 'create'): Promise<ScreenResult> {
  if (!(await tx.query(`SELECT 1 FROM freight_partner WHERE id = $1`, [partnerId])).rowCount) throw new SanctionsError('not_found', 'That could not be found.');
  return screenSubject(tx, actor, { subject: { kind: 'partner', id: partnerId }, rfqId: null, trigger, parties: await partnerParties(tx, partnerId), lists: await loadActiveLists(tx), threshold: (await settings(tx)).threshold });
}

/** After a list import: every OPEN RFQ again, then every customer and partner not yet screened against a list version. Returns the counts. */
export async function rescreenAfterImport(tx: Tx, actor: string, listId: string): Promise<{ rfqs: number; customers: number; partners: number; newHits: number }> {
  const out = { rfqs: 0, customers: 0, partners: 0, newHits: 0 };
  for (const r of (await tx.query(`SELECT id FROM rfq WHERE status = 'open' ORDER BY created_at`)).rows) { const s = await screenRfq(tx, actor, r.id, 'list_import'); out.rfqs++; out.newHits += s.newHits; }
  const screened = (kind: string) => `NOT EXISTS (SELECT 1 FROM sanction_screening s WHERE s.subject_kind = '${kind}' AND s.subject_id = x.id AND s.lists @> $1::jsonb)`;
  const needle = JSON.stringify([{ id: listId }]);
  for (const c of (await tx.query(`SELECT x.id FROM customer x WHERE ${screened('customer')}`, [needle])).rows) { const s = await screenCustomer(tx, actor, c.id, 'list_import'); out.customers++; out.newHits += s.newHits; }
  for (const p of (await tx.query(`SELECT x.id FROM freight_partner x WHERE x.active AND ${screened('partner')}`, [needle])).rows) { const s = await screenPartner(tx, actor, p.id, 'list_import'); out.partners++; out.newHits += s.newHits; }
  return out;
}

// ── reading hits ──

/** Hits that belong to an RFQ: its own, its customer's, its partners'. $1 = the RFQ id, $2 = the partner ids (uuid[]). Any subject kind that is not known is matched by its rfq_id, so it can still block. */
export const MEMBER_SQL = `(
  (h.subject_kind = 'rfq' AND h.subject_id = $1::uuid)
  OR (h.subject_kind = 'customer' AND h.subject_id = (SELECT customer_id FROM rfq WHERE id = $1::uuid))
  OR (h.subject_kind = 'partner' AND h.subject_id = ANY($2::uuid[]))
  OR (h.subject_kind NOT IN ('rfq', 'customer', 'partner') AND h.rfq_id = $1::uuid))`;

export interface HitView {
  id: string; status: 'open' | 'not_same' | 'confirmed' | 'closed'; subjectKind: string; subjectId: string; rfqId: string | null;
  partyRole: string; partyName: string; entryName: string; entryRef: string | null; entryType: string | null; entryCountry: string | null; remarks: string | null;
  listId: string; listName: string; listDate: string | null; score: number; note: string | null; decidedBy: string | null; decidedAt: Date | null; createdAt: Date;
}
export const HIT_SELECT = `SELECT h.id, h.status, h.subject_kind, h.subject_id, h.rfq_id, h.party_role, h.party_name, h.entry_name, h.score::float8 AS score, h.note, h.decided_by, h.decided_at, h.created_at,
  l.id AS list_id, l.name AS list_name, to_char(l.list_date, 'YYYY-MM-DD') AS list_date, e.ref AS entry_ref, e.type AS entry_type, e.country AS entry_country, e.remarks
  FROM sanction_hit h JOIN sanction_list l ON l.id = h.list_id AND l.tenant_id = h.tenant_id LEFT JOIN sanction_entry e ON e.id = h.entry_id AND e.tenant_id = h.tenant_id`;
export const hitView = (r: Record<string, any>): HitView => ({
  id: r.id, status: r.status, subjectKind: r.subject_kind, subjectId: r.subject_id, rfqId: r.rfq_id, partyRole: r.party_role, partyName: r.party_name, entryName: r.entry_name, entryRef: r.entry_ref, entryType: r.entry_type,
  entryCountry: r.entry_country, remarks: r.remarks, listId: r.list_id, listName: r.list_name, listDate: r.list_date, score: Number(r.score), note: r.note, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
});
export async function getHit(tx: Tx, id: string): Promise<HitView | null> {
  const r = (await tx.query(`${HIT_SELECT} WHERE h.id = $1`, [id])).rows[0];
  return r ? hitView(r) : null;
}
