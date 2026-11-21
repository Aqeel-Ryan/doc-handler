import type { Db, Tx } from '@marsa/db';
import { withTenant, withoutViewer } from '@marsa/db';
import { audit, DOC_TYPES, DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';
import { langOf } from '../phase8/config.ts';
import { alertTask } from '../phase8/notices.ts';
import { WorkflowError } from '../jobs.ts';

/**
 * Expected-document deadlines. A rule says "document type X is expected by (an anchor) minus N hours", per company. The anchor is a cut-off or date on the shipment (si_cutoff, vgm_cutoff,
 * etd, eta_final...) or the time a milestone was recorded ('milestone:gate_in'). When the time comes and the document is not on the shipment, a TASK is raised for the people who work the file and
 * a chase to the customer is DRAFTED (never sent). One hit per rule and shipment. Rules start DISABLED: the VGM rule ships as a disabled example, and a company switches it on.
 */
export const DEADLINE_ANCHORS = ['si_cutoff', 'cfs_cutoff', 'vgm_cutoff', 'cy_cutoff', 'doc_cutoff', 'etd', 'eta_pod', 'eta_final', 'last_free_day'] as const;
export interface DocDeadlineRuleIn { name: string; docType: string; anchorKind: string; hoursBefore: number; direction?: 'any' | 'import' | 'export'; chase?: boolean }
export const EXAMPLES: Array<DocDeadlineRuleIn & { name: string }> = [{ name: 'VGM declaration, 24 hours before the VGM cut-off (example)', docType: 'vgm_declaration', anchorKind: 'vgm_cutoff', hoursBefore: 24, direction: 'export', chase: true }];

const validAnchor = (a: string) => (DEADLINE_ANCHORS as readonly string[]).includes(a) || /^milestone:[a-z_]+$/.test(a);
export function checkDocDeadlineRule(i: DocDeadlineRuleIn): void {
  if (i.name.trim().length < 2 || i.name.length > 120) throw new WorkflowError('invalid', 'Name the rule.');
  if (!(DOC_TYPES as readonly string[]).includes(i.docType)) throw new WorkflowError('invalid', 'Choose a document type MARSA reads.');
  if (!validAnchor(i.anchorKind)) throw new WorkflowError('invalid', 'The anchor is a cut-off or date (for example vgm_cutoff, si_cutoff, etd, eta_final) or milestone:<kind>.');
  if (!Number.isInteger(i.hoursBefore) || i.hoursBefore < 0 || i.hoursBefore > 2160) throw new WorkflowError('invalid', 'Hours before: 0 to 2160 (90 days).');
}
export async function listDocDeadlineRules(tx: Tx): Promise<Array<Record<string, any>>> {
  // The example is added once, DISABLED, the first time the company looks.
  if (!(await tx.query(`SELECT 1 FROM doc_deadline_rule WHERE example`)).rows[0]) for (const e of EXAMPLES) await tx.query(`INSERT INTO doc_deadline_rule (tenant_id, name, doc_type, anchor_kind, hours_before, direction, chase, enabled, example, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, false, true, 'system:example')`, [e.name, e.docType, e.anchorKind, e.hoursBefore, e.direction, e.chase]);
  return (await tx.query(`SELECT id, name, doc_type, anchor_kind, hours_before, direction, chase, enabled, example, (SELECT count(*)::int FROM doc_deadline_hit h WHERE h.rule_id = r.id) AS hits FROM doc_deadline_rule r ORDER BY example, created_at`)).rows;
}
export async function createDocDeadlineRule(tx: Tx, actor: string, i: DocDeadlineRuleIn): Promise<string> {
  checkDocDeadlineRule(i);
  const id = (await tx.query(`INSERT INTO doc_deadline_rule (tenant_id, name, doc_type, anchor_kind, hours_before, direction, chase, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`, [i.name.trim(), i.docType, i.anchorKind, i.hoursBefore, i.direction ?? 'any', i.chase ?? true, actor])).rows[0].id as string;
  await audit(tx, { actor, action: 'doc_deadline.created', entity: 'doc_deadline_rule', entityId: id, data: { doc_type: i.docType, anchor: i.anchorKind, hours: i.hoursBefore } });
  return id;
}
export async function updateDocDeadlineRule(tx: Tx, actor: string, id: string, p: Partial<DocDeadlineRuleIn> & { enabled?: boolean }): Promise<void> {
  const cur = (await tx.query(`SELECT name, doc_type, anchor_kind, hours_before, direction, chase FROM doc_deadline_rule WHERE id = $1`, [id])).rows[0];
  if (!cur) throw new WorkflowError('not_found', 'Not found.');
  const next = { name: p.name ?? cur.name, docType: p.docType ?? cur.doc_type, anchorKind: p.anchorKind ?? cur.anchor_kind, hoursBefore: p.hoursBefore ?? cur.hours_before, direction: p.direction ?? cur.direction, chase: p.chase ?? cur.chase };
  checkDocDeadlineRule(next);
  await tx.query(`UPDATE doc_deadline_rule SET name = $2, doc_type = $3, anchor_kind = $4, hours_before = $5, direction = $6, chase = $7, enabled = COALESCE($8, enabled) WHERE id = $1`, [id, next.name.trim(), next.docType, next.anchorKind, next.hoursBefore, next.direction, next.chase, p.enabled ?? null]);
  await audit(tx, { actor, action: p.enabled == null ? 'doc_deadline.changed' : p.enabled ? 'doc_deadline.enabled' : 'doc_deadline.disabled', entity: 'doc_deadline_rule', entityId: id, data: {} });
}

const draft = (docLabel: string, ref: string, when: string, ar: boolean) => ar
  ? { subject: `مطلوب مستند: ${docLabel} (${ref})`, body: `عزيزنا العميل،\n\nنحتاج إلى ${docLabel} للشحنة ${ref} قبل ${when}. نرجو إرساله بالرد على هذه الرسالة.\n\nشكراً لكم.` }
  : { subject: `Document needed: ${docLabel} (${ref})`, body: `Dear customer,\n\nWe need the ${docLabel} for shipment ${ref} by ${when}. Please send it by replying to this email.\n\nThank you.` };

export interface Raised { rule: string; shipment: string; drafted: boolean }
/** Looks at every enabled rule and every open shipment; raises what is due. Idempotent: one hit per rule and shipment. */
export async function docDeadlinesTick(db: Db, tenantId: string, now: Date = new Date()): Promise<Raised[]> {
  return withoutViewer(() => withTenant(db, tenantId, async (tx) => {
    const out: Raised[] = [];
    const rules = (await tx.query(`SELECT * FROM doc_deadline_rule WHERE enabled`)).rows;
    for (const r of rules) {
      const milestone = /^milestone:(.+)$/.exec(r.anchor_kind)?.[1];
      const rows = (milestone
        ? await tx.query(`SELECT s.id, s.reference, m.occurred_at AS anchor FROM shipment s JOIN LATERAL (SELECT occurred_at FROM shipment_milestone WHERE shipment_id = s.id AND kind = $1 ORDER BY occurred_at LIMIT 1) m ON true WHERE s.archived_at IS NULL AND ($2 = 'any' OR s.direction = $2)`, [milestone, r.direction])
        : await tx.query(`SELECT s.id, s.reference, d.due_at AS anchor FROM shipment s JOIN deadline d ON d.shipment_id = s.id AND d.kind = $1 WHERE s.archived_at IS NULL AND ($2 = 'any' OR s.direction = $2)`, [r.anchor_kind, r.direction])).rows;
      for (const s of rows) {
        const anchor = new Date(s.anchor), due = new Date(anchor.getTime() - r.hours_before * 3_600_000);
        if (now < due || now.getTime() - anchor.getTime() > 14 * 86_400_000) continue;       // not yet, or long past (an old file is not chased)
        if ((await tx.query(`SELECT 1 FROM document WHERE shipment_id = $1 AND doc_type = $2 AND status <> 'rejected' LIMIT 1`, [s.id, r.doc_type])).rows[0]) continue;
        const hit = await tx.query(`INSERT INTO doc_deadline_hit (tenant_id, rule_id, shipment_id, due_at) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`, [r.id, s.id, due]);
        if (!hit.rowCount) continue;
        const label = DOC_TYPE_LABEL[r.doc_type as DocType] ?? r.doc_type;
        const job = (await tx.query(`SELECT id, customer_name, customer_email, assignee_user_id FROM job WHERE shipment_id = $1 AND status = 'open' ORDER BY created_at LIMIT 1`, [s.id])).rows[0];
        let drafted = false;
        if (r.chase && job?.customer_email) {
          const m = draft(label, s.reference, anchor.toISOString().slice(0, 16).replace('T', ' ') + ' UTC', langOf(job.customer_name) === 'ar');
          drafted = !!(await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'document_request', $2, $3, $4, 'service:expected-documents') ON CONFLICT DO NOTHING`, [job.id, [job.customer_email], m.subject, m.body])).rowCount;
        }
        await tx.query(`UPDATE doc_deadline_hit SET drafted = $2 WHERE id = $1`, [hit.rows[0].id, drafted]);
        const people = job?.assignee_user_id ? [job.assignee_user_id as string] : (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role IN ('owner', 'manager', 'operations')`)).rows.map((x) => x.id as string);
        const title = `${label} is expected on ${s.reference} by ${due.toISOString().slice(0, 16).replace('T', ' ')} UTC and is not there${drafted ? '. A chase to the customer is drafted: read it and send it' : job?.customer_email ? '' : '. There is no customer email on file to chase'}.`;
        for (const uid of people) { await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, 'service:expected-documents')`, [uid, title.slice(0, 300), `/shipments/${s.id}`]); await alertTask(tx, uid, title, `/shipments/${s.id}`); }
        await audit(tx, { actor: 'service:expected-documents', action: 'doc_deadline.raised', entity: 'shipment', entityId: s.id, data: { rule: r.name, doc_type: r.doc_type, drafted } });
        out.push({ rule: r.name, shipment: s.reference, drafted });
      }
    }
    return out;
  }));
}
