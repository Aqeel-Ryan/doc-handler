import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { actorNames, audit, customerKey, productKey } from '@marsa/kernel';
import { runCustomsChecks, type EvalContext } from './customs-evaluate.ts';
import type { CustomsCheckResult } from './customs-checks.ts';
import { editionFor } from './tariff-editions.ts';

/**
 * The post-filing audit. Owners and Managers say how much is audited: a sample (2 to 100 %) and conditions that are always audited. A filed declaration is looked at once: chosen or not.
 * An audited one is re-checked against its documents, the customer's standing instructions and the tariff that was used; every check is pass, fail or not applicable with its evidence,
 * failures are graded critical, high or medium, and each goes to the declarant who filed it, who confirms it or overrides it with a reason. Nothing here changes the declaration.
 */
export interface AuditSettings { sample_percent: number | null; always_customers: string[]; always_origins: string[]; value_above: number | null; value_currency: string | null; always_codes: string[]; new_declarant_filings: number | null }
export const NO_AUDIT: AuditSettings = { sample_percent: null, always_customers: [], always_origins: [], value_above: null, value_currency: null, always_codes: [], new_declarant_filings: null };

export async function getAuditSettings(tx: Tx): Promise<AuditSettings> {
  const r = (await tx.query(`SELECT sample_percent, always_customers, always_origins, value_above, value_currency, always_codes, new_declarant_filings FROM customs_audit_settings`)).rows[0];
  return r ? { sample_percent: r.sample_percent, always_customers: r.always_customers, always_origins: (r.always_origins as string[]).map((x) => x.trim()), value_above: r.value_above == null ? null : Number(r.value_above), value_currency: r.value_currency?.trim() ?? null, always_codes: r.always_codes, new_declarant_filings: r.new_declarant_filings } : NO_AUDIT;
}
export class AuditInputError extends Error {}
export async function saveAuditSettings(tx: Tx, actor: string, s: AuditSettings): Promise<void> {
  if (s.sample_percent != null && (!Number.isInteger(s.sample_percent) || s.sample_percent < 2 || s.sample_percent > 100)) throw new AuditInputError('The sample is between 2 and 100 percent. Leave it empty to audit only the always-audit conditions.');
  if (s.value_above != null && !/^[A-Za-z]{3}$/.test(s.value_currency ?? '')) throw new AuditInputError('A value limit needs its currency.');
  if (s.new_declarant_filings != null && !(s.new_declarant_filings >= 1)) throw new AuditInputError('Say how many of a declarant’s first filings are audited, one or more.');
  await tx.query(
    `INSERT INTO customs_audit_settings (tenant_id, sample_percent, always_customers, always_origins, value_above, value_currency, always_codes, new_declarant_filings, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id) DO UPDATE SET sample_percent = EXCLUDED.sample_percent, always_customers = EXCLUDED.always_customers, always_origins = EXCLUDED.always_origins, value_above = EXCLUDED.value_above, value_currency = EXCLUDED.value_currency,
       always_codes = EXCLUDED.always_codes, new_declarant_filings = EXCLUDED.new_declarant_filings, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [s.sample_percent, s.always_customers.map((c) => customerKey(c)).filter(Boolean), s.always_origins.map((o) => o.trim().toUpperCase()).filter(Boolean), s.value_above, s.value_above != null ? s.value_currency!.toUpperCase() : null, s.always_codes.map((c) => c.replace(/[\s.]/g, '')).filter(Boolean), s.new_declarant_filings, actor]);
  await audit(tx, { actor, action: 'customs.audit_settings_saved', entity: 'tenant', entityId: null, data: { sample: s.sample_percent } });
}

export interface AuditFacts { jobId: string; customer: string | null; origins: string[]; value: number | null; currency: string | null; codes: string[]; declarantFilings: number }
/** Why this declaration is audited: the always-audit conditions that match, and the sample (a fixed fraction of declarations chosen by a hash of the job, so the same job is always in or out). */
export function selectForAudit(s: AuditSettings, f: AuditFacts): string[] {
  const why: string[] = [];
  if (f.customer && s.always_customers.includes(customerKey(f.customer))) why.push('customer on the always-audit list');
  const o = f.origins.find((x) => s.always_origins.includes(x));
  if (o) why.push(`origin ${o} is on the always-audit list`);
  if (s.value_above != null && f.value != null && f.currency === s.value_currency && f.value > s.value_above) why.push(`value above ${s.value_currency} ${s.value_above}`);
  const c = f.codes.find((x) => s.always_codes.some((p) => x.startsWith(p)));
  if (c) why.push(`tariff code ${c} is on the always-audit list`);
  if (s.new_declarant_filings != null && f.declarantFilings <= s.new_declarant_filings) why.push(`one of the declarant’s first ${s.new_declarant_filings} filings`);
  if (s.sample_percent != null && parseInt(createHash('sha256').update(f.jobId).digest('hex').slice(0, 8), 16) % 100 < s.sample_percent) why.push(`in the ${s.sample_percent}% sample`);
  return why;
}

async function factsOf(tx: Tx, jobId: string): Promise<AuditFacts & { declaration_no: string | null; declarant: string | null; customer_name: string | null; submitted_at: Date | null; tariff_edition_id: string | null; country: string | null }> {
  const j = (await tx.query(`SELECT customer_name FROM job WHERE id = $1`, [jobId])).rows[0] as { customer_name: string | null };
  const d = (await tx.query(`SELECT declaration_no, submitted_by, submitted_at, tariff_edition_id, country FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { declaration_no: string | null; submitted_by: string | null; submitted_at: Date | null; tariff_edition_id: string | null; country: string | null };
  const lines = (await tx.query(`SELECT origin_country, hs_code, value FROM declaration_line WHERE job_id = $1`, [jobId])).rows as Array<{ origin_country: string | null; hs_code: string | null; value: unknown }>;
  const cur = ((await tx.query(`SELECT currency FROM customs_valuation WHERE job_id = $1`, [jobId])).rows[0]?.currency as string | undefined)?.trim() ?? null;
  const filings = d.submitted_by ? Number((await tx.query(`SELECT count(*) AS n FROM customs_declaration WHERE submitted_by = $1 AND submitted_at <= $2`, [d.submitted_by, d.submitted_at ?? new Date()])).rows[0].n) : 0;
  return { jobId, customer: j.customer_name, customer_name: j.customer_name, origins: [...new Set(lines.map((l) => l.origin_country?.trim()).filter(Boolean) as string[])], value: lines.length && lines.every((l) => l.value != null) ? lines.reduce((s, l) => s + Number(l.value), 0) : null, currency: cur, codes: lines.map((l) => l.hs_code).filter(Boolean) as string[], declarantFilings: filings, declaration_no: d.declaration_no, declarant: d.submitted_by, submitted_at: d.submitted_at, tariff_edition_id: d.tariff_edition_id, country: d.country?.trim() ?? null };
}

/** Checks only an audit makes: the code against what was confirmed for this customer's product, the tariff in force on the filing day, the four-eyes trail, the receipt. */
async function auditOnlyChecks(tx: Tx, jobId: string, f: Awaited<ReturnType<typeof factsOf>>): Promise<CustomsCheckResult[]> {
  const out: CustomsCheckResult[] = [];
  const ck = customerKey(f.customer);
  for (const l of (await tx.query(`SELECT line_no, description_en, hs_code FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; description_en: string | null; hs_code: string | null }>) {
    const lib = ck && l.description_en ? (await tx.query(`SELECT hs_code FROM customer_product WHERE customer_key = $1 AND description_key = $2`, [ck, productKey(l.description_en)])).rows[0]?.hs_code as string | undefined : undefined;
    out.push({ ruleId: 'AUDIT.code.matches_library', subject: `line:${l.line_no}`, severity: 'high', status: !lib ? 'na' : lib === l.hs_code ? 'pass' : 'fail', title: `Line ${l.line_no}: the code is the one confirmed for this customer's product`, detail: !lib ? 'No code was confirmed for this product before.' : lib === l.hs_code ? '' : `The customer's library has ${lib} for this product and the declaration says ${l.hs_code}.`, seen: { declared: l.hs_code, library: lib ?? null } });
  }
  // The customer's standing instruction IN FORCE ON THE FILING DAY (a later version does not count against a declaration filed before it): the code it fixes for a product, the insurance it fixes, the trader number.
  const ins = ck ? (await tx.query(`SELECT version, rules FROM customer_instruction WHERE customer_key = $1 AND created_at <= $2 ORDER BY version DESC LIMIT 1`, [ck, f.submitted_at ?? new Date()])).rows[0] as { version: number; rules: Array<Record<string, unknown>> } | undefined : undefined;
  if (ins) {
    const decl = (await tx.query(`SELECT line_no, description_en, hs_code, value FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; description_en: string | null; hs_code: string | null; value: unknown }>;
    for (const r of ins.rules) {
      if (r.kind === 'product_code' && typeof r.match === 'string' && typeof r.code === 'string' && productKey(r.match)) {
        for (const l of decl.filter((x) => productKey(x.description_en ?? '').includes(productKey(r.match as string)))) {
          out.push({ ruleId: 'AUDIT.instruction.product_code', subject: `line:${l.line_no}`, severity: 'high', status: l.hs_code === r.code ? 'pass' : 'fail', title: `Line ${l.line_no}: the code is the one the customer's standing instruction fixes for this product`, detail: l.hs_code === r.code ? '' : `The instruction (version ${ins.version}, in force when this was filed) fixes ${r.code} for “${r.match}”; the declaration says ${l.hs_code ?? 'no code'}.`, seen: { instruction_version: ins.version, instructed: r.code, declared: l.hs_code } });
        }
      } else if (r.kind === 'insurance_percent' && typeof r.value === 'number') {
        const v = (await tx.query(`SELECT insurance FROM customs_valuation WHERE job_id = $1`, [jobId])).rows[0]?.insurance;
        const goods = decl.reduce((a, l) => a + (l.value == null ? 0 : Number(l.value)), 0);
        if (goods > 0) {
          const pct = v == null ? null : Math.round((Number(v) / goods) * 10_000) / 100;
          out.push({ ruleId: 'AUDIT.instruction.insurance', severity: 'medium', status: pct != null && Math.abs(pct - r.value) <= 0.05 ? 'pass' : 'fail', title: 'The insurance is the percentage the customer\'s standing instruction fixes', detail: pct != null && Math.abs(pct - r.value) <= 0.05 ? '' : `The instruction (version ${ins.version}) fixes ${r.value}% of the goods value; the declaration has ${pct == null ? 'no insurance entered' : `${pct}%`}.`, seen: { instruction_version: ins.version, instructed_percent: r.value, declared_percent: pct } });
        }
      } else if (r.kind === 'aeo' && r.value === true && typeof r.number === 'string' && r.number.trim()) {
        const tn = (await tx.query(`SELECT trader_no FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0]?.trader_no as string | null | undefined;
        out.push({ ruleId: 'AUDIT.instruction.trader', severity: 'medium', status: (tn ?? '').trim() === r.number.trim() ? 'pass' : 'fail', title: 'The trader number is the one the customer\'s standing instruction gives', detail: (tn ?? '').trim() === r.number.trim() ? '' : `The instruction (version ${ins.version}) gives ${r.number.trim()}; the declaration has ${tn?.trim() || 'none'}.`, seen: { instruction_version: ins.version, instructed: r.number.trim(), declared: tn ?? null } });
      }
    }
  }
  const ed = f.country && f.submitted_at ? await editionFor(tx, f.country, f.submitted_at) : null;
  out.push({ ruleId: 'AUDIT.tariff.edition', severity: 'medium', status: !ed || !f.tariff_edition_id ? 'na' : ed.id === f.tariff_edition_id ? 'pass' : 'fail', title: 'The tariff edition used was the one in force on the filing day', detail: !ed || !f.tariff_edition_id ? 'No tariff edition was recorded or is loaded for that day.' : ed.id === f.tariff_edition_id ? '' : `The declaration was prepared on another edition than ${ed.name}, which was in force when it was filed.`, seen: { used: f.tariff_edition_id, in_force: ed?.id ?? null } });
  const t = (await tx.query(`SELECT prepared_by, approved_by, submitted_by, receipt_ref, duty_amount FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { prepared_by: string[]; approved_by: string | null; submitted_by: string | null; receipt_ref: string | null; duty_amount: unknown };
  const fourEyes = ((await tx.query(`SELECT four_eyes FROM customs_settings`)).rows[0]?.four_eyes ?? true) as boolean;
  if (fourEyes && t.prepared_by.length) {
    const ok = !!t.approved_by && !t.prepared_by.includes(t.approved_by) && !!t.submitted_by && !t.prepared_by.includes(t.submitted_by);
    out.push({ ruleId: 'AUDIT.four_eyes', severity: 'critical', status: ok ? 'pass' : 'fail', title: 'Someone other than the preparer approved and filed the declaration', detail: ok ? '' : 'The trail shows no independent approval, or the preparer filed it.', seen: { prepared_by: t.prepared_by.join(', '), approved_by: t.approved_by, filed_by: t.submitted_by } });
  }
  if (t.duty_amount != null && Number(t.duty_amount) > 0) out.push({ ruleId: 'AUDIT.result.receipt', severity: 'medium', status: t.receipt_ref ? 'pass' : 'fail', title: 'The duty paid has a receipt on record', detail: t.receipt_ref ? '' : 'Duty was recorded as paid with no receipt reference.', seen: { receipt: t.receipt_ref } });
  return out;
}

export interface AuditOutcome { auditId: string; selected: boolean; because: string[]; failures: number; routedTo: string | null; reference: string }
/** Decides, once, whether a filed declaration is audited; if so, audits it. `force` (an Owner or Manager asked) audits regardless of the settings. */
export async function auditDeclaration(tx: Tx, jobId: string, ctx: EvalContext, opts: { force?: boolean } = {}): Promise<AuditOutcome | null> {
  const done = (await tx.query(`SELECT id, selected FROM declaration_audit WHERE job_id = $1`, [jobId])).rows[0];
  if (done && !(opts.force && !done.selected)) return null;
  const st = (await tx.query(`SELECT status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]?.status as string | undefined;
  if (!st || ['draft', 'ready'].includes(st)) return null;
  const settings = await getAuditSettings(tx);
  const f = await factsOf(tx, jobId);
  const because = opts.force ? ['asked for by an Owner or Manager'] : selectForAudit(settings, f);
  const reference = (await tx.query(`SELECT reference FROM job WHERE id = $1`, [jobId])).rows[0].reference as string;
  const id = (await tx.query(
    `INSERT INTO declaration_audit (tenant_id, job_id, declaration_no, customer_key, customer_name, declarant, selected, selected_because, audited_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, CASE WHEN $6 THEN now() END)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET selected = EXCLUDED.selected, selected_because = EXCLUDED.selected_because, audited_at = EXCLUDED.audited_at, decided_at = now() RETURNING id`,
    [jobId, f.declaration_no, customerKey(f.customer), f.customer_name, f.declarant, because.length > 0, because])).rows[0].id as string;
  if (!because.length) return { auditId: id, selected: false, because, failures: 0, routedTo: null, reference };
  const results = [...(await runCustomsChecks(tx, jobId, ctx, null, false)).results, ...(await auditOnlyChecks(tx, jobId, f))];
  await tx.query(`DELETE FROM declaration_audit_check WHERE audit_id = $1`, [id]);
  for (const r of results) await tx.query(`INSERT INTO declaration_audit_check (tenant_id, audit_id, rule_id, subject_key, status, severity, title, detail, seen, documents, routed_to) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (audit_id, rule_id, subject_key) DO NOTHING`, [id, r.ruleId, r.subject ?? '', r.status, r.severity, r.title, r.detail ?? '', JSON.stringify(r.seen ?? {}), JSON.stringify(r.documents ?? []), r.status === 'fail' ? f.declarant : null]);
  const failures = results.filter((r) => r.status === 'fail').length;
  await audit(tx, { actor: 'service:audit', action: 'customs.audited', entity: 'job', entityId: jobId, data: { because, checks: results.length, failures } });
  return { auditId: id, selected: true, because, failures, routedTo: failures ? f.declarant : null, reference };
}

export class AuditDecisionError extends Error { constructor(public code: 'invalid' | 'forbidden' | 'conflict' | 'not_found', m: string) { super(m); } }
/** The declarant who filed it (or an Owner or Manager) confirms a finding, or overrides it with a reason. */
export async function decideAuditCheck(tx: Tx, actor: { label: string; role: string }, checkId: string, decision: 'confirmed' | 'overridden', reason: string): Promise<void> {
  const c = (await tx.query(`SELECT id, status, routed_to, decision FROM declaration_audit_check WHERE id = $1 FOR UPDATE`, [checkId])).rows[0] as { id: string; status: string; routed_to: string | null; decision: string | null } | undefined;
  if (!c) throw new AuditDecisionError('not_found', 'There is no such audit finding.');
  if (c.status !== 'fail') throw new AuditDecisionError('conflict', 'Only a failed check is decided.');
  if (c.decision) throw new AuditDecisionError('conflict', 'This finding is already decided.');
  if (actor.label !== c.routed_to && !['owner', 'manager'].includes(actor.role)) throw new AuditDecisionError('forbidden', 'This finding goes to the declarant who filed the declaration.');
  if (decision === 'overridden' && reason.trim().length < 3) throw new AuditDecisionError('invalid', 'An override needs a reason.');
  await tx.query(`UPDATE declaration_audit_check SET decision = $2, decision_reason = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [checkId, decision, reason.trim().slice(0, 500) || null, actor.label]);
  await audit(tx, { actor: actor.label, action: 'customs.audit_decided', entity: 'declaration_audit_check', entityId: checkId, data: { decision, reason: reason.trim() || null } });
}

export interface AuditListRow { id: string; job_id: string; reference: string; declaration_no: string | null; customer_name: string | null; declarant: string | null; because: string[]; audited_at: string | null; failures: number; open: number }
export async function listAudits(tx: Tx, o: { routedTo?: string | null; onlyOpen?: boolean } = {}): Promise<AuditListRow[]> {
  const rows = (await tx.query(
    `SELECT a.id, a.job_id, j.reference, a.declaration_no, a.customer_name, a.declarant, a.selected_because, a.audited_at,
            count(c.id) FILTER (WHERE c.status = 'fail') AS failures, count(c.id) FILTER (WHERE c.status = 'fail' AND c.decision IS NULL) AS open
       FROM declaration_audit a JOIN job j ON j.id = a.job_id LEFT JOIN declaration_audit_check c ON c.audit_id = a.id WHERE a.selected GROUP BY a.id, j.reference ORDER BY a.audited_at DESC LIMIT 300`)).rows as Array<Record<string, unknown>>;
  return rows.filter((r) => (!o.routedTo || r.declarant === o.routedTo) && (!o.onlyOpen || Number(r.open) > 0)).map((r) => ({ id: r.id as string, job_id: r.job_id as string, reference: r.reference as string, declaration_no: r.declaration_no as string | null, customer_name: r.customer_name as string | null, declarant: r.declarant as string | null, because: r.selected_because as string[], audited_at: r.audited_at ? new Date(r.audited_at as string).toISOString() : null, failures: Number(r.failures), open: Number(r.open) }));
}
export async function auditDetail(tx: Tx, auditId: string) {
  const a = (await tx.query(`SELECT a.id, a.job_id, j.reference, a.declaration_no, a.customer_name, a.declarant, a.selected_because, a.audited_at FROM declaration_audit a JOIN job j ON j.id = a.job_id WHERE a.id = $1`, [auditId])).rows[0];
  if (!a) return null;
  const checks = (await tx.query(`SELECT id, rule_id, subject_key, status, severity, title, detail, seen, documents, routed_to, decision, decision_reason, decided_by FROM declaration_audit_check WHERE audit_id = $1 ORDER BY CASE status WHEN 'fail' THEN 0 WHEN 'pass' THEN 1 ELSE 2 END, CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, rule_id`, [auditId])).rows;
  return { ...a, because: a.selected_because as string[], checks };
}

/** The dashboard: how many were audited, findings by severity, declarant, customer and check, and the mistakes that keep recurring (the same check failing on the same customer or the same product). */
export async function auditDashboard(tx: Tx) {
  const n = (await tx.query(`SELECT count(*) FILTER (WHERE selected) AS audited, count(*) AS looked_at FROM declaration_audit`)).rows[0];
  const failing = `declaration_audit_check c JOIN declaration_audit a ON a.id = c.audit_id WHERE c.status = 'fail'`;
  const by = async (col: string) => (await tx.query(`SELECT ${col} AS k, count(*)::int AS n FROM ${failing} GROUP BY 1 ORDER BY n DESC LIMIT 20`)).rows as Array<{ k: string | null; n: number }>;
  const recurring = (await tx.query(`SELECT c.rule_id, a.customer_name, count(*)::int AS n FROM ${failing} GROUP BY c.rule_id, a.customer_name HAVING count(*) >= 2 ORDER BY n DESC LIMIT 20`)).rows;
  const product = (await tx.query(`SELECT c.rule_id, l.description_en AS product, count(*)::int AS n FROM declaration_audit_check c JOIN declaration_audit a ON a.id = c.audit_id JOIN declaration_line l ON l.job_id = a.job_id AND c.subject_key = 'line:' || l.line_no WHERE c.status = 'fail' AND l.description_en IS NOT NULL GROUP BY c.rule_id, l.description_en HAVING count(*) >= 2 ORDER BY n DESC LIMIT 20`)).rows;
  return { audited: Number(n.audited), looked_at: Number(n.looked_at), by_severity: await by('c.severity'), by_declarant: await by('a.declarant'), by_customer: await by('a.customer_name'), by_check: await by('c.rule_id'), recurring_by_customer: recurring, recurring_by_product: product };
}

/** One customer's audit pack: every audited declaration of theirs with its checks (rows for the CSV and the printable page). */
export async function customerAuditPack(tx: Tx, customer: string): Promise<{ customer: string; rows: string[][]; trail: string[][] }> {
  const key = customerKey(customer);
  const rows = (await tx.query(
    `SELECT j.reference, a.declaration_no, a.audited_at, c.rule_id, c.subject_key, c.status, c.severity, c.title, c.detail, c.decision, c.decision_reason
       FROM declaration_audit a JOIN job j ON j.id = a.job_id JOIN declaration_audit_check c ON c.audit_id = a.id WHERE a.customer_key = $1 AND a.selected ORDER BY a.audited_at, c.rule_id, c.subject_key`, [key])).rows;
  // the AI decision trail of the audited declarations: what was suggested, by what, how sure, and what a person decided
  // everything suggested to people on the audited jobs: tied to the job, or to its shipment (a document's type, a status read from a mail); the values read from documents are summed, not listed
  const ai = (await tx.query(
    `SELECT j.reference, s.kind, s.source, s.model, s.prompt_version, s.certainty, s.output, s.decision, s.decided_by, s.decided_at, s.decision_reason, s.recording_id
       FROM ai_suggestion s JOIN job j ON (s.job_id = j.id OR (s.shipment_id IS NOT NULL AND s.shipment_id = j.shipment_id)) JOIN declaration_audit a ON a.job_id = j.id
      WHERE a.customer_key = $1 AND a.selected AND s.kind <> 'extraction_value' ORDER BY j.reference, s.created_at, s.id`, [key])).rows;
  const sums = (await tx.query(
    `SELECT j.reference, count(*)::int AS n, count(*) FILTER (WHERE s.decision = 'accepted')::int AS accepted, count(*) FILTER (WHERE s.decision = 'edited')::int AS edited, count(*) FILTER (WHERE s.decision = 'pending')::int AS pending, min(s.model) AS model
       FROM ai_suggestion s JOIN job j ON j.shipment_id = s.shipment_id JOIN declaration_audit a ON a.job_id = j.id
      WHERE a.customer_key = $1 AND a.selected AND s.kind = 'extraction_value' GROUP BY j.reference ORDER BY j.reference`, [key])).rows;
  const names = await actorNames(tx, ai.map((r) => r.decided_by).filter(Boolean) as string[]);
  const trail = [['job', 'ai kind', 'suggested by', 'model', 'prompt', 'certainty', 'suggestion', 'decision', 'decided by', 'decided at', 'reason', 'recording'], ...sums.map((r) => [r.reference, 'extraction_value', 'model', r.model ?? '', '', '', `${r.n} values read from the documents`, `accepted ${r.accepted}, corrected ${r.edited}, not reviewed ${r.pending}`, '', '', '', '']), ...ai.map((r) => [r.reference, r.kind, r.source, r.model ?? '', r.prompt_version ?? '', r.certainty ?? '', JSON.stringify(r.output), r.decision, r.decided_by ? names.get(r.decided_by)?.name ?? r.decided_by : '', r.decided_at ? new Date(r.decided_at).toISOString().slice(0, 16) : '', r.decision_reason ?? '', r.recording_id ?? ''])];
  return { customer, trail, rows: [['job', 'declaration', 'audited', 'check', 'subject', 'result', 'grade', 'title', 'detail', 'decision', 'reason'], ...rows.map((r) => [r.reference, r.declaration_no ?? '', r.audited_at ? new Date(r.audited_at).toISOString().slice(0, 10) : '', r.rule_id, r.subject_key, r.status, r.severity, r.title, r.detail, r.decision ?? '', r.decision_reason ?? ''])] };
}
