import type { Tx } from '@marsa/db';
import { audit, DOC_TYPE_LABEL, DOC_TYPES, type DocType } from '@marsa/kernel';
import { alertTask } from '../phase8/notices.ts';
import { addEvent, WorkflowError, type Actor } from '../jobs.ts';
import { addWorkingDays, DEFAULT_CALENDAR, localParts, scheduleNext, workingMorningAfter, type Calendar } from './calendar.ts';

/**
 * The job's document checklist: which documents MARSA waits for on a job, what has happened to each (requested, promised, received, received with a problem, not needed),
 * and when the next reminder is due. The company's settings (when to chase, the weekend, public holidays) and the customer's time zone decide the calendar.
 * Nothing here sends anything: reminders are drafts (see engine.ts) that a person approves through the ApprovalGate.
 */
export const ITEM_STATUSES = ['not_requested', 'requested', 'promised', 'received', 'received_problem', 'not_needed'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
/** Statuses that are still being waited for. */
export const WAITING: readonly ItemStatus[] = ['requested', 'promised', 'received_problem'];
export const FAR_FUTURE = new Date('9999-12-31T00:00:00Z');

export interface FollowupSettings { firstAfterDays: number; repeatEveryDays: number; maxFollowups: number; weekendDays: number[]; businessStart: number; businessEnd: number; timezone: string }
export const DEFAULT_SETTINGS: FollowupSettings = { firstAfterDays: 2, repeatEveryDays: 2, maxFollowups: 3, weekendDays: [5, 6], businessStart: 9, businessEnd: 17, timezone: 'Asia/Qatar' };

export async function loadSettings(tx: Tx): Promise<FollowupSettings> {
  const r = (await tx.query(`SELECT * FROM followup_setting LIMIT 1`)).rows[0];
  return r ? { firstAfterDays: r.first_after_days, repeatEveryDays: r.repeat_every_days, maxFollowups: r.max_followups, weekendDays: r.weekend_days.map(Number), businessStart: r.business_start, businessEnd: r.business_end, timezone: r.timezone } : DEFAULT_SETTINGS;
}

export async function saveSettings(tx: Tx, actor: Actor, p: Partial<FollowupSettings>): Promise<FollowupSettings> {
  const cur = await loadSettings(tx);
  const n = { ...cur, ...p };
  if (n.businessEnd <= n.businessStart) throw new WorkflowError('invalid', 'Business hours must end after they start.');
  if (n.weekendDays.length >= 7 || n.weekendDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new WorkflowError('invalid', 'The weekend is days of the week, and cannot be every day.');
  try { new Intl.DateTimeFormat('en', { timeZone: n.timezone }); } catch { throw new WorkflowError('invalid', 'That is not a time zone.'); }
  await tx.query(
    `INSERT INTO followup_setting (tenant_id, first_after_days, repeat_every_days, max_followups, weekend_days, business_start, business_end, timezone, updated_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id) DO UPDATE SET first_after_days = $1, repeat_every_days = $2, max_followups = $3, weekend_days = $4, business_start = $5, business_end = $6, timezone = $7, updated_by = $8, updated_at = now()`,
    [n.firstAfterDays, n.repeatEveryDays, n.maxFollowups, n.weekendDays, n.businessStart, n.businessEnd, n.timezone, actor.label]);
  await audit(tx, { actor: actor.label, action: 'followup.settings_changed', entity: 'company', entityId: null, data: { from: cur, to: n } });
  return n;
}

export async function listHolidays(tx: Tx): Promise<Array<{ day: string; name: string }>> {
  return (await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM public_holiday ORDER BY day`)).rows;
}
export async function addHoliday(tx: Tx, actor: Actor, day: string, name: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new WorkflowError('invalid', 'Enter the date as year-month-day.');
  await tx.query(`INSERT INTO public_holiday (tenant_id, day, name) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, day) DO UPDATE SET name = $2`, [day, name.trim()]);
  await audit(tx, { actor: actor.label, action: 'followup.holiday_added', entity: 'company', entityId: null, data: { day, name } });
}
export async function removeHoliday(tx: Tx, actor: Actor, day: string): Promise<void> {
  await tx.query(`DELETE FROM public_holiday WHERE day = $1`, [day]);
  await audit(tx, { actor: actor.label, action: 'followup.holiday_removed', entity: 'company', entityId: null, data: { day } });
}

interface JobFacts { id: string; reference: string; customer_name: string | null; customer_email: string | null; mode: string | null; direction: string | null; shipment_id: string | null; current_department: string; status: string; assignee_user_id: string | null; handed_to_user_id: string | null; details: Record<string, any> | null }
export async function jobFacts(tx: Tx, jobId: string): Promise<JobFacts> {
  const j = (await tx.query(`SELECT id, reference, customer_name, customer_email, mode, direction, shipment_id, current_department, status, assignee_user_id, handed_to_user_id, details FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!j) throw new WorkflowError('not_found', 'Not found.');
  return j;
}

/** The customer's own time zone (More details of the customer), else the company's. */
export async function customerZone(tx: Tx, job: Pick<JobFacts, 'customer_email' | 'customer_name'>, fallback: string): Promise<string> {
  const email = job.customer_email?.trim().toLowerCase() ?? null;
  const r = (await tx.query(
    `SELECT timezone FROM client WHERE merged_into IS NULL AND timezone IS NOT NULL AND (($1::text IS NOT NULL AND ($1 = ANY(emails) OR split_part($1, '@', 2) = ANY(domains))) OR ($2::text IS NOT NULL AND lower(name) = lower($2))) LIMIT 1`,
    [email, job.customer_name])).rows[0];
  return r?.timezone ?? fallback;
}

export async function calendarFor(tx: Tx, job: Pick<JobFacts, 'customer_email' | 'customer_name'>, settings?: FollowupSettings): Promise<Calendar> {
  const s = settings ?? await loadSettings(tx);
  const holidays = new Set((await listHolidays(tx)).map((h) => h.day));
  return { ...DEFAULT_CALENDAR, weekend: s.weekendDays, holidays, businessStart: s.businessStart, businessEnd: s.businessEnd, timezone: await customerZone(tx, job, s.timezone) };
}

// ───────────────────────── the template ─────────────────────────

export async function listTemplates(tx: Tx) { return (await tx.query(`SELECT id, name, mode, direction, service, doc_types FROM doc_checklist_template ORDER BY created_at`)).rows; }
const okTypes = (t: string[]) => { const bad = t.find((x) => !(DOC_TYPES as readonly string[]).includes(x)); if (bad) throw new WorkflowError('invalid', `“${bad}” is not a document type MARSA reads.`); };
export async function saveTemplate(tx: Tx, actor: Actor, t: { id?: string; name: string; mode?: string | null; direction?: string | null; service?: string | null; docTypes: string[] }): Promise<string> {
  okTypes(t.docTypes);
  const vals = [t.name.trim(), t.mode ?? null, t.direction ?? null, t.service ?? null, [...new Set(t.docTypes)]];
  const id = t.id
    ? (await tx.query(`UPDATE doc_checklist_template SET name = $2, mode = $3, direction = $4, service = $5, doc_types = $6 WHERE id = $1 RETURNING id`, [t.id, ...vals])).rows[0]?.id
    : (await tx.query(`INSERT INTO doc_checklist_template (tenant_id, name, mode, direction, service, doc_types, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`, [...vals, actor.label])).rows[0].id;
  if (!id) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor: actor.label, action: t.id ? 'checklist.template_changed' : 'checklist.template_created', entity: 'checklist_template', entityId: id, data: { name: t.name, mode: t.mode ?? null, direction: t.direction ?? null, service: t.service ?? null, doc_types: t.docTypes } });
  return id as string;
}
export async function deleteTemplate(tx: Tx, actor: Actor, id: string): Promise<void> {
  await tx.query(`DELETE FROM doc_checklist_template WHERE id = $1`, [id]);
  await audit(tx, { actor: actor.label, action: 'checklist.template_deleted', entity: 'checklist_template', entityId: id, data: {} });
}

/** The documents a job starts with: the most specific matching template; else the types of the company's enabled expected-document rules for its direction; else nothing. */
export async function startingDocuments(tx: Tx, job: Pick<JobFacts, 'mode' | 'direction' | 'details'>): Promise<{ docTypes: string[]; from: 'template' | 'rules' | 'empty'; name: string | null }> {
  const service = (job.details?.service as string | undefined) ?? null;
  const ts = (await tx.query(`SELECT name, mode, direction, service, doc_types FROM doc_checklist_template ORDER BY created_at`)).rows
    .filter((t) => (!t.mode || t.mode === job.mode) && (!t.direction || t.direction === job.direction) && (!t.service || t.service === service))
    .map((t) => ({ t, score: [t.mode, t.direction, t.service].filter(Boolean).length }))
    .sort((a, b) => b.score - a.score);
  if (ts[0]) return { docTypes: ts[0].t.doc_types, from: 'template', name: ts[0].t.name };
  const rules = (await tx.query(`SELECT DISTINCT doc_type FROM doc_deadline_rule WHERE enabled AND NOT example AND (direction = 'any' OR direction = $1) ORDER BY doc_type`, [job.direction ?? 'any'])).rows.map((r) => r.doc_type as string);
  return rules.length ? { docTypes: rules, from: 'rules', name: null } : { docTypes: [], from: 'empty', name: null };
}

/** Gives the job its checklist from the template (once; documents added or removed by a person afterwards stay as they are). */
export async function ensureChecklist(tx: Tx, jobId: string, by = 'service:checklist'): Promise<number> {
  const j = await jobFacts(tx, jobId);
  if ((await tx.query(`SELECT 1 FROM job_followup WHERE job_id = $1`, [jobId])).rows[0]) return 0; // started before: never refilled
  await tx.query(`INSERT INTO job_followup (tenant_id, job_id) VALUES (app_current_tenant(), $1) ON CONFLICT DO NOTHING`, [jobId]);
  const start = await startingDocuments(tx, j);
  let n = 0;
  for (const t of start.docTypes) n += (await tx.query(`INSERT INTO job_document_item (tenant_id, job_id, doc_type, created_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [jobId, t, by])).rowCount ?? 0;
  if (n) await addEvent(tx, jobId, { department: null, kind: 'checklist.started', actor: by, summary: `Document checklist started with ${n} document${n === 1 ? '' : 's'}${start.name ? ` (${start.name})` : ''}.`, data: { from: start.from } });
  return n;
}

// ───────────────────────── the items ─────────────────────────

export interface Item {
  id: string; doc_type: string; label: string; status: ItemStatus; requested_at: string | null; requested_to: string[]; request_message_id: string | null;
  promised_by: string | null; promise_quote: string | null; document_id: string | null; received_at: string | null; received_via: string | null;
  next_followup_at: string | null; followup_count: number; last_followup_at: string | null; paused_until: string | null; paused_reason: string | null; escalated_at: string | null;
}
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const toItem = (r: Record<string, any>): Item => ({
  id: r.id, doc_type: r.doc_type, label: DOC_TYPE_LABEL[r.doc_type as DocType] ?? r.doc_type, status: r.status, requested_at: iso(r.requested_at), requested_to: r.requested_to ?? [], request_message_id: r.request_message_id,
  promised_by: r.promised_by ? (r.promised_by instanceof Date ? r.promised_by.toISOString().slice(0, 10) : String(r.promised_by).slice(0, 10)) : null, promise_quote: r.promise_quote, document_id: r.document_id, received_at: iso(r.received_at), received_via: r.received_via,
  next_followup_at: iso(r.next_followup_at), followup_count: r.followup_count, last_followup_at: iso(r.last_followup_at), paused_until: iso(r.paused_until), paused_reason: r.paused_reason, escalated_at: iso(r.escalated_at),
});

export interface ChecklistView {
  items: Item[]; received: number; total: number; nextReminder: string | null;
  followup: { hold_reason: string | null; hold_until: string | null; stopped_reason: string | null } | null;
}
export async function checklistView(tx: Tx, jobId: string): Promise<ChecklistView> {
  const items = (await tx.query(`SELECT *, to_char(promised_by, 'YYYY-MM-DD') AS promised_by FROM job_document_item WHERE job_id = $1 ORDER BY created_at, doc_type`, [jobId])).rows.map(toItem);
  const live = items.filter((i) => i.status !== 'not_needed');
  const next = items.filter((i) => WAITING.includes(i.status) && i.next_followup_at).map((i) => i.next_followup_at!).sort()[0] ?? null;
  const f = (await tx.query(`SELECT hold_reason, hold_until, stopped_reason FROM job_followup WHERE job_id = $1`, [jobId])).rows[0];
  return { items, received: live.filter((i) => i.status === 'received').length, total: live.length, nextReminder: next, followup: f ? { hold_reason: f.hold_reason, hold_until: iso(f.hold_until), stopped_reason: f.stopped_reason } : null };
}

async function itemOf(tx: Tx, jobId: string, itemId: string) {
  const r = (await tx.query(`SELECT * FROM job_document_item WHERE id = $1 AND job_id = $2 FOR UPDATE`, [itemId, jobId])).rows[0];
  if (!r) throw new WorkflowError('not_found', 'Not found.');
  return r as Record<string, any>;
}
const note = (tx: Tx, actor: Actor, jobId: string, action: string, data: Record<string, unknown>, summary: string) =>
  Promise.all([addEvent(tx, jobId, { department: null, kind: action, actor: actor.label, summary, data }), audit(tx, { actor: actor.label, action, entity: 'job', entityId: jobId, data })]);
const labelOf = (t: string) => DOC_TYPE_LABEL[t as DocType] ?? t;

export async function addItem(tx: Tx, actor: Actor, jobId: string, docType: string): Promise<void> {
  okTypes([docType]);
  await ensureChecklist(tx, jobId, actor.label);
  const r = await tx.query(`INSERT INTO job_document_item (tenant_id, job_id, doc_type, created_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id, job_id, doc_type) DO UPDATE SET status = CASE WHEN job_document_item.status = 'not_needed' THEN 'not_requested' ELSE job_document_item.status END, updated_at = now() RETURNING id`, [jobId, docType, actor.label]);
  await note(tx, actor, jobId, 'checklist.item_added', { doc_type: docType, item: r.rows[0].id }, `${labelOf(docType)} added to the document checklist.`);
}
/** Removing an item that was never asked for deletes it; anything already asked for is marked "not needed" (its history stays). */
export async function removeItem(tx: Tx, actor: Actor, jobId: string, itemId: string): Promise<void> {
  const it = await itemOf(tx, jobId, itemId);
  if (it.status === 'not_requested') { await tx.query(`DELETE FROM job_document_item WHERE id = $1`, [itemId]); await note(tx, actor, jobId, 'checklist.item_removed', { doc_type: it.doc_type }, `${labelOf(it.doc_type)} removed from the document checklist.`); return; }
  await markNotNeeded(tx, actor, jobId, itemId);
}
export async function markNotNeeded(tx: Tx, actor: Actor, jobId: string, itemId: string): Promise<void> {
  const it = await itemOf(tx, jobId, itemId);
  await tx.query(`UPDATE job_document_item SET status = 'not_needed', next_followup_at = NULL, paused_until = NULL, paused_reason = NULL, updated_at = now() WHERE id = $1`, [itemId]);
  await note(tx, actor, jobId, 'checklist.not_needed', { doc_type: it.doc_type, was: it.status }, `${labelOf(it.doc_type)} marked as not needed.`);
}
export async function markReceived(tx: Tx, actor: Actor, jobId: string, itemId: string, documentId: string | null = null): Promise<void> {
  const it = await itemOf(tx, jobId, itemId);
  await tx.query(`UPDATE job_document_item SET status = 'received', received_at = now(), received_via = COALESCE(received_via, 'by hand'), document_id = COALESCE($2, document_id), next_followup_at = NULL, paused_until = NULL, paused_reason = NULL, updated_at = now() WHERE id = $1`, [itemId, documentId]);
  await note(tx, actor, jobId, 'checklist.received_by_hand', { doc_type: it.doc_type, was: it.status, document_id: documentId }, `${labelOf(it.doc_type)} marked as received.`);
}
export async function changePromise(tx: Tx, actor: Actor, jobId: string, itemId: string, day: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new WorkflowError('invalid', 'Enter the date as year-month-day.');
  const it = await itemOf(tx, jobId, itemId);
  const j = await jobFacts(tx, jobId);
  const cal = await calendarFor(tx, j);
  await tx.query(`UPDATE job_document_item SET status = 'promised', promised_by = $2, promise_quote = COALESCE(promise_quote, 'set by a person'), next_followup_at = $3, paused_until = NULL, paused_reason = NULL, updated_at = now() WHERE id = $1`, [itemId, day, workingMorningAfter(day, cal)]);
  await note(tx, actor, jobId, 'checklist.promise_changed', { doc_type: it.doc_type, from: it.promised_by, to: day }, `${labelOf(it.doc_type)}: promised date set to ${day}.`);
}
export async function pauseItem(tx: Tx, actor: Actor, jobId: string, itemId: string, until: string | null): Promise<void> {
  const it = await itemOf(tx, jobId, itemId);
  const j = await jobFacts(tx, jobId);
  const cal = await calendarFor(tx, j);
  const resume = until ? workingMorningAfter(new Date(new Date(`${until}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10), cal) : FAR_FUTURE;
  await tx.query(`UPDATE job_document_item SET paused_until = $2, paused_reason = 'paused by a person', next_followup_at = CASE WHEN $3::boolean THEN $2 ELSE next_followup_at END, updated_at = now() WHERE id = $1`, [itemId, resume, !!until]);
  await note(tx, actor, jobId, 'checklist.paused', { doc_type: it.doc_type, until }, `Reminders for ${labelOf(it.doc_type)} paused${until ? ` until ${until}` : ''}.`);
}
export async function resumeItem(tx: Tx, actor: Actor, jobId: string, itemId: string, now = new Date()): Promise<void> {
  const it = await itemOf(tx, jobId, itemId);
  await tx.query(`UPDATE job_document_item SET paused_until = NULL, paused_reason = NULL, next_followup_at = $2, escalated_at = NULL, updated_at = now() WHERE id = $1`, [itemId, now]);
  await tx.query(`UPDATE job_followup SET hold_reason = NULL, hold_until = NULL, stopped_reason = NULL, updated_at = now() WHERE job_id = $1`, [jobId]);
  await note(tx, actor, jobId, 'checklist.resumed', { doc_type: it.doc_type }, `Reminders for ${labelOf(it.doc_type)} resumed.`);
}
/** "Chase now": the reminder is due at once (still a draft for a person to approve; the send window still applies). */
export async function chaseNow(tx: Tx, actor: Actor, jobId: string, itemId: string, now = new Date()): Promise<void> {
  const it = await itemOf(tx, jobId, itemId);
  if (!WAITING.includes(it.status) && it.status !== 'not_requested') throw new WorkflowError('conflict', 'There is nothing to chase for this document.');
  await tx.query(`UPDATE job_document_item SET status = CASE WHEN status = 'not_requested' THEN 'requested' ELSE status END, requested_at = COALESCE(requested_at, $2), next_followup_at = $2, paused_until = NULL, paused_reason = NULL, updated_at = now() WHERE id = $1`, [itemId, now]);
  await tx.query(`UPDATE job_followup SET hold_reason = NULL, hold_until = NULL, stopped_reason = NULL, updated_at = now() WHERE job_id = $1`, [jobId]);
  await note(tx, actor, jobId, 'checklist.chase_now', { doc_type: it.doc_type }, `${labelOf(it.doc_type)}: a reminder was asked for now.`);
}
/** "This file also holds a <type>" (one PDF with several documents). */
export async function alsoHolds(tx: Tx, actor: Actor, documentId: string, docType: string): Promise<void> {
  okTypes([docType]);
  await tx.query(`INSERT INTO document_also (tenant_id, document_id, doc_type, added_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [documentId, docType, actor.label]);
  await audit(tx, { actor: actor.label, action: 'document.also_holds', entity: 'document', entityId: documentId, data: { doc_type: docType } });
}

// ───────────────────────── scheduling helpers shared with the engine ─────────────────────────

/** The earliest cut-off on the job's shipment (SI, VGM, gate-in / CY, CFS, documents). */
export async function nextCutoff(tx: Tx, job: Pick<JobFacts, 'shipment_id'>): Promise<{ kind: string; at: Date } | null> {
  if (!job.shipment_id) return null;
  const r = (await tx.query(`SELECT kind, due_at FROM deadline WHERE shipment_id = $1 AND kind IN ('si_cutoff', 'vgm_cutoff', 'cy_cutoff', 'cfs_cutoff', 'doc_cutoff') ORDER BY due_at LIMIT 1`, [job.shipment_id])).rows[0];
  return r ? { kind: r.kind, at: new Date(r.due_at) } : null;
}
export { scheduleNext, addWorkingDays, localParts };

/** The people who work a job: its owner (assignee or the person it was handed to), else the Owners and Managers. */
export async function jobPeople(tx: Tx, job: Pick<JobFacts, 'assignee_user_id' | 'handed_to_user_id'>): Promise<string[]> {
  const own = [job.assignee_user_id, job.handed_to_user_id].filter(Boolean) as string[];
  const active = own.length ? (await tx.query(`SELECT id FROM app_user WHERE id = ANY($1) AND status = 'active'`, [own])).rows.map((r) => r.id as string) : [];
  return active.length ? active : await escalationPeople(tx, job);
}
/** The job's owner plus every active Owner and Manager (who can see every job). */
export async function escalationPeople(tx: Tx, job: Pick<JobFacts, 'assignee_user_id' | 'handed_to_user_id'>): Promise<string[]> {
  const own = [job.assignee_user_id, job.handed_to_user_id].filter(Boolean) as string[];
  const rows = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (role IN ('owner', 'manager') OR id = ANY($1))`, [own])).rows;
  return [...new Set(rows.map((r) => r.id as string))];
}

/** A task for each person (never twice while the same one is still open), with the person's own channels alerted. */
export async function raiseTask(tx: Tx, users: string[], title: string, detail: string, link: string, by = 'service:followups'): Promise<number> {
  let n = 0;
  for (const u of new Set(users)) {
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND title = $3 AND status = 'open'`, [u, link, title.slice(0, 300)])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [u, title.slice(0, 300), detail.slice(0, 2000), link, by]);
    await alertTask(tx, u, title, link);
    n++;
  }
  return n;
}
export const docLabel = labelOf;
