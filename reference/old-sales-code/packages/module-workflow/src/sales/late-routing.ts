import { mayWorkIn, visibleDepartments } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, jobRow, jobVisibleTo, ownJobSql, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { LEVELS, standing, type Level } from './late.ts';
import { reasonOf, readCarrierReply, type CarrierReading } from './late-ops.ts';
import { AUTOMATION } from './sourcing.ts';

/**
 * A customer who asks to change (or cancel) a job that has left Sales. The mail lands in the SALES mailbox, and the people who can act on it (the
 * department holding the job: Documentation, Operations, Customs) do not read that mailbox. The real risk is nobody there seeing it until the vessel has
 * sailed, so this does three things, and does not try to understand what the change IS:
 *   1. DETECT BROADLY: any request to change something about a job past Sales counts, whatever the field. A false flag costs a glance; a miss costs a vessel.
 *   2. HAND OVER: a late-change request is created for the job, with the customer's own new words, how far the job had gone and the next cut-off, and an
 *      in-app alert goes to everyone in the department that holds the job. It is not left as a note in the Sales view.
 *   3. MAKE IT VISIBLE AND ESCALATE: until someone says "I'm on it", it stays on the job, the queue and the Alerts list, and it is escalated: a reminder, then the
 *      Owners and Managers, then again if a cut-off passes with nobody on it. (Alerts are in the app; MARSA sends no mail by itself.)
 */

/** The steps of escalation. Each happens once. Times are since the request arrived, or before the next cut-off. */
export const ESCALATION = {
  reminderAfterMinutes: 30,
  managersAfterMinutes: 120,
  managersWhenCutoffWithinHours: 12,
  /** The level is unknown, or a cut-off has already passed: it cannot wait as long. */
  urgentManagersAfterMinutes: 60,
} as const;

/** Words that read as asking for something to change. Broad on purpose, for jobs past Sales only (a false flag costs a glance; a miss can cost a vessel). */
const LATE_CUE = /\b(chang(?:e|ed|es|ing)|amend(?:ed|ment|ments|ing)?|revis(?:e|ed|ion)|correct(?:ion|ed|ing|s)?|updat(?:e|ed|ing)|replac(?:e|ed|ing)|modif(?:y|ied|ication)|alter(?:ed|ation)?|wrong|mistake|typo|incorrect|instead of|rather than|should (?:be|have been|read)|must (?:be|read)|need(?:s)? to (?:be|change|go)|please (?:add|remove|put|use|make|send it to)|(?:add|remove|delete) (?:the|a|an)|cancel(?:led|ling|lation)?|call(?:ing)? (?:it )?off|no longer|postpone|delay|hold|re-?route|divert|switch|move(?:d)? (?:it )?to|HS code|marks|freight (?:prepaid|collect)|prepaid|collect|consignee|notify|shipper|VGM|seal|package count|description)\b|تغيير|تعديل|تصحيح|إلغاء|الغاء|خطأ|بدلاً من/i;

export const looksLikeLateChange = (text: string) => LATE_CUE.test(text);

/** The customer's own new words, cut to what a person needs to read. */
const EXCERPT = 2000;
export const excerptOf = (text: string) => { const t = text.trim(); return t.length > EXCERPT ? `${t.slice(0, EXCERPT)}…` : t; };

export interface LateRequestRow {
  id: string; job_id: string; job_reference: string; kind: 'change' | 'cancellation'; from_addr: string | null; subject: string | null; received_at: string | null;
  verified: boolean; verify_note: string | null; department: string; level: Level; request_text: string; parsed: Record<string, unknown>;
  next_cutoff_at: string | null; status: 'open' | 'acknowledged' | 'resolved' | 'dismissed'; acknowledged_by: string | null; acknowledged_at: string | null;
  resolved_by: string | null; resolved_at: string | null; resolution: string | null; escalation: number; created_at: string; carrier_reply: CarrierReading | null;
  current_department: string; customer_name: string | null; stage_label?: string;
}

/**
 * Who is told about a late request. Department-wide for every department except Sales (decision of 2 Dec 2026, MARSA-SEC-002): the active people of the department the job is in, and its
 * assignee. For a job in SALES the owning Sales manager(s) (D-69: assigned, allocated, handed to, or who started it) and the Owners and Managers; when nobody owns it yet, the Owners and Managers, who are the people able to open and allocate it.
 */
async function holders(tx: Tx, job: JobRow): Promise<string[]> {
  if (job.current_department === 'sales') {
    const j = (await tx.query(`SELECT assignee_user_id, allocated_to_user_id, handed_to_user_id, created_by FROM job WHERE id = $1`, [job.id])).rows[0] ?? {};
    const mine = [j.assignee_user_id, j.allocated_to_user_id, j.handed_to_user_id, typeof j.created_by === 'string' && j.created_by.startsWith('user:') ? j.created_by.slice(5) : null].filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x));
    const owners = mine.length ? (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND id = ANY($1::uuid[]) AND role IN ('sales_manager', 'sales_coordinator')`, [mine])).rows.map((r) => r.id as string) : [];
    if (owners.length) return [...new Set([...owners, ...(await managers(tx))])];
    // nobody owns it yet: only an Owner or a Manager can open it to allocate it (a Sales manager cannot see an unowned enquiry, D-69), so only they are told
    return managers(tx);
  }
  const rows = (await tx.query(
    `SELECT DISTINCT u.id FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id
     WHERE u.status = 'active' AND (u.id = $2 OR $1 = ANY (coalesce(d.functions, ARRAY[u.department])))`, [job.current_department, job.assignee_user_id])).rows;
  return rows.map((r) => r.id as string);
}

/** Owners and Managers: who is told when a department has not picked it up. */
async function managers(tx: Tx): Promise<string[]> {
  return (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role IN ('owner', 'manager')`)).rows.map((r) => r.id as string);
}

async function alertPeople(tx: Tx, userIds: string[], kind: 'late_change' | 'late_change_escalated', job: JobRow, req: { id: string; level: Level; kindOfRequest: string; from: string | null }, extra: Record<string, unknown> = {}) {
  for (const uid of new Set(userIds)) {
    await tx.query(
      `INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, job_id, data) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
      [uid, kind, job.shipment_id, job.id, JSON.stringify({ reference: job.reference, request_id: req.id, level: req.level, level_label: LEVELS[req.level].label, request: req.kindOfRequest, from: req.from, department: job.current_department, ...extra })]);
  }
}

export async function createLateRequest(tx: Tx, job: JobRow, r: {
  mailHash: string; kind: 'change' | 'cancellation'; from: string | null; subject: string | null; receivedAt: Date | null; text: string;
  parsed?: Record<string, unknown>; verified: boolean; verifyNote?: string | null;
}, now = new Date()): Promise<{ id: string; created: boolean; level: Level }> {
  const st = await standing(tx, job, now);
  const tag = reasonOf(r.text);
  const ins = await tx.query(
    `INSERT INTO late_request (tenant_id, job_id, mail_hash, kind, from_addr, subject, received_at, verified, verify_note, department, level, request_text, parsed, next_cutoff_at, reason, reason_rank)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ON CONFLICT (tenant_id, mail_hash) DO NOTHING RETURNING id`,
    [job.id, r.mailHash, r.kind, r.from, (r.subject ?? '').slice(0, 300), r.receivedAt, r.verified, r.verifyNote ?? null, job.current_department, st.level, excerptOf(r.text), JSON.stringify(r.parsed ?? {}), st.nextCutoffAt, tag.reason, tag.rank]);
  if (!ins.rowCount) return { id: '', created: false, level: st.level };
  const id = ins.rows[0].id as string;
  await addEvent(tx, job.id, {
    department: job.current_department, kind: 'late_change.requested', actor: AUTOMATION.label,
    summary: `${r.kind === 'cancellation' ? 'CANCELLATION' : 'CHANGE'} REQUEST from ${r.from ?? 'the customer'} on a job that has left Sales (${LEVELS[st.level].label.toLowerCase()}). ${r.verified ? '' : `The sender could NOT be verified (${r.verifyNote ?? 'authentication failed'}): confirm with the customer before acting. `}It was sent to the ${job.current_department} team's alerts; someone needs to say they are on it.`,
    data: { request_id: id, level: st.level },
  });
  const who = await holders(tx, job);
  await alertPeople(tx, who, 'late_change', job, { id, level: st.level, kindOfRequest: r.kind, from: r.from }, { next_cutoff_at: st.nextCutoffAt?.toISOString() ?? null, verified: r.verified });
  await audit(tx, { actor: AUTOMATION.label, action: 'late_change.requested', entity: 'job', entityId: job.id, data: { request_id: id, level: st.level, kind: r.kind, alerted: who.length } });
  return { id, created: true, level: st.level };
}

// ── what the department sees ──

const SELECT = `SELECT r.*, j.reference AS job_reference, j.current_department, j.customer_name FROM late_request r JOIN job j ON j.tenant_id = r.tenant_id AND j.id = r.job_id`;

/** Open requests for jobs the caller may see (past Sales), most urgent first: a passed or unplaced cut-off, then the nearest one. */
export async function listLateRequests(tx: Tx, actor: Actor, opts: { jobId?: string; includeClosed?: boolean } = {}): Promise<LateRequestRow[]> {
  const depts = visibleDepartments({ role: actor.role, functions: actor.functions }).filter((d) => d !== 'sales');
  if (!depts.length) return [];
  const own = ownJobSql(actor, 'j', 4);   // a Sales manager's or coordinator's own jobs only (D-69)
  const rows = (await tx.query(
    `${SELECT} WHERE j.current_department = ANY($1) AND ($2::uuid IS NULL OR r.job_id = $2) AND ($3 OR r.status IN ('open', 'acknowledged'))${own.sql}
     ORDER BY (r.status = 'open') DESC, r.next_cutoff_at NULLS FIRST, r.reason_rank, r.created_at DESC LIMIT 200`, [depts, opts.jobId ?? null, !!opts.includeClosed, ...own.params])).rows;
  return rows as LateRequestRow[];
}

export const mayHandleLate = (a: { role: Actor['role']; functions: Actor['functions'] }, department: string) => mayWorkIn(a, department as Parameters<typeof mayWorkIn>[1]);

async function loadOpen(tx: Tx, actor: Actor, id: string): Promise<{ r: LateRequestRow; job: JobRow }> {
  const r = (await tx.query(`${SELECT} WHERE r.id = $1 FOR UPDATE OF r`, [id])).rows[0] as LateRequestRow | undefined;
  if (!r) throw new WorkflowError('not_found', 'Not found.');
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [r.job_id])).rows[0] as JobRow);
  if (!visibleDepartments({ role: actor.role, functions: actor.functions }).includes(job.current_department) || !(await jobVisibleTo(tx, actor, job.id))) throw new WorkflowError('not_found', 'Not found.');
  if (!mayHandleLate({ role: actor.role, functions: actor.functions }, job.current_department)) throw new WorkflowError('forbidden', 'This job is not in your department.');
  return { r, job };
}

/** "I'm on it": the request stops escalating, and the job is assigned to the person. */
export async function acknowledgeLateRequest(tx: Tx, actor: Actor, id: string): Promise<void> {
  const { r, job } = await loadOpen(tx, actor, id);
  if (r.status !== 'open') throw new WorkflowError('conflict', r.status === 'acknowledged' ? 'Someone is already on it.' : 'This has already been dealt with.');
  await tx.query(`UPDATE late_request SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now() WHERE id = $1`, [id, actor.label]);
  if (actor.userId) await tx.query(`UPDATE job SET assignee_user_id = $2, updated_at = now() WHERE id = $1`, [job.id, actor.userId]);
  await addEvent(tx, job.id, { department: job.current_department, kind: 'late_change.acknowledged', actor: actor.label, summary: `${actor.label.replace(/^user:/, 'A person')} is on the customer's ${r.kind} request.` });
}

/** The request is dealt with: applied, handled with the carrier, or not a change after all. */
export async function resolveLateRequest(tx: Tx, actor: Actor, id: string, resolution: 'handled' | 'not_a_change', note?: string): Promise<void> {
  const { r, job } = await loadOpen(tx, actor, id);
  if (!['open', 'acknowledged'].includes(r.status)) throw new WorkflowError('conflict', 'This has already been dealt with.');
  await tx.query(`UPDATE late_request SET status = $2, resolved_by = $3, resolved_at = now(), resolution = $4, acknowledged_by = coalesce(acknowledged_by, $3), acknowledged_at = coalesce(acknowledged_at, now()) WHERE id = $1`,
    [id, resolution === 'handled' ? 'resolved' : 'dismissed', actor.label, (note ?? '').trim().slice(0, 300) || resolution]);
  await tx.query(`UPDATE job SET details = details - 'pending_confirmation' WHERE id = $1`, [job.id]);
  await addEvent(tx, job.id, { department: job.current_department, kind: 'late_change.resolved', actor: actor.label, summary: `The customer's ${r.kind} request was ${resolution === 'handled' ? 'handled' : 'judged not to be a change'}${note?.trim() ? `: ${note.trim().slice(0, 200)}` : ''}.` });
}

/** Applying or dismissing a parsed proposal settles the open requests that carried it (a person has clearly dealt with the change). */
export async function settleLateRequests(tx: Tx, actor: Actor, jobId: string, resolution: string): Promise<void> {
  await tx.query(
    `UPDATE late_request SET status = 'resolved', resolved_by = $2, resolved_at = now(), resolution = $3, acknowledged_by = coalesce(acknowledged_by, $2), acknowledged_at = coalesce(acknowledged_at, now())
     WHERE job_id = $1 AND status IN ('open', 'acknowledged') AND kind = 'change'`, [jobId, actor.label, resolution]);
}

// ── escalation (the worker's timer) ──

/** Which step an open request is due for, given its age and how far away the cut-off is. Pure, so it can be tested without a database. */
export function dueStep(r: { escalation: number; createdAt: Date; level: Level; nextCutoffAt: Date | null; unplaced: boolean }, now: Date): 0 | 1 | 2 | 3 {
  const ageMin = (now.getTime() - r.createdAt.getTime()) / 60_000;
  const toCutoffH = r.nextCutoffAt ? (r.nextCutoffAt.getTime() - now.getTime()) / 3_600_000 : null;
  const urgent = r.level === 'unknown' || r.level === 'after_cutoff' || r.unplaced;
  // 3: the cut-off we were counting on has passed with nobody on it (placed in time, and now behind us).
  if (r.nextCutoffAt && toCutoffH! <= 0 && r.escalation < 3) return 3;
  const managersDue = ageMin >= (urgent ? ESCALATION.urgentManagersAfterMinutes : ESCALATION.managersAfterMinutes) || (toCutoffH != null && toCutoffH <= ESCALATION.managersWhenCutoffWithinHours);
  if (managersDue && r.escalation < 2) return 2;
  if (ageMin >= ESCALATION.reminderAfterMinutes && r.escalation < 1) return 1;
  return 0;
}

/**
 * One pass over one company's open requests that nobody has acknowledged. Reminds the department, then tells the Owners and Managers, then tells them
 * again if a cut-off passes. Returns what it did. Alerts only: nothing is sent.
 */
export async function escalateLateRequests(tx: Tx, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const open = (await tx.query(`${SELECT} WHERE r.status = 'open' ORDER BY r.created_at`)).rows as LateRequestRow[];
  for (const r of open) {
    const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [r.job_id])).rows[0] as JobRow);
    if (job.status !== 'open') continue;
    const st = await standing(tx, job, now);
    // The cut-off we are racing is the one that was ahead when the request ARRIVED (kept as it was): once it has passed with nobody on it, that is step 3.
    // If it could not be placed then and can now (cut-offs entered later), it is remembered from now on.
    if (!r.next_cutoff_at && st.nextCutoffAt) await tx.query(`UPDATE late_request SET next_cutoff_at = $2 WHERE id = $1`, [r.id, st.nextCutoffAt]);
    const next = r.next_cutoff_at ? new Date(r.next_cutoff_at) : st.nextCutoffAt;
    const step = dueStep({ escalation: r.escalation, createdAt: new Date(r.created_at), level: st.level, nextCutoffAt: next, unplaced: st.unplaced }, now);
    if (!step) continue;
    const req = { id: r.id, level: st.level, kindOfRequest: r.kind, from: r.from_addr };
    const ageH = Math.max(1, Math.round((now.getTime() - new Date(r.created_at).getTime()) / 3_600_000));
    if (step === 1) {
      await alertPeople(tx, await holders(tx, job), 'late_change', job, req, { reminder: true });
      await addEvent(tx, job.id, { department: job.current_department, kind: 'late_change.reminder', actor: AUTOMATION.label, summary: `Reminder: the customer's ${r.kind} request has been waiting ${Math.round((now.getTime() - new Date(r.created_at).getTime()) / 60_000)} minutes and nobody has said they are on it.` });
    } else {
      const passed = step === 3;
      const why = passed ? 'A CUT-OFF HAS PASSED and nobody picked it up' : next && (next.getTime() - now.getTime()) / 3_600_000 <= ESCALATION.managersWhenCutoffWithinHours ? `the next cut-off is within ${Math.max(0, Math.round((next.getTime() - now.getTime()) / 3_600_000))} hours` : st.level === 'unknown' ? 'nobody knows how far the booking has gone' : `unanswered for ${ageH} hour${ageH === 1 ? '' : 's'}`;
      await alertPeople(tx, [...(await managers(tx)), ...(passed ? await holders(tx, job) : [])], 'late_change_escalated', job, req, { why, cutoff_passed: passed });
      await addEvent(tx, job.id, { department: job.current_department, kind: 'late_change.escalated', actor: AUTOMATION.label, summary: `ESCALATED to the Owners and Managers: the customer's ${r.kind} request is unanswered and ${why}.` });
    }
    await tx.query(`UPDATE late_request SET escalation = $2, escalated_at = $3 WHERE id = $1`, [r.id, step, now]);
    await audit(tx, { actor: AUTOMATION.label, action: 'late_change.escalated', entity: 'job', entityId: job.id, data: { request_id: r.id, step } });
    did.push(`${job.reference}: step ${step}`);
  }
  return did;
}

/**
 * The carrier answered our drafted request for a late change. Their reply is read and kept on the open request as a SUGGESTION, and the people who
 * hold the job are alerted. Nothing is recorded from it (no carrier state, no fee, no charge): a person confirms it on the request.
 */
export async function noteCarrierReply(tx: Tx, job: JobRow, from: string | null, carrierName: string, body: string, now = new Date()): Promise<{ reading: CarrierReading; requestId: string | null }> {
  const reading: CarrierReading = { ...readCarrierReply(body), from, at: now.toISOString() };
  const req = (await tx.query(`SELECT id, level, kind FROM late_request WHERE job_id = $1 AND status IN ('open', 'acknowledged') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [job.id])).rows[0];
  if (req) await tx.query(`UPDATE late_request SET carrier_reply = $2 WHERE id = $1`, [req.id, JSON.stringify(reading)]);
  const says = reading.verdict === 'accepted' ? 'reads as ACCEPTED' : reading.verdict === 'refused' ? 'reads as REFUSED' : 'is not clear either way';
  const fee = reading.fee ? `, fee ${reading.fee.amount} ${reading.fee.currency}` : '';
  const needs = reading.needs?.length ? `; they ask for ${reading.needs.join(', ')}` : '';
  const vessel = reading.vessel === 'at_risk' ? '; they say the vessel may be MISSED' : reading.vessel === 'ok' ? '; they say the vessel can still be made' : '';
  await addEvent(tx, job.id, {
    department: job.current_department, kind: 'amendment_request.reply', actor: AUTOMATION.label,
    summary: `${carrierName} answered the request for a late change: it ${says}${fee}${needs}${vessel}. This is a reading of their email, not a record: ${req ? 'check it and confirm it on the request' : 'read their email'}. The bill of lading, the manifest and the declaration change only when they do it.`,
    data: { verdict: reading.verdict, fee: reading.fee, vessel: reading.vessel, request_id: req?.id ?? null },
  });
  if (req) await alertPeople(tx, await holders(tx, job), 'late_change', job, { id: req.id, level: req.level, kindOfRequest: req.kind, from }, { carrier_replied: true, verdict: reading.verdict });
  return { reading, requestId: req?.id ?? null };
}
