import { withTenant, viewer, type Db, type Tx } from '@marsa/db';
import { can, visibleDepartments } from '@marsa/access';
import { audit, ApprovalGate, pgApprovalStore, type ApprovalGrant } from '@marsa/kernel';
import { createHash } from 'node:crypto';
import { receivables } from '../accounts.ts';
import { WorkflowError, type Actor } from '../jobs.ts';
import { sanctionsGuard } from '../sanctions/guard.ts';
import { insight, REPORTS, type ReportKey } from './insights.ts';

/**
 * Build with Alex: CONFIGURATION ONLY. A person describes what they want; Alex turns it into one of five kinds of setting (a custom column, a saved view, a scheduled report, an alert
 * rule, a notification template), shows a PREVIEW of what it would do now and what it would add to the plan, and a tenant admin (the Owner) approves it through the ApprovalGate.
 * Only then is anything saved. Anything that would need new code (an integration, a calculation, a new screen, a permission change) is LOGGED as a change request and never executed.
 * The reading of the request is by fixed rules: the words are never turned into a query or into code.
 */
export const CONFIG_KINDS = ['custom_field', 'saved_view', 'scheduled_report', 'alert_rule', 'notification_template'] as const;
export type ConfigKind = (typeof CONFIG_KINDS)[number];
export type Plan = { kind: 'custom_field'; entity: 'job' | 'shipment' | 'booking'; key: string; labelEn: string; type: 'text' | 'number' | 'date' | 'choice'; choices: string[] }
  | { kind: 'saved_view'; page: 'jobs' | 'shipments' | 'bookings' | 'quotes_archive' | 'tasks'; name: string; filters: { status?: string; department?: string; olderThanDays?: number; idleDays?: number; customer?: string } }
  | { kind: 'scheduled_report'; report: ReportKey; cadence: 'daily' | 'weekly' | 'monthly' }
  | { kind: 'alert_rule'; rule: 'job_idle' | 'quote_unanswered' | 'receivable_overdue' | 'shipment_no_documents'; thresholdDays: number; department?: string }
  | { kind: 'notification_template'; key: 'status_update' | 'payment_reminder'; lang: 'en' | 'ar'; subject: string; body: string };
export type Interpreted = { plan: Plan } | { unsupported: true; whyCode: string; why: string };

export const TEMPLATE_VARS: Record<string, string[]> = { status_update: ['customer', 'reference', 'company', 'status'], payment_reminder: ['customer', 'reference', 'company', 'invoice_no', 'amount', 'due_date', 'days_overdue'] };
const DEPTS = ['sales', 'operations', 'customs', 'transport', 'accounts', 'documentation'];
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const quoted = (t: string) => [...t.matchAll(/["“”'‘’]([^"“”'‘’]{1,2000})["“”'‘’]/g)].map((m) => m[1]!.trim());
const num = (t: string, re: RegExp) => { const m = re.exec(t); return m ? Number(m[1]) : null; };

export function interpret(request: string): Interpreted {
  const t = request.trim();
  const l = t.toLowerCase();
  if (t.length < 8) return { unsupported: true, whyCode: 'unclear', why: 'The request is too short to act on.' };
  const code = /\b(integrat|connect (to|with)|webhook|api\b|sap\b|odoo|quickbooks|zapier|import from (an )?erp)/.test(l) ? 'integration'
    : /\b(formula|calculat|compute|margin rule|duty rate|pricing logic|surcharge logic)\b/.test(l) ? 'calculation'
    : /\b(new (page|screen|dashboard|module|app)|build me a (page|screen|dashboard)|workflow|approval chain)\b/.test(l) ? 'new_screen'
    : /\b(give .* access|make .* (admin|owner)|permission|role)\b/.test(l) ? 'permission' : null;
  if (code) return { unsupported: true, whyCode: code, why: ({ integration: 'an integration with another system', calculation: 'a new calculation or pricing rule', new_screen: 'a new screen or workflow', permission: 'a change to who may do what' } as Record<string, string>)[code]! };
  const q = quoted(t);
  if (/\b(add|create|new)\b.*\b(column|field)\b/.test(l)) {
    const name = q[0] ?? /\b(?:called|named)\s+([A-Za-z0-9][A-Za-z0-9 _-]{1,40}?)(?:\s+(?:to|on|in|for|as)\b|$|[.,])/i.exec(t)?.[1]?.trim();
    if (!name || slug(name).length < 2) return { unsupported: true, whyCode: 'unclear', why: 'Say the name of the column, for example: add a column “PO number” to jobs.' };
    const entity = /\bshipment/.test(l) ? 'shipment' : /\bbooking/.test(l) ? 'booking' : 'job';
    const choices = /\b(choice|choices|dropdown|options?|one of)\b/.test(l) ? (t.split(/:|\bone of\b|\boptions?\b/i).slice(1).join(' ').split(/,| or /).map((x) => x.replace(/["“”']/g, '').trim()).filter(Boolean).slice(0, 20)) : [];
    const rest = l.replace(name.toLowerCase(), ' ');
    const type = choices.length ? 'choice' : /\b(number|amount|quantity|numeric)\b/.test(rest) ? 'number' : /\bdate\b/.test(rest) ? 'date' : 'text';
    return { plan: { kind: 'custom_field', entity, key: slug(name), labelEn: name.slice(0, 80), type, choices } };
  }
  if (/\b(save|create|make)\b.*\bview\b/.test(l)) {
    const page = /\bshipment/.test(l) ? 'shipments' : /\bbooking/.test(l) ? 'bookings' : /\bquote/.test(l) ? 'quotes_archive' : /\btask/.test(l) ? 'tasks' : 'jobs';
    const department = DEPTS.find((d) => new RegExp(`\\b${d}\\b`).test(l));
    const status = /\bclosed|done|finished\b/.test(l) ? 'closed' : /\bopen\b/.test(l) ? 'open' : undefined;
    const olderThanDays = num(l, /older than (\d{1,3}) days?/) ?? undefined, idleDays = num(l, /(?:idle|no change|untouched|stuck)(?: for)?(?: more than| over)? (\d{1,3}) days?/) ?? undefined;
    const customer = /\bfor (?:customer )?["“']([^"”']{2,60})["”']/i.exec(t)?.[1];
    const name = q.find((x) => !customer || x !== customer) ?? `${status ? `${status[0]!.toUpperCase()}${status.slice(1)} ` : ''}${page.replace('_', ' ')}${department ? ` in ${department}` : ''}${olderThanDays ? ` older than ${olderThanDays} days` : ''}${idleDays ? ` idle ${idleDays}+ days` : ''}`;
    return { plan: { kind: 'saved_view', page, name: name.slice(0, 80), filters: { status, department, olderThanDays, idleDays, customer } } };
  }
  if (/\b(alert|notify|warn|tell)\b.*\bwhen\b/.test(l)) {
    const days = num(l, /(\d{1,3}) days?/);
    if (!days || days < 1) return { unsupported: true, whyCode: 'unclear', why: 'Say after how many days, for example: alert me when a job is idle for 5 days.' };
    const department = DEPTS.find((d) => new RegExp(`\\b${d}\\b`).test(l));
    const rule = /\bquot/.test(l) ? 'quote_unanswered' : /\b(invoice|receivable|payment|overdue)\b/.test(l) ? 'receivable_overdue' : /\bno documents|without documents|missing documents\b/.test(l) ? 'shipment_no_documents' : /\b(job|idle|stuck|untouched)\b/.test(l) ? 'job_idle' : null;
    if (!rule) return { unsupported: true, whyCode: 'unclear', why: 'Alert rules cover idle jobs, unanswered quotations, overdue invoices and shipments with no documents.' };
    return { plan: { kind: 'alert_rule', rule, thresholdDays: days, department: rule === 'job_idle' ? department : undefined } };
  }
  if (/\b(send|email|schedule|run)\b.*\b(report|win rate|ageing|aging|sla|receivable|accuracy|unmet|automation|margin)\b.*\b(daily|weekly|monthly|every|each)\b/.test(l)) {
    const report: ReportKey | null = /\bmargin\b/.test(l) ? 'margin' : /\b(win rate|quote|quotation)\b/.test(l) ? 'quotes' : /\b(receivable|overdue|invoice)\b/.test(l) ? 'accounts' : /\b(accuracy|extraction|document)\b/.test(l) ? 'documents' : /\b(unmet|agreement|inbox|mail)\b/.test(l) ? 'inbox' : /\bautomation\b/.test(l) ? 'automation' : /\b(job|ageing|aging|sla|volume)\b/.test(l) ? 'jobs' : null;
    if (!report) return { unsupported: true, whyCode: 'unclear', why: `Name the report: ${REPORTS.join(', ')}.` };
    const cadence = /\bdaily|every day\b/.test(l) ? 'daily' : /\bmonth/.test(l) ? 'monthly' : 'weekly';
    return { plan: { kind: 'scheduled_report', report, cadence } };
  }
  if (/\b(change|set|update|rewrite)\b.*\b(template|wording|reminder|status update|message)\b/.test(l)) {
    const key = /\b(payment|reminder|overdue)\b/.test(l) ? 'payment_reminder' : /\bstatus\b/.test(l) ? 'status_update' : null;
    if (!key) return { unsupported: true, whyCode: 'unclear', why: 'Templates can be changed for the payment reminder and the status update.' };
    if (q.length < 2) return { unsupported: true, whyCode: 'unclear', why: 'Give the new subject and the new text in quotes: subject “…” and text “…”.' };
    return { plan: { kind: 'notification_template', key, lang: /\barabic|عرب/.test(l) ? 'ar' : 'en', subject: q[0]!.slice(0, 300), body: q[1]!.slice(0, 5000) } };
  }
  return { unsupported: true, whyCode: 'other', why: 'something outside the five kinds of setting Alex can build (a column, a saved view, a scheduled report, an alert rule or a message template)' };
}

export async function logChangeRequest(tx: Tx, actor: string, request: string, whyCode: string): Promise<string> {
  const id = (await tx.query(`INSERT INTO change_request (tenant_id, request, why_code, requested_by) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [request.slice(0, 2000), whyCode, actor])).rows[0].id as string;
  await audit(tx, { actor, action: 'config.change_request_logged', entity: 'change_request', entityId: id, data: { why: whyCode } });
  return id;
}

const sampleVars: Record<string, string> = { customer: 'Argus Trading', reference: 'J-26-00042', company: 'Your company', status: 'Your cargo is at the port.', invoice_no: 'INV-26-00007', amount: 'QAR 4,250.00', due_date: '12 Nov 2026', days_overdue: '8' };
export const render = (s: string, vars: Record<string, string>) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? '');
export const unknownVars = (key: string, s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!).filter((v) => !(TEMPLATE_VARS[key] ?? []).includes(v));

async function countOf(tx: Tx, kind: ConfigKind) {
  const tbl = { custom_field: 'custom_field WHERE active', saved_view: 'saved_view WHERE true', scheduled_report: 'scheduled_report WHERE active', alert_rule: 'alert_rule WHERE active', notification_template: 'notification_template WHERE true' }[kind];
  return Number((await tx.query(`SELECT count(*) AS n FROM ${tbl}`)).rows[0].n);
}

export interface Impact { kind: ConfigKind; current: number; after: number; included: number | null; extra: number | null; unitPrice: number | null; currency: string | null; note: string }
export async function impactOf(tx: Tx, kind: ConfigKind, adds: number): Promise<Impact> {
  const current = await countOf(tx, kind);
  const lim = (await tx.query(`SELECT included, unit_price::float8 AS unit_price, trim(currency) AS currency FROM plan_limit WHERE key = $1`, [kind])).rows[0];
  if (!lim) return { kind, current, after: current + adds, included: null, extra: null, unitPrice: null, currency: null, note: 'No plan limit or price is on file for this kind of setting, so MARSA cannot say what it adds to your plan. Ask your account manager before approving if cost matters.' };
  const extra = Math.max(0, current + adds - lim.included);
  return { kind, current, after: current + adds, included: lim.included, extra, unitPrice: lim.unit_price, currency: lim.currency, note: extra === 0 ? `Within what your plan includes (${lim.included}).` : lim.unit_price == null ? `${extra} over what your plan includes (${lim.included}); no price is on file for the extra.` : `${extra} over what your plan includes (${lim.included}): ${(extra * lim.unit_price).toFixed(2)} ${lim.currency} for the extra.` };
}

/** What the setting would do right now, in plain figures, so the admin sees it before approving. */
export async function previewOf(tx: Tx, plan: Plan, who: { actor: Actor; now: Date; mayMargin: boolean; modules: string[] }): Promise<Record<string, unknown>> {
  switch (plan.kind) {
    case 'custom_field': return { summary: `A new ${plan.type} field “${plan.labelEn}” on every ${plan.entity}, empty until someone fills it.`, existing: Number((await tx.query(`SELECT count(*) AS n FROM ${plan.entity === 'job' ? 'job' : plan.entity === 'shipment' ? 'shipment' : 'booking'}`)).rows[0].n), choices: plan.choices };
    case 'saved_view': {
      const f = plan.filters;
      const m = plan.page === 'jobs' ? Number((await tx.query(`SELECT count(*) AS n FROM job j WHERE ($1::text IS NULL OR ($1 = 'open' AND j.status = 'open') OR ($1 = 'closed' AND j.status <> 'open')) AND ($2::text IS NULL OR j.current_department = $2) AND ($3::int IS NULL OR j.created_at < now() - make_interval(days => $3)) AND ($4::int IS NULL OR j.updated_at < now() - make_interval(days => $4)) AND ($5::text IS NULL OR j.customer_name ILIKE '%' || $5 || '%')`, [f.status ?? null, f.department ?? null, f.olderThanDays ?? null, f.idleDays ?? null, f.customer ?? null])).rows[0].n) : null;
      return { summary: `A saved view “${plan.name}” of ${plan.page.replace('_', ' ')}${f.status ? `, ${f.status}` : ''}${f.department ? `, in ${f.department}` : ''}${f.olderThanDays ? `, older than ${f.olderThanDays} days` : ''}${f.idleDays ? `, idle ${f.idleDays}+ days` : ''}.`, matchesNow: m, note: m == null ? 'The count is shown when the view is opened.' : 'Counted for the whole company; each person still sees only what they may.' };
    }
    case 'scheduled_report': {
      if (plan.report === 'margin' && !who.mayMargin) throw new WorkflowError('forbidden', 'Margin reports are for people who may see margins.');
      const sample = await insight(tx, plan.report, { actor: who.actor, now: who.now, mayMargin: who.mayMargin, modules: who.modules });
      return { summary: `The ${plan.report} report, ${plan.cadence}, as a snapshot in each recipient's Insights and an alert saying it is ready. Nothing is emailed.`, sampleKeys: Object.keys(sample) };
    }
    case 'alert_rule': return { summary: `An in-app alert ${plan.rule === 'job_idle' ? `when a ${plan.department ?? ''} job has had no change for ${plan.thresholdDays} days` : plan.rule === 'quote_unanswered' ? `when a sent quotation has had no answer for ${plan.thresholdDays} days` : plan.rule === 'receivable_overdue' ? `when an invoice is ${plan.thresholdDays} days late` : `when a shipment has had no documents for ${plan.thresholdDays} days`}, once per item, to the person who asked.`, wouldFireNow: (await evaluate(tx, { kind: plan.rule, threshold_days: plan.thresholdDays, department: plan.department ?? null }, who.now, who.actor)).length };
    case 'notification_template': {
      const bad = unknownVars(plan.key, `${plan.subject} ${plan.body}`);
      if (bad.length) throw new WorkflowError('invalid', `These placeholders are not available for this message: ${bad.map((b) => `{{${b}}}`).join(', ')}. Available: ${TEMPLATE_VARS[plan.key]!.map((v) => `{{${v}}}`).join(', ')}.`);
      return { summary: `The ${plan.key.replace('_', ' ')} message in ${plan.lang === 'ar' ? 'Arabic' : 'English'} would read:`, subject: render(plan.subject, sampleVars), body: render(plan.body, sampleVars), usedFor: 'drafts the automation writes for customers; a person still reads and sends each one' };
    }
  }
}

export async function proposeChange(tx: Tx, who: { actor: Actor; label: string; now: Date; mayMargin: boolean; modules: string[] }, request: string, plan: Plan): Promise<{ id: string; preview: Record<string, unknown>; impact: Impact }> {
  const preview = await previewOf(tx, plan, who);
  const impact = await impactOf(tx, plan.kind, 1);
  const id = (await tx.query(`INSERT INTO config_change (tenant_id, kind, request, payload, preview, impact, requested_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`, [plan.kind, request.slice(0, 2000), JSON.stringify(plan), JSON.stringify(preview), JSON.stringify(impact), who.label])).rows[0].id as string;
  await audit(tx, { actor: who.label, action: 'config.proposed', entity: 'config_change', entityId: id, data: { kind: plan.kind } });
  return { id, preview, impact };
}

export const changeHash = (c: { id: string; kind: string; payload: unknown }) => createHash('sha256').update(JSON.stringify([c.id, c.kind, c.payload])).digest('hex');

/** The tenant admin approves exactly this proposal (the ApprovalGate mints the grant); only then is the setting saved. */
export async function approveChange(tx: Tx, admin: { label: string; userId: string; isAdmin: boolean }, id: string, now: () => Date): Promise<{ applied: Plan }> {
  if (!admin.isAdmin) throw new WorkflowError('forbidden', 'Only the company\'s Owner approves a change of settings.');
  const c = (await tx.query(`SELECT * FROM config_change WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!c) throw new WorkflowError('not_found', 'Not found.');
  if (c.status !== 'proposed') throw new WorkflowError('conflict', `This change was already ${c.status}.`);
  const grant = await new ApprovalGate(pgApprovalStore(tx), now, undefined, sanctionsGuard(tx)).approveAndConsume({ kind: 'config_change', subjectType: 'config_change', subjectId: id, contentHash: changeHash(c), actor: admin.label });
  return { applied: await applyChange(tx, admin, c, grant) };
}
export async function rejectChange(tx: Tx, admin: { label: string; isAdmin: boolean }, id: string): Promise<void> {
  if (!admin.isAdmin) throw new WorkflowError('forbidden', 'Only the company\'s Owner decides a change of settings.');
  const r = await tx.query(`UPDATE config_change SET status = 'rejected', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'proposed' RETURNING id`, [id, admin.label]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'This change is not waiting for a decision.');
  await audit(tx, { actor: admin.label, action: 'config.rejected', entity: 'config_change', entityId: id });
}

async function applyChange(tx: Tx, admin: { label: string; userId: string }, c: Record<string, any>, grant: ApprovalGrant): Promise<Plan> {
  if (grant.kind !== 'config_change' || grant.subjectId !== c.id) throw new WorkflowError('conflict', 'The approval is not for this change.');
  const plan = c.payload as Plan;
  const requester = /^user:([0-9a-f-]{36})$/i.exec(String(c.requested_by))?.[1] ?? admin.userId;
  switch (plan.kind) {
    case 'custom_field':
      await tx.query(`INSERT INTO custom_field (tenant_id, entity, key, label_en, type, choices, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) ON CONFLICT (tenant_id, entity, key) DO UPDATE SET active = true, label_en = EXCLUDED.label_en, choices = EXCLUDED.choices`, [plan.entity, plan.key, plan.labelEn, plan.type, plan.choices, admin.label]); break;
    case 'saved_view':
      await tx.query(`INSERT INTO saved_view (tenant_id, owner_user_id, page, name, filters, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [requester, plan.page, plan.name, JSON.stringify(plan.filters), admin.label]); break;
    case 'scheduled_report':
      await tx.query(`INSERT INTO scheduled_report (tenant_id, report, cadence, recipients, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [plan.report, plan.cadence, [requester], admin.label]); break;
    case 'alert_rule':
      await tx.query(`INSERT INTO alert_rule (tenant_id, kind, threshold_days, department, recipients, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [plan.rule, plan.thresholdDays, plan.department ?? null, [requester], admin.label]); break;
    case 'notification_template':
      await tx.query(`INSERT INTO notification_template (tenant_id, key, lang, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) ON CONFLICT (tenant_id, key, lang) DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body, created_by = EXCLUDED.created_by, created_at = now()`, [plan.key, plan.lang, plan.subject, plan.body, admin.label]); break;
  }
  await tx.query(`UPDATE config_change SET status = 'applied', decided_by = $2, decided_at = now() WHERE id = $1`, [c.id, admin.label]);
  await audit(tx, { actor: admin.label, action: 'config.applied', entity: 'config_change', entityId: c.id, data: { kind: plan.kind, approval: grant.approvalId } });
  return plan;
}

/** A message template the company set, if there is one for this message and language. */
export async function templateFor(tx: Tx, key: 'status_update' | 'payment_reminder', lang: 'en' | 'ar', vars: Record<string, string>): Promise<{ subject: string; body: string } | null> {
  const t = (await tx.query(`SELECT subject, body FROM notification_template WHERE key = $1 AND lang = $2`, [key, lang])).rows[0];
  return t ? { subject: render(t.subject, vars), body: render(t.body, vars) } : null;
}
export const langOf = (customerName: string | null | undefined): 'en' | 'ar' => (/[؀-ۿ]/.test(customerName ?? '') ? 'ar' : 'en');

// ── alert rules and scheduled reports, run by the worker ──
interface RuleRow { kind: string; threshold_days: number; department: string | null }
async function evaluate(tx: Tx, r: RuleRow, now: Date, forWhom?: Actor): Promise<Array<{ id: string; ref: string; href: string; text: string }>> {
  const depts = forWhom ? [...visibleDepartments({ role: forWhom.role, functions: forWhom.functions })] : null;
  switch (r.kind) {
    case 'job_idle': return (await tx.query(`SELECT j.id, j.reference, j.current_department FROM job j WHERE j.status = 'open' AND j.updated_at < $1::timestamptz - make_interval(days => $2) AND ($3::text IS NULL OR j.current_department = $3) AND ($4::text[] IS NULL OR j.current_department = ANY($4))`, [now, r.threshold_days, r.department, depts])).rows.map((x) => ({ id: x.id, ref: x.reference, href: `/jobs/${x.id}`, text: `${x.reference} (${x.current_department}) has had no change for more than ${r.threshold_days} days.` }));
    case 'quote_unanswered': return depts && !depts.includes('sales') ? [] : (await tx.query(`SELECT q.id, j.reference, j.id AS job_id FROM customer_quote q JOIN job j ON j.id = q.job_id WHERE q.status = 'sent' AND q.created_at < $1::timestamptz - make_interval(days => $2)`, [now, r.threshold_days])).rows.map((x) => ({ id: x.id, ref: x.reference, href: `/jobs/${x.job_id}`, text: `The quotation on ${x.reference} has had no answer for more than ${r.threshold_days} days.` }));
    case 'receivable_overdue': return depts && !depts.includes('accounts') ? [] : (await receivables(tx, now)).filter((x) => x.days_overdue >= r.threshold_days).map((x) => ({ id: x.job_id, ref: x.reference, href: `/jobs/${x.job_id}`, text: `Invoice ${x.invoice_no} on ${x.reference} is ${x.days_overdue} days late.` }));
    case 'shipment_no_documents': return (await tx.query(`SELECT s.id, s.reference FROM shipment s WHERE s.archived_at IS NULL AND s.deleted_at IS NULL AND s.created_at < $1::timestamptz - make_interval(days => $2) AND NOT EXISTS (SELECT 1 FROM document d WHERE d.shipment_id = s.id)`, [now, r.threshold_days])).rows.map((x) => ({ id: x.id, ref: x.reference, href: `/shipments/${x.id}`, text: `Shipment ${x.reference} has had no documents for more than ${r.threshold_days} days.` }));
  }
  return [];
}

/** Each active alert rule, for each of its recipients: only items that person may see, one alert per item. Returns how many alerts were made. */
export async function alertRulesTick(db: Db, tenantId: string, now: Date = new Date()): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    let n = 0;
    for (const r of (await tx.query(`SELECT id, kind, threshold_days, department, recipients FROM alert_rule WHERE active`)).rows) {
      for (const uid of r.recipients as string[]) {
        const u = (await tx.query(`SELECT role, department, shipment_scope FROM app_user WHERE id = $1 AND status = 'active'`, [uid])).rows[0];
        if (!u) continue;
        const actor: Actor = { label: `user:${uid}`, userId: uid, role: u.role, functions: u.department ? [u.department] : [] };
        const items = await viewer.run({ userId: uid, scope: u.shipment_scope }, () => evaluate(tx, r, now, actor));
        for (const it of items) {
          if ((await tx.query(`SELECT 1 FROM user_alert WHERE user_id = $1 AND kind = 'rule_alert' AND data->>'rule_id' = $2 AND data->>'entity_id' = $3`, [uid, r.id, it.id])).rows[0]) continue;
          await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, data, created_at) VALUES (app_current_tenant(), $1, 'rule_alert', $2, $3)`, [uid, JSON.stringify({ rule_id: r.id, entity_id: it.id, reference: it.ref, href: it.href, text: it.text }), now]);
          n++;
        }
      }
    }
    return n;
  });
}

const EVERY: Record<string, number> = { daily: 86_400_000 - 3_600_000, weekly: 7 * 86_400_000 - 3_600_000, monthly: 28 * 86_400_000 };
/** Each due scheduled report is run as each recipient (their visibility, their margin.view) and kept as a snapshot with an alert. */
export async function reportsTick(db: Db, tenantId: string, now: Date = new Date()): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    let n = 0;
    const modules = (await tx.query(`SELECT module FROM tenant_entitlement WHERE enabled`)).rows.map((r) => r.module as string);
    const coordSees = !!(await tx.query(`SELECT coordinator_sees_margins AS v FROM company_setting`)).rows[0]?.v;
    for (const r of (await tx.query(`SELECT id, report, cadence, recipients, last_run_at FROM scheduled_report WHERE active`)).rows) {
      if (r.last_run_at && now.getTime() - new Date(r.last_run_at).getTime() < EVERY[r.cadence]!) continue;
      for (const uid of r.recipients as string[]) {
        const u = (await tx.query(`SELECT role, department, shipment_scope FROM app_user WHERE id = $1 AND status = 'active'`, [uid])).rows[0];
        if (!u) continue;
        const actor: Actor = { label: `user:${uid}`, userId: uid, role: u.role, functions: u.department ? [u.department] : [] };
        try {
          const data = await viewer.run({ userId: uid, scope: u.shipment_scope }, () => insight(tx, r.report, { actor, now, mayMargin: can({ kind: 'user', userId: uid, tenantId, role: u.role }, 'margin.view', { companyAllowsCoordinatorMargins: coordSees }), modules }));
          await tx.query(`INSERT INTO report_snapshot (tenant_id, report, for_user, data, made_at) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [r.report, uid, JSON.stringify(data), now]);
          await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, data, created_at) VALUES (app_current_tenant(), $1, 'report_ready', $2, $3)`, [uid, JSON.stringify({ report: r.report }), now]);
          n++;
        } catch { /* a report the person can no longer open is skipped, not an error for the others */ }
      }
      await tx.query(`UPDATE scheduled_report SET last_run_at = $2 WHERE id = $1`, [r.id, now]);
    }
    return n;
  });
}
