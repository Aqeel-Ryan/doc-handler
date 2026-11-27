import type { Tx } from '@marsa/db';
import type { Department } from '@marsa/access';
import { audit, dbEntitlements, MODULE_LABEL, notLicensedLine, type ModuleName } from '@marsa/kernel';
import { composeDraft, customerLanguage, type DraftLanguage } from '../drafts/language.ts';
import { handoverChecks, HandoverBlocked } from '../handover.ts';
import { addEvent, createJob, WorkflowError, type Actor, type JobInput, type JobRow } from '../jobs.ts';
import { companyName } from '../sales/sourcing.ts';
import { EMAIL_RE } from '../sales/text.ts';
import { getThread, setThreadCc } from '../thread.ts';
import { applyFieldWrites, HUB_FIELDS } from './fields.ts';
import { queueOutbound } from './writes.ts';

/**
 * Standalone modules. Every module can START a job by itself, from its own kind of request, in its own department; a job that arrives from the company's TMS lands in the connection's entry
 * department. A step the company does not license is not shown as a step: it is one collapsed line fed by what is known (an outside note a person wrote, or the TMS), and a handover to a
 * department the company does not license becomes an email on the customer thread to an external contact, through the ApprovalGate, with no internal queue.
 */
export const ENTRY_DEPARTMENT: Record<ModuleName, Department> = { sales: 'sales', ops_docs: 'documentation', customs: 'customs', transport: 'transport', accounts: 'accounts' };
export const ENTRY_LABEL: Record<ModuleName, string> = { sales: 'an enquiry', ops_docs: 'documents or a booking', customs: 'a customs request', transport: 'a delivery request', accounts: 'a charge or a supplier invoice' };
export const DEPARTMENT_MODULE: Record<Department, ModuleName> = { sales: 'sales', documentation: 'ops_docs', operations: 'ops_docs', customs: 'customs', transport: 'transport', accounts: 'accounts' };

/** The department a job starts in when it is not started from a named module: Sales if licensed, else the first licensed module's. */
export async function defaultEntryDepartment(tx: Tx): Promise<Department> {
  const on = await dbEntitlements(tx).all();
  if (on.includes('sales') || !on.length) return 'sales';
  return ENTRY_DEPARTMENT[on[0]!];
}

export async function createEntryJob(tx: Tx, actor: Actor, module: ModuleName, input: JobInput & { note?: string | null }, now = new Date()): Promise<JobRow> {
  if (!(await dbEntitlements(tx).has(module))) throw new WorkflowError('forbidden', notLicensedLine(module));
  const { note, ...fields } = input;
  const job = await createJob(tx, actor, { ...fields, details: note ? { entry_note: note } : undefined }, { department: ENTRY_DEPARTMENT[module], now });
  // What the person typed remembers that it came from a person.
  const writes = Object.entries(fields).filter(([k, v]) => HUB_FIELDS[k] && v !== undefined && v !== null && v !== '').map(([field, value]) => ({ field, value, source: { kind: 'person' as const, ref: actor.label } }));
  if (writes.length) await applyFieldWrites(tx, actor.label, job.id, writes);
  await addEvent(tx, job.id, { department: ENTRY_DEPARTMENT[module], kind: 'job.started', actor: actor.label, summary: `Started from ${ENTRY_LABEL[module]} (${MODULE_LABEL[module]}).`, data: { module } });
  await audit(tx, { actor: actor.label, action: 'job.entry_created', entity: 'job', entityId: job.id, data: { module, entry: ENTRY_LABEL[module] } });
  return job;
}

// ───────────────────────── steps the company does not license ─────────────────────────
export const STEPS = ['enquiry', 'quote', 'booking', 'documents', 'tracking', 'customs', 'delivery', 'invoice'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_MODULE: Record<Step, ModuleName> = { enquiry: 'sales', quote: 'sales', booking: 'sales', documents: 'ops_docs', tracking: 'ops_docs', customs: 'customs', delivery: 'transport', invoice: 'accounts' };
const STEP_LABEL: Record<Step, string> = { enquiry: 'Enquiry', quote: 'Quote', booking: 'Booking', documents: 'Documents', tracking: 'Tracking', customs: 'Customs', delivery: 'Delivery', invoice: 'Invoicing' };

export async function recordOutside(tx: Tx, actor: Actor, jobId: string, a: { step: Step; note: string; outcomeOn?: string | null; documentId?: string | null }): Promise<void> {
  if (!(STEPS as readonly string[]).includes(a.step)) throw new WorkflowError('invalid', 'Unknown step.');
  if (await dbEntitlements(tx).has(STEP_MODULE[a.step])) throw new WorkflowError('conflict', 'This step is handled in MARSA: work it there.');
  if (a.note.trim().length < 3) throw new WorkflowError('invalid', 'Say what happened, in a few words.');
  if (a.outcomeOn && !/^\d{4}-\d{2}-\d{2}$/.test(a.outcomeOn)) throw new WorkflowError('invalid', 'Enter the date as year-month-day.');
  await tx.query(`INSERT INTO job_outside_note (tenant_id, job_id, step, note, outcome_on, document_id, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [jobId, a.step, a.note.trim(), a.outcomeOn ?? null, a.documentId ?? null, actor.label]);
  await addEvent(tx, jobId, { department: null, kind: 'outside.recorded', actor: actor.label, summary: `${STEP_LABEL[a.step]}: ${a.note.trim()}`, data: { step: a.step, outcome_on: a.outcomeOn ?? null } });
  await audit(tx, { actor: actor.label, action: 'job.outside_recorded', entity: 'job', entityId: jobId, data: { step: a.step, note: a.note.trim(), outcome_on: a.outcomeOn ?? null } });
}

export interface OutsideLine { step: Step; module: ModuleName; line: string; from: 'note' | 'tms' | 'none'; note_id: string | null }
/** The steps of this job that the company does not license, each as one line from what is really known. */
export async function outsideView(tx: Tx, jobId: string): Promise<{ licensed: ModuleName[]; lines: OutsideLine[] }> {
  const licensed = await dbEntitlements(tx).all();
  const notes = (await tx.query(`SELECT DISTINCT ON (step) id, step, note, to_char(outcome_on, 'DD Mon') AS d FROM job_outside_note WHERE job_id = $1 ORDER BY step, created_at DESC`, [jobId])).rows;
  const tms = (await tx.query(`SELECT c.name FROM hub_external_ref r JOIN hub_connection c ON c.id = r.connection_id WHERE r.job_id = $1 ORDER BY r.created_at LIMIT 1`, [jobId])).rows[0]?.name as string | undefined;
  return {
    licensed,
    lines: STEPS.filter((s) => !licensed.includes(STEP_MODULE[s])).map((s) => {
      const n = notes.find((x) => x.step === s);
      if (n) return { step: s, module: STEP_MODULE[s], line: `${STEP_LABEL[s]} – ${n.note}${n.d ? `, ${n.d}` : ''}`, from: 'note' as const, note_id: n.id };
      if (tms) return { step: s, module: STEP_MODULE[s], line: `${STEP_LABEL[s]} – in your TMS (${tms})`, from: 'tms' as const, note_id: null };
      return { step: s, module: STEP_MODULE[s], line: `${STEP_LABEL[s]} – handled outside MARSA`, from: 'none' as const, note_id: null };
    }),
  };
}

// ───────────────────────── handover to a department the company does not license ─────────────────────────
const DEPT_AR: Record<Department, string> = { sales: 'المبيعات', documentation: 'المستندات', operations: 'العمليات', customs: 'التخليص الجمركي', transport: 'النقل', accounts: 'الحسابات' };
const DEPT_EN: Record<Department, string> = { sales: 'sales', documentation: 'documentation', operations: 'operations', customs: 'customs clearance', transport: 'transport', accounts: 'accounts' };
function outsideIntro(a: { reference: string; customer: string | null; dept: Department; contacts: string[]; company: string; subject: string }) {
  const who = a.contacts.join(', ');
  return {
    en: () => ({ subject: a.subject, body: [`Dear ${a.customer ?? 'Sir/Madam'},`, '', `From now on ${DEPT_EN[a.dept]} for your shipment ${a.reference} is handled by ${who}. They are copied on this email and will continue the conversation on this thread.`, '', 'Best regards,', a.company].join('\n') }),
    ar: () => ({ subject: a.subject, body: [`السيد/السيدة ${a.customer ?? 'الفاضل'}،`, '', `من الآن تتولى الجهة التالية أعمال ${DEPT_AR[a.dept]} لشحنتكم ${a.reference}: ${who}. وهي في نسخة من هذه الرسالة وستتابع المراسلة في هذا الخيط.`, '', 'مع أطيب التحيات،', a.company].join('\n') }),
  };
}

/**
 * A job goes to a department the company does not license: no internal queue. An introduction is drafted on the customer's thread, copying the external contact (or the company's own
 * address); it goes through the ApprovalGate like any email, and the handover is recorded on the job. The pre-checks are the handover's own (sending mailbox, customer email, sanctions,
 * a thread). The status goes to the TMS too, where the company has one and the producing module is on.
 */
export async function handOverOutside(tx: Tx, actor: Actor, jobId: string, i: { to: Department; contacts: string[]; note?: string; startNewThread?: boolean }): Promise<{ handoverId: string; messageId: string; ccAfter: string[] }> {
  const target = DEPARTMENT_MODULE[i.to];
  if (await dbEntitlements(tx).has(target)) throw new WorkflowError('conflict', `${MODULE_LABEL[target]} is part of your plan: hand the job over in MARSA.`);
  const contacts = [...new Set(i.contacts.map((c) => c.trim().toLowerCase()).filter(Boolean))];
  const bad = contacts.find((c) => !EMAIL_RE.test(c));
  if (!contacts.length || bad) throw new WorkflowError('invalid', bad ? `“${bad}” is not an email address.` : 'Name the person or the address that takes it over.');
  const checks = await handoverChecks(tx, actor, jobId, { to: i.to, toUserId: null, ccUserIds: [], keepPrevious: null, startNewThread: i.startNewThread });
  if (checks.problems.length) throw new HandoverBlocked(checks.problems);
  const ccAfter = [...new Set([...checks.cc_after, ...contacts])];
  const j = (await tx.query(`SELECT reference, customer_name, customer_email, current_department FROM job WHERE id = $1`, [jobId])).rows[0];
  const thread = await getThread(tx, jobId);
  const lang: DraftLanguage = await customerLanguage(tx, j);
  const subject = thread?.subject ? `Re: ${thread.subject}` : `[${j.reference}] Your shipment`;
  const msg = composeDraft('handover_intro', lang, outsideIntro({ reference: j.reference, customer: j.customer_name, dept: i.to, contacts, company: await companyName(tx), subject }));
  const mid = (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, language, spec) VALUES (app_current_tenant(), $1, 'handover_intro', $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [jobId, [j.customer_email], ccAfter, msg.subject, msg.body, actor.label, lang, JSON.stringify({ kind: 'handover_outside', to: i.to })])).rows[0].id as string;
  const hid = (await tx.query(
    `INSERT INTO job_handover (tenant_id, job_id, from_department, to_department, handed_by, handed_by_user_id, cc_before, cc_after, status, message_id, outside, outside_contact) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, 'pending_email', $8, true, $9) RETURNING id`,
    [jobId, j.current_department, i.to, actor.label, actor.userId, checks.cc_before, ccAfter, mid, contacts])).rows[0].id as string;
  if (thread?.latest_message_id) await setThreadCc(tx, jobId, ccAfter);
  await addEvent(tx, jobId, { department: j.current_department, kind: 'job.handover_outside', actor: actor.label, summary: `Handed over outside MARSA: ${DEPT_EN[i.to]} is handled by ${contacts.join(', ')}. The introduction is drafted for approval.${i.note?.trim() ? ` Note: ${i.note.trim()}` : ''}`, data: { handover_id: hid, to: i.to, contacts } });
  await audit(tx, { actor: actor.label, action: 'job.handover_outside', entity: 'job', entityId: jobId, data: { handover_id: hid, to_department: i.to, contacts, cc_before: checks.cc_before, cc_after: ccAfter } });
  for (const c of (await tx.query(`SELECT id FROM hub_connection WHERE enabled`)).rows) await queueOutbound(tx, { connectionId: c.id, jobId, group: 'status', payload: { status: `handed_over_${i.to}`, handled_by: contacts.join(', ') }, module: DEPARTMENT_MODULE[j.current_department as Department], actor: actor.label });
  return { handoverId: hid, messageId: mid, ccAfter };
}
