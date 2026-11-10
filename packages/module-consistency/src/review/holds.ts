/**
 * Held values and reconciliation (D-43). A critical value extraction held back (below the auto-apply threshold) is
 * sorted by what the other documents say, using the rules engine's own verdicts:
 *
 *   agrees    a compare rule finds it equal to the confident agreed value: accepted for checking. Its hold is lifted
 *             (the review item for it closes), and the hold reason is kept in the audit trail (and on the case
 *             timeline). It still never raises a finding by itself.
 *   check     a compare rule suppressed it (it disagrees, or there is no confident value to compare with), or no other
 *             document carries the field: a person checks this reading. C4 is unchanged: no finding is raised from a
 *             held value; the card asks for the reading, not about a discrepancy.
 */
import type { Tx } from '@marsa/db';
import { audit, type Rule } from '@marsa/kernel';
import { compareSpec, evaluate } from '../reconcile/engine.ts';
import { loadSnapshot } from '../reconcile/run.ts';
import { AUTO_APPLY_THRESHOLD as AUTO_APPLY } from '../extract/postprocess.ts';

export interface HeldValue {
  documentId: string;
  docType: string;
  taskId: string;
  path: string;
  fieldId: string | null;
  raw: string | null;
  reasons: string[];
}

export interface HeldTriage {
  agrees: Array<HeldValue & { ruleIds: string[] }>;
  check: Array<HeldValue & { why: 'disagrees' | 'only_document'; ruleId: string | null; detail: Record<string, unknown> | null }>;
}

const base = (p: string) => p.replace(/\[\d+\]/g, '[*]');

/** Every held critical value on a shipment's documents, sorted into agrees / check. Reads only. */
export async function triageHolds(tx: Tx, rules: Rule[], now: Date, tenantId: string, shipmentId: string): Promise<HeldTriage> {
  const ship = (await tx.query(`SELECT * FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
  if (!ship) return { agrees: [], check: [] };
  const held = (await tx.query(
    `SELECT t.id AS task_id, d.id AS document_id, d.doc_type, x->>'path' AS path, x->'reasons' AS reasons,
            (SELECT f.id FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
             WHERE v.document_id = d.id AND f.path = x->>'path' AND f.superseded_at IS NULL ORDER BY v.version_no DESC, f.id DESC LIMIT 1) AS field_id,
            (SELECT f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
             WHERE v.document_id = d.id AND f.path = x->>'path' AND f.superseded_at IS NULL ORDER BY v.version_no DESC, f.id DESC LIMIT 1) AS raw
     FROM review_task t JOIN document d ON d.id = t.document_id, jsonb_array_elements(t.reason->'fields') x
     WHERE d.shipment_id = $1 AND t.kind = 'extraction_review' AND t.state = 'open' AND t.reason->>'reason' = 'critical_fields_below_threshold'`,
    [shipmentId])).rows;
  if (!held.length) return { agrees: [], check: [] };

  const snap = await loadSnapshot(tx, { now: () => now } as never, tenantId, ship);
  const outcomes = evaluate(rules, snap);
  const compareRules = rules.filter((r) => r.enabled && ['field_compare', 'tolerance_band', 'strict_text'].includes(r.type));
  const out: HeldTriage = { agrees: [], check: [] };
  for (const h of held) {
    const v: HeldValue = { documentId: h.document_id, docType: h.doc_type, taskId: h.task_id, path: h.path, fieldId: h.field_id, raw: h.raw, reasons: h.reasons ?? [] };
    const ruleIds = compareRules.filter((r) => base(compareSpec(r as never).field) === base(h.path)).map((r) => r.id);
    const mine = outcomes.filter((o) => ruleIds.includes(o.ruleId) && o.subjectKey === h.doc_type);
    const suppressed = mine.find((o) => o.status === 'suppressed');
    const finding = mine.find((o) => o.status === 'finding');
    if (suppressed && suppressed.status === 'suppressed') {
      out.check.push({ ...v, why: 'disagrees', ruleId: suppressed.ruleId, detail: suppressed.detail });
    } else if (finding) {
      // Already a finding (another document is the odd one, judged on confident values): nothing to check here.
      out.agrees.push({ ...v, ruleIds });
    } else if (mine.some((o) => o.status === 'satisfied')) {
      out.agrees.push({ ...v, ruleIds });
    } else {
      // No rule compares this document for this field. Compare it directly with the confident values the other
      // documents carry (normalised, exact); only when none carries the field is it the only document.
      const mineField = snap.fields.find((f) => f.documentId === h.document_id && f.path === h.path);
      const others = snap.fields.filter((f) => f.documentId !== h.document_id && base(f.path) === base(h.path) && f.confidence >= AUTO_APPLY && f.norm);
      if (!others.length || !mineField?.norm) {
        out.check.push({ ...v, why: 'only_document', ruleId: null, detail: null });
      } else {
        const counts = new Map<string, { n: number; raw: string | null }>();
        for (const o of others) {
          const k = JSON.stringify(o.norm);
          counts.set(k, { n: (counts.get(k)?.n ?? 0) + 1, raw: o.raw });
        }
        const [top, agreedAt] = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)[0]!;
        if (top === JSON.stringify(mineField.norm)) out.agrees.push({ ...v, ruleIds: [] });
        else out.check.push({ ...v, why: 'disagrees', ruleId: null, detail: { subject: mineField.raw, agreed: agreedAt.raw } });
      }
    }
  }
  return out;
}

/**
 * Lifts the hold on every value that agrees: it leaves its review item, the item closes when nothing is left on it,
 * and the document then counts as applied. The hold reason is kept in the audit entry (field.accepted_for_checking).
 * Idempotent. Returns how many values were accepted.
 */
export async function acceptAgreeingHolds(tx: Tx, triage: HeldTriage, actor: string): Promise<number> {
  const byTask = new Map<string, HeldTriage['agrees']>();
  for (const a of triage.agrees) (byTask.get(a.taskId) ?? byTask.set(a.taskId, []).get(a.taskId)!).push(a);
  let n = 0;
  for (const [taskId, vs] of byTask) {
    const t = (await tx.query(`SELECT reason, document_id FROM review_task WHERE id = $1 AND state = 'open' FOR UPDATE`, [taskId])).rows[0];
    if (!t) continue;
    const paths = new Set(vs.map((v) => v.path));
    const left = (t.reason.fields ?? []).filter((f: { path: string }) => !paths.has(f.path));
    for (const v of vs) {
      await audit(tx, {
        actor, action: 'field.accepted_for_checking', entity: 'extracted_field', entityId: v.fieldId,
        data: { document_id: v.documentId, path: v.path, value: v.raw, hold_reasons: v.reasons, agreed_by: v.ruleIds },
      });
      n++;
    }
    if (left.length) {
      await tx.query(`UPDATE review_task SET reason = jsonb_set(reason, '{fields}', $2::jsonb) WHERE id = $1`, [taskId, JSON.stringify(left)]);
    } else {
      await tx.query(`UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $2 WHERE id = $1`, [taskId, actor]);
      const open = Number((await tx.query(`SELECT count(*) FROM review_task WHERE document_id = $1 AND state = 'open'`, [t.document_id])).rows[0].count);
      if (!open) await tx.query(`UPDATE document SET status = 'applied' WHERE id = $1 AND status = 'review'`, [t.document_id]);
    }
  }
  return n;
}
