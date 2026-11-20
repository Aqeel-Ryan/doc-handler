import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';
import { matchEntry, normalizeName, type ListedEntry, type Match, type Subject } from './match.ts';

/**
 * Screening a shipment's parties against the company's active lists.
 *  - Who is screened: the shipper, consignee and notify party read from the documents, the customer of the job, and the vessel (by name and IMO).
 *  - Every screening is stored with the list versions and dates it used (even when clear, and even when there were no lists): "screened against X version Y dated Z".
 *  - A hit is a CANDIDATE for a person to decide. An open hit blocks everything outbound on the shipment (the ApprovalGate refuses; see guard.ts) until a named person with the
 *    right decides it: not the same party (false positive), or released with a written reason. Both are audited with the person's name.
 *  - A decided hit stays decided (same shipment, party, list entry); the same entry in a newer list version does not come back. A hit that no longer matches (the party changed)
 *    closes itself and says so.
 * No lists imported: the screening says "no lists", blocks nothing, and the shipment screen says screening was not done.
 */
export interface ScreenResult { result: 'clear' | 'hit' | 'no_lists' | 'unchanged'; screeningId: string | null; open: number; newHits: number; subjects: number }

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const subjectKey = (s: Subject) => `${s.role}|${normalizeName(s.name)}|${(s.idNo ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`;

export async function partiesOf(tx: Tx, shipmentId: string): Promise<Subject[]> {
  const out = new Map<string, Subject>();
  const add = (s: Subject) => { if (s.name.trim().length >= 2) out.set(subjectKey(s), { ...s, name: s.name.trim() }); };
  const fields = (await tx.query(
    `SELECT f.path, f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
     WHERE d.shipment_id = $1 AND f.superseded_at IS NULL AND f.value_raw IS NOT NULL
       AND v.version_no = (SELECT max(version_no) FROM document_version x WHERE x.document_id = d.id)
       AND f.path ~ '^parties\\.[a-z_]+_(name|cr_no)$'`, [shipmentId])).rows as Array<{ path: string; value_raw: string }>;
  const ids = new Map<string, string>();
  for (const f of fields) { const m = /^parties\.([a-z_]+)_cr_no$/.exec(f.path); if (m) ids.set(m[1]!, f.value_raw); }
  for (const f of fields) { const m = /^parties\.([a-z_]+)_name$/.exec(f.path); if (m) add({ role: m[1]!, name: f.value_raw, idNo: ids.get(m[1]!) ?? null }); }
  for (const j of (await tx.query(`SELECT customer_name FROM job WHERE shipment_id = $1 AND customer_name IS NOT NULL`, [shipmentId])).rows) add({ role: 'customer', name: j.customer_name });
  for (const l of (await tx.query(`SELECT vessel, imo FROM shipment_leg WHERE shipment_id = $1`, [shipmentId])).rows) if (l.vessel) add({ role: 'vessel', name: l.vessel, idNo: l.imo });
  return [...out.values()];
}

interface ActiveList { id: string; name: string; version: string; list_date: string; entries: ListedEntry[] }
async function activeLists(tx: Tx): Promise<ActiveList[]> {
  const lists = (await tx.query(`SELECT id, name, version, to_char(list_date, 'YYYY-MM-DD') AS list_date FROM sanction_list WHERE status = 'active' ORDER BY lower(name)`)).rows as Array<Omit<ActiveList, 'entries'>>;
  const out: ActiveList[] = [];
  for (const l of lists) {
    const rows = (await tx.query(`SELECT id, ref, kind, name, aliases, id_numbers, country FROM sanction_entry WHERE list_id = $1`, [l.id])).rows;
    out.push({ ...l, entries: rows.map((r) => ({ id: r.id, ref: r.ref, kind: r.kind, name: r.name, aliases: r.aliases, idNumbers: r.id_numbers, country: r.country })) });
  }
  return out;
}

export async function screenShipment(db: Db, tenantId: string, shipmentId: string, actor: string, now: Date = new Date(), o: { force?: boolean } = {}): Promise<ScreenResult> {
  return withTenant(db, tenantId, async (tx) => {
    const ship = (await tx.query(`SELECT reference FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
    if (!ship) throw new WorkflowError('not_found', 'Not found.');
    const subjects = await partiesOf(tx, shipmentId);
    const lists = await activeLists(tx);
    const threshold = Number((await tx.query(`SELECT sanctions_review_threshold AS t FROM company_setting`)).rows[0]?.t ?? 0.88);
    const listRefs = lists.map((l) => ({ list: l.name, version: l.version, list_date: l.list_date, id: l.id }));
    const hash = sha(JSON.stringify([subjects.map(subjectKey).sort(), listRefs.map((l) => l.id).sort(), threshold]));
    const last = (await tx.query(`SELECT parties_hash FROM sanction_screening WHERE shipment_id = $1 ORDER BY screened_at DESC LIMIT 1`, [shipmentId])).rows[0];
    const open0 = Number((await tx.query(`SELECT count(*) AS n FROM sanction_hit WHERE shipment_id = $1 AND status = 'open'`, [shipmentId])).rows[0].n);
    if (!o.force && last?.parties_hash === hash) return { result: 'unchanged', screeningId: null, open: open0, newHits: 0, subjects: subjects.length };

    const found: Array<{ s: Subject; l: ActiveList; m: Match }> = [];
    for (const s of subjects) for (const l of lists) for (const e of l.entries) { const m = matchEntry(s, e, threshold); if (m) found.push({ s, l, m }); }
    const result = !lists.length ? 'no_lists' : found.length ? 'hit' : 'clear';
    const scr = (await tx.query(
      `INSERT INTO sanction_screening (tenant_id, shipment_id, parties_hash, subjects, lists, threshold, result, screened_at, screened_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [shipmentId, hash, JSON.stringify(subjects.map((s) => ({ role: s.role, name: s.name, id_no: s.idNo ?? null }))), JSON.stringify(listRefs), threshold, result, now, actor])).rows[0].id as string;

    const fps = new Set<string>();
    let newHits = 0;
    for (const { s, l, m } of found) {
      const fp = sha(`${subjectKey(s)}|${l.name.toLowerCase()}|${m.entry.ref}`);
      fps.add(fp);
      const ins = await tx.query(
        `INSERT INTO sanction_hit (tenant_id, shipment_id, screening_id, fingerprint, subject_role, subject_name, list_name, list_version, list_date, entry_ref, entry_name, matched_on, matched_text, score)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (shipment_id, fingerprint) DO NOTHING RETURNING id`,
        [shipmentId, scr, fp, s.role, s.name, l.name, l.version, l.list_date, m.entry.ref, m.entry.name, m.matchedOn, m.matchedText, m.score]);
      if (ins.rowCount) newHits++;
      else await tx.query(`UPDATE sanction_hit SET screening_id = $2, score = $3 WHERE shipment_id = $1 AND fingerprint = $4 AND status = 'open'`, [shipmentId, scr, m.score, fp]);
    }
    // an open hit that no longer matches (the party was corrected) closes itself, and says so
    const gone = (await tx.query(`SELECT id, fingerprint FROM sanction_hit WHERE shipment_id = $1 AND status = 'open'`, [shipmentId])).rows.filter((r) => !fps.has(r.fingerprint));
    for (const g of gone) await tx.query(`UPDATE sanction_hit SET status = 'no_longer_matches', decided_by = 'system:screening', decided_at = $2, decision_note = 'The party or the list changed: this no longer matches.' WHERE id = $1`, [g.id, now]);
    const open = Number((await tx.query(`SELECT count(*) AS n FROM sanction_hit WHERE shipment_id = $1 AND status = 'open'`, [shipmentId])).rows[0].n);
    await audit(tx, { actor, action: 'sanctions.screened', entity: 'shipment', entityId: shipmentId, data: { result, subjects: subjects.length, lists: listRefs.map((l) => `${l.list} ${l.version}`), new_hits: newHits, open } });
    if (newHits) await alertPeople(tx, shipmentId, ship.reference, newHits, now);
    return { result, screeningId: scr, open, newHits, subjects: subjects.length };
  });
}

async function alertPeople(tx: Tx, shipmentId: string, reference: string, hits: number, now: Date) {
  const ids = new Set<string>();
  for (const r of (await tx.query(`SELECT DISTINCT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL`, [shipmentId])).rows) ids.add(r.user_id);
  for (const r of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (role IN ('owner', 'manager') OR 'sanctions_officer' = ANY(capabilities))`)).rows) ids.add(r.id);
  for (const id of ids) {
    await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data, created_at) VALUES (app_current_tenant(), $1, 'sanctions_hit', $2, $3, $4)`, [id, shipmentId, JSON.stringify({ reference, hits }), now]);
  }
}

/** Screens every live shipment (after a list is imported, or on a timer). Shipments whose parties and lists have not changed are skipped. */
export async function rescreenAll(db: Db, tenantId: string, actor: string, now: Date = new Date()): Promise<{ screened: number; hits: number; open: number }> {
  const ids = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT id FROM shipment WHERE deleted_at IS NULL AND archived_at IS NULL`))).rows.map((r) => r.id as string);
  const out = { screened: 0, hits: 0, open: 0 };
  for (const id of ids) {
    const r = await screenShipment(db, tenantId, id, actor, now).catch(() => null);
    if (!r || r.result === 'unchanged') continue;
    out.screened++; out.hits += r.newHits; out.open += r.open;
  }
  return out;
}

export interface HitRow { id: string; shipment_id: string; subject_role: string; subject_name: string; list_name: string; list_version: string; list_date: string; entry_ref: string; entry_name: string; matched_on: string; matched_text: string; score: number; status: string; decided_by: string | null; decided_at: Date | null; decision_note: string | null; created_at: Date }
const HIT_COLS = `id, shipment_id, subject_role, subject_name, list_name, list_version, to_char(list_date, 'YYYY-MM-DD') AS list_date, entry_ref, entry_name, matched_on, matched_text, score::float8 AS score, status, decided_by, decided_at, decision_note, created_at`;

export async function shipmentHits(tx: Tx, shipmentId: string): Promise<HitRow[]> {
  return (await tx.query(`SELECT ${HIT_COLS} FROM sanction_hit WHERE shipment_id = $1 ORDER BY (status = 'open') DESC, score DESC, created_at`, [shipmentId])).rows;
}
export async function openHits(tx: Tx): Promise<Array<HitRow & { reference: string }>> {
  return (await tx.query(`SELECT h.id, h.shipment_id, h.subject_role, h.subject_name, h.list_name, h.list_version, to_char(h.list_date, 'YYYY-MM-DD') AS list_date, h.entry_ref, h.entry_name, h.matched_on, h.matched_text, h.score::float8 AS score, h.status, h.decided_by, h.decided_at, h.decision_note, h.created_at, s.reference
    FROM sanction_hit h JOIN shipment s ON s.id = h.shipment_id WHERE h.status = 'open' ORDER BY h.score DESC, h.created_at`)).rows;
}
export async function lastScreening(tx: Tx, shipmentId: string) {
  return (await tx.query(`SELECT id, result, screened_at, screened_by, lists, threshold::float8 AS threshold, jsonb_array_length(subjects) AS subjects FROM sanction_screening WHERE shipment_id = $1 ORDER BY screened_at DESC LIMIT 1`, [shipmentId])).rows[0] ?? null;
}

/** The named person decides one hit. They must say why, in words; the decision is audited with their name and kept on the hit. */
export async function decideHit(tx: Tx, actor: { label: string }, hitId: string, decision: 'false_positive' | 'released', note: string): Promise<HitRow> {
  const text = note.trim();
  if (text.length < 10) throw new WorkflowError('invalid', 'Say why, in a sentence (at least 10 characters). The reason is kept with your name.');
  const h = (await tx.query(`SELECT id, shipment_id, status FROM sanction_hit WHERE id = $1 FOR UPDATE`, [hitId])).rows[0];
  if (!h) throw new WorkflowError('not_found', 'Not found.');
  if (h.status !== 'open') throw new WorkflowError('conflict', 'This hit was already decided.');
  const row = (await tx.query(`UPDATE sanction_hit SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1 RETURNING ${HIT_COLS}`, [hitId, decision, actor.label, text.slice(0, 500)])).rows[0];
  await audit(tx, { actor: actor.label, action: decision === 'released' ? 'sanctions.hit_released' : 'sanctions.hit_false_positive', entity: 'shipment', entityId: h.shipment_id, data: { hit_id: hitId, note: text.slice(0, 200) } });
  return row;
}

/** Is outbound blocked on this shipment, and why? */
export async function shipmentBlock(tx: Tx, shipmentId: string): Promise<string | null> {
  const n = Number((await tx.query(`SELECT count(*) AS n FROM sanction_hit WHERE shipment_id = $1 AND status = 'open'`, [shipmentId])).rows[0].n);
  return n ? `Sanctions screening found ${n} possible match${n === 1 ? '' : 'es'} on this shipment. Nothing can be sent or exported for it until a named person with the right reviews and releases it (Shipment file > Sanctions).` : null;
}
