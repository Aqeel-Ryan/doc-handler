import type { Tx } from '@marsa/db';
import { composeFromTemplates } from './email-templates/engine.ts';
import { senderVars } from './email-templates/sender.ts';
import { DEPARTMENT_INFO, functionsOf, visibleDepartments, type Department, type Role } from '@marsa/access';
import { audit } from '@marsa/kernel';
import { alertTask } from './phase8/notices.ts';
import { customerLanguage, type DraftLanguage } from './drafts/language.ts';
import { addEvent, handOff, WorkflowError, type Actor } from './jobs.ts';
import { departmentPeople } from './assignment.ts';
import { companyName } from './sales/sourcing.ts';
import { shipmentBlock } from './sanctions/screen.ts';
import { getThread, setThreadCc } from './thread.ts';

/**
 * Handing a job to the next department with a customer-facing introduction on the SAME email thread, copying the people the person chose.
 *
 *  - `handoverOptions` is what the dialog shows: who can be copied (active people of the next department who may see the job), who is copied now, and what is wrong already.
 *  - `handoverChecks` is the gate: every failure in plain words with how to fix it. Nothing changes until the list is empty (or the person removed the people it names).
 *  - `handOverWithEmail` hands the job over AND drafts the introduction (a reply on the customer's thread, in the customer's language, with the new CC list). The draft goes through
 *    the normal Send route and the ApprovalGate; this file sends nothing. The handover stays "pending email" until that email has really gone.
 *  - `handoverEmailSent` / `handoverEmailFailed` are called by the send route's two outcomes.
 * Internal handover notes are written on the job's history only; they are never put in the email.
 */

export interface HandoverInput { to: Department; toUserId?: string | null; ccUserIds?: string[]; /** Emails of earlier handlers to keep copied; null = all of them. */ keepPrevious?: string[] | null; startNewThread?: boolean; note?: string }
export interface Problem { code: string; userId: string | null; who: string | null; text: string; fix: string }

export class HandoverBlocked extends WorkflowError {
  constructor(readonly problems: Problem[]) { super('conflict', problems[0]?.text ?? 'The handover cannot go ahead yet.'); }
}

const lc = (s: string) => s.trim().toLowerCase();
const uniq = (xs: string[]) => [...new Set(xs.map(lc).filter(Boolean))];

interface PersonInfo { id: string; name: string; email: string | null; status: string; role: Role; department: string | null; functions: unknown; scope: string }
async function person(tx: Tx, id: string): Promise<PersonInfo | null> {
  const r = (await tx.query(
    `SELECT u.id, u.display_name AS name, u.email, u.status, u.role, u.department, u.shipment_scope AS scope, cd.functions
     FROM app_user u LEFT JOIN company_department cd ON cd.id = u.company_department_id WHERE u.id = $1`, [id])).rows[0];
  return r ?? null;
}

/** The state of someone's mailbox: connected and able to reply, expired, or not connected at all. */
async function mailboxState(tx: Tx, userId: string): Promise<'ok' | 'expired' | 'none' | 'send_off' | 'paused'> {
  const rows = (await tx.query(`SELECT status, send_allowed, send_paused FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC`, [userId])).rows;
  if (!rows.length) return 'none';
  const ok = rows.find((m) => m.status === 'connected');
  if (!ok) return 'expired';
  return ok.send_paused ? 'paused' : ok.send_allowed ? 'ok' : 'send_off';
}

/** Why this person cannot be copied (or be handed the job). `named` = the person the job is handed to by name: they must also be able to work it. */
async function personProblems(tx: Tx, userId: string, to: Department, named: boolean): Promise<Problem[]> {
  const p = await person(tx, userId);
  const label = DEPARTMENT_INFO[to].short;
  if (!p || p.status !== 'active') return [{ code: 'deactivated', userId, who: p?.name ?? null, text: `${p?.name ?? 'This person'} is deactivated.`, fix: 'Remove them from the list, or ask an Owner to reactivate their account.' }];
  const out: Problem[] = [];
  if (!p.email) out.push({ code: 'no_email', userId, who: p.name, text: `${p.name} has no email address.`, fix: 'Add an email address to their account, or remove them from the list.' });
  const fns = functionsOf(p.functions as string[] | null, p.department);
  if (!fns.includes(to)) out.push({ code: 'not_in_department', userId, who: p.name, text: `${p.name} is not in ${label}.`, fix: `Choose someone from ${label}, or remove them from the list.` });
  else if (!visibleDepartments({ role: p.role, functions: fns }).includes(to) || (p.scope === 'assigned' && !named)) {
    out.push({ code: 'cannot_see_job', userId, who: p.name, text: `${p.name} cannot see this job.`, fix: 'Ask an Owner to give them access to it, or remove them from the list.' });
  }
  const mb = await mailboxState(tx, userId);
  if (mb === 'none') out.push({ code: 'mailbox_not_connected', userId, who: p.name, text: `${p.name}'s mailbox is not connected.`, fix: `Ask ${p.name} to connect their mailbox in Settings.` });
  else if (mb === 'expired') out.push({ code: 'mailbox_expired', userId, who: p.name, text: `${p.name}'s mailbox sign-in has expired.`, fix: `Ask ${p.name} to connect their mailbox again in Settings.` });
  return out;
}

async function senderProblems(tx: Tx, userId: string): Promise<Problem[]> {
  const mb = await mailboxState(tx, userId);
  if (mb === 'ok') return [];
  const fix = { none: 'Connect your mailbox in Settings.', expired: 'Connect your mailbox again in Settings.', send_off: 'Allow MARSA to send from your mailbox in Settings.', paused: 'Sending is paused for your mailbox: turn it on in Settings.' }[mb];
  const text = { none: 'Your mailbox is not connected, so the introduction cannot be sent.', expired: 'Your mailbox sign-in has expired, so the introduction cannot be sent.', send_off: 'Your mailbox is not allowed to send yet.', paused: 'Sending is paused for your mailbox.' }[mb];
  return [{ code: `sender_${mb}`, userId, who: null, text, fix }];
}

async function jobFacts(tx: Tx, jobId: string) {
  const j = (await tx.query(`SELECT id, reference, customer_name, customer_email, current_department, shipment_id, status, details FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!j) throw new WorkflowError('not_found', 'Not found.');
  return j as { id: string; reference: string; customer_name: string | null; customer_email: string | null; current_department: Department; shipment_id: string | null; status: string; details: Record<string, any> | null };
}

/** Who is copied now (the stored list) and who handed the job over (they stay copied by default: their mailbox holds the conversation). */
async function previous(tx: Tx, jobId: string, actor: Actor, customerEmail: string | null): Promise<Array<{ email: string; name: string | null }>> {
  const thread = await getThread(tx, jobId);
  const mine = actor.userId ? (await person(tx, actor.userId))?.email ?? null : null;
  const emails = uniq([...(thread?.cc_addrs ?? []), ...(mine ? [mine] : [])]).filter((e) => e !== (customerEmail ? lc(customerEmail) : ''));
  const names = (await tx.query(`SELECT lower(email) AS email, display_name FROM app_user WHERE lower(email) = ANY($1)`, [emails])).rows;
  return emails.map((e) => ({ email: e, name: names.find((n) => n.email === e)?.display_name ?? null }));
}

export interface HandoverOptions {
  thread: { exists: boolean; cc: string[] };
  previous: Array<{ email: string; name: string | null }>;
  candidates: Array<{ id: string; name: string; role_label: string; email: string | null; problems: Problem[] }>;
  sender: Problem[];
  customer: { email: string | null; language: DraftLanguage };
}

export async function handoverOptions(tx: Tx, actor: Actor, jobId: string, to: Department): Promise<HandoverOptions> {
  const j = await jobFacts(tx, jobId);
  const thread = await getThread(tx, jobId);
  const people = await departmentPeople(tx, to);
  const candidates = [];
  for (const p of people) {
    const email = (await person(tx, p.id))?.email ?? null;
    candidates.push({ id: p.id, name: p.name, role_label: p.role_label, email, problems: await personProblems(tx, p.id, to, false) });
  }
  return {
    thread: { exists: !!thread?.latest_message_id, cc: thread?.cc_addrs ?? [] }, previous: await previous(tx, jobId, actor, j.customer_email), candidates,
    sender: actor.userId ? await senderProblems(tx, actor.userId) : [], customer: { email: j.customer_email, language: await customerLanguage(tx, j) },
  };
}

export interface HandoverChecks { problems: Problem[]; cc_before: string[]; cc_after: string[] }

export async function handoverChecks(tx: Tx, actor: Actor, jobId: string, i: HandoverInput): Promise<HandoverChecks> {
  const j = await jobFacts(tx, jobId);
  const thread = await getThread(tx, jobId);
  const problems: Problem[] = [];
  const picked = uniq([...(i.toUserId ? [i.toUserId] : []), ...(i.ccUserIds ?? [])].map((x) => x)); // ids are lower-case uuids already
  const emails: string[] = [];
  for (const id of picked) {
    problems.push(...(await personProblems(tx, id, i.to, id === i.toUserId)));
    const e = (await person(tx, id))?.email;
    if (e) emails.push(e);
  }
  if (actor.userId) problems.push(...(await senderProblems(tx, actor.userId)));
  if (!j.customer_email) problems.push({ code: 'no_customer_email', userId: null, who: null, text: 'This job has no customer email address, so the introduction has nowhere to go.', fix: 'Add the customer’s email to the job, then try again.' });
  if (j.shipment_id) {
    const block = await shipmentBlock(tx, j.shipment_id);
    if (block) problems.push({ code: 'sanctions_block', userId: null, who: null, text: block, fix: 'A named person with the right to release it must review the sanctions match first.' });
  }
  if (!thread?.latest_message_id && !i.startNewThread) {
    problems.push({ code: 'no_thread', userId: null, who: null, text: 'There is no email conversation with the customer on this job yet.', fix: 'Choose “Start a new thread” (the introduction becomes the first email), or write to the customer first.' });
  }
  const prev = await previous(tx, jobId, actor, j.customer_email);
  const keep = i.keepPrevious == null ? prev.map((p) => p.email) : uniq(i.keepPrevious).filter((e) => prev.some((p) => p.email === e));
  const cc_after = uniq([...keep, ...emails]).filter((e) => e !== lc(j.customer_email ?? ''));
  return { problems, cc_before: thread?.cc_addrs ?? [], cc_after };
}

const DEPT_AR: Record<Department, string> = { sales: 'المبيعات', documentation: 'المستندات', operations: 'العمليات', customs: 'التخليص الجمركي', transport: 'النقل', accounts: 'الحسابات' };

/** The customer-facing introduction. Short, no internal notes. */
/** The sentence saying who takes over, in one language (a merge field of the handover template as well as the code's own wording). */
export function handoverLine(a: { reference: string; person: string | null; dept: Department }, l: 'en' | 'ar'): string {
  const team = DEPARTMENT_INFO[a.dept].short;
  if (l === 'en') return a.person ? `From now on ${a.person} of our ${team} team will look after your shipment ${a.reference}.` : `From now on our ${team} team will look after your shipment ${a.reference}.`;
  return a.person ? `من الآن سيتولى ${a.person} من فريق ${DEPT_AR[a.dept]} لدينا متابعة شحنتكم ${a.reference}.` : `من الآن سيتولى فريق ${DEPT_AR[a.dept]} لدينا متابعة شحنتكم ${a.reference}.`;
}
export function introMessage(a: { reference: string; customer: string | null; person: string | null; dept: Department; company: string; subject: string }): { en: () => { subject: string; body: string }; ar: () => { subject: string; body: string } } {
  return {
    en: () => ({
      subject: a.subject,
      body: [`Dear ${a.customer ?? 'Sir/Madam'},`, '', handoverLine(a, 'en'),
        'They are copied on this email and will continue the conversation on this thread.', '', 'Best regards,', a.company].join('\n'),
    }),
    ar: () => ({
      subject: a.subject,
      body: [`السيد/السيدة ${a.customer ?? 'الفاضل'}،`, '', handoverLine(a, 'ar'),
        'وهو في نسخة من هذه الرسالة وسيتابع المراسلة في هذا الخيط.', '', 'مع أطيب التحيات،', a.company].join('\n'),
    }),
  };
}

export async function handOverWithEmail(tx: Tx, actor: Actor, jobId: string, i: HandoverInput): Promise<{ handoverId: string; messageId: string; ccAfter: string[]; handedTo: string | null }> {
  const checks = await handoverChecks(tx, actor, jobId, i);
  if (checks.problems.length) throw new HandoverBlocked(checks.problems);
  const j = await jobFacts(tx, jobId);
  const thread = await getThread(tx, jobId);
  const fromDept = j.current_department;
  const res = await handOff(tx, actor, jobId, i.to, i.note, i.toUserId ?? null);
  const lang = await customerLanguage(tx, j);
  const subject = thread?.subject ? `Re: ${thread.subject}` : `[${j.reference}] Your shipment`;
  const sender = await senderVars(tx, actor.userId ?? null);
  const facts = { reference: j.reference, customer: j.customer_name, person: res.handedTo ?? null, dept: i.to, company: await companyName(tx), subject };
  const msg = await composeFromTemplates(tx, {
    kind: 'handover_intro', lang, userId: actor.userId ?? null, threadSubject: thread?.subject ?? null, fallback: introMessage(facts),
    vars: (l) => ({ customer_name: facts.customer ?? (l === 'en' ? 'Sir/Madam' : 'الفاضل'), job_number: facts.reference, company_name: facts.company, handed_to: facts.person, team_name: l === 'en' ? DEPARTMENT_INFO[i.to].short : DEPT_AR[i.to], handover_line: handoverLine(facts, l), ...sender }),
  });
  const mid = (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, language, spec)
     VALUES (app_current_tenant(), $1, 'handover_intro', $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [jobId, [j.customer_email], [...new Set([...checks.cc_after, ...msg.defaultCc])], msg.subject, msg.body, actor.label, lang, JSON.stringify({ kind: 'handover_intro', to: i.to, template: msg.used, ...(msg.empty.length ? { blocked_fields: msg.empty } : {}) })])).rows[0].id as string;
  const hid = (await tx.query(
    `INSERT INTO job_handover (tenant_id, job_id, from_department, to_department, handed_by, handed_by_user_id, to_user_id, cc_before, cc_after, status, message_id)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, 'pending_email', $9) RETURNING id`,
    [jobId, fromDept, i.to, actor.label, actor.userId, i.toUserId ?? null, checks.cc_before, checks.cc_after, mid])).rows[0].id as string;
  if (thread?.latest_message_id) await setThreadCc(tx, jobId, checks.cc_after);
  await addEvent(tx, jobId, { department: i.to, kind: 'job.handover_email_drafted', actor: actor.label, summary: 'The introduction to the customer is drafted. It goes out when it is approved and sent.', data: { handover_id: hid } });
  await audit(tx, { actor: actor.label, action: 'job.handover_email_drafted', entity: 'job', entityId: jobId, data: { handover_id: hid, to_department: i.to, to_user: i.toUserId ?? null, cc_before: checks.cc_before, cc_after: checks.cc_after } });
  return { handoverId: hid, messageId: mid, ccAfter: checks.cc_after, handedTo: res.handedTo ?? null };
}

const REASON: Record<string, string> = {
  'reconnect needed': 'the mailbox sign-in has expired',
  'send failed': 'the mail provider did not accept the message',
  'not approved': 'the send was not approved (for example a sanctions block)',
};

async function handoverOf(tx: Tx, messageId: string) {
  return (await tx.query(`SELECT h.*, j.reference FROM job_handover h JOIN job j ON j.id = h.job_id WHERE h.message_id = $1`, [messageId])).rows[0] as
    { id: string; job_id: string; handed_by: string; handed_by_user_id: string | null; to_department: Department; cc_before: string[]; cc_after: string[]; reference: string } | undefined;
}

/** The introduction went out: the handover is complete, and the stored CC list is the one that was sent. */
export async function handoverEmailSent(tx: Tx, actor: Actor, messageId: string, cc: string[]): Promise<void> {
  const h = await handoverOf(tx, messageId);
  if (!h) return;
  await tx.query(`UPDATE job_handover SET status = 'complete', error = NULL, cc_after = $2, updated_at = now() WHERE id = $1`, [h.id, cc]);
  await setThreadCc(tx, h.job_id, cc);
  await tx.query(`UPDATE user_task SET status = 'done', done_at = now() WHERE link = $1 AND status = 'open' AND title LIKE 'Handover email failed%'`, [`/jobs/${h.job_id}`]);
  await addEvent(tx, h.job_id, { department: h.to_department, kind: 'job.handover_email_sent', actor: actor.label, summary: 'The introduction was sent to the customer on the same thread.', data: { handover_id: h.id } });
  await audit(tx, { actor: actor.label, action: 'job.handover_email_sent', entity: 'job', entityId: h.job_id, data: { handover_id: h.id, cc_before: h.cc_before, cc_after: cc, result: 'sent' } });
}

/** The introduction did not go (send error, bounce, expired sign-in, not approved): say so, make a task for whoever handed over, and keep Retry open. */
export async function handoverEmailFailed(tx: Tx, actor: Actor, messageId: string, why: string): Promise<void> {
  const h = await handoverOf(tx, messageId);
  if (!h) return;
  const reason = REASON[why] ?? why;
  await tx.query(`UPDATE job_handover SET status = 'email_failed', error = $2, updated_at = now() WHERE id = $1`, [h.id, reason]);
  const title = `Handover email failed on ${h.reference}: ${reason}`;
  if (h.handed_by_user_id) {
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
      [h.handed_by_user_id, title.slice(0, 300), 'The job was handed over, but the introduction to the customer was not sent. Open the job and press Retry.', `/jobs/${h.job_id}`, actor.label]);
    await alertTask(tx, h.handed_by_user_id, title, `/jobs/${h.job_id}`);
  }
  await addEvent(tx, h.job_id, { department: h.to_department, kind: 'job.handover_email_failed', actor: actor.label, summary: `Handover email failed: ${reason}.`, data: { handover_id: h.id } });
  await audit(tx, { actor: actor.label, action: 'job.handover_email_failed', entity: 'job', entityId: h.job_id, data: { handover_id: h.id, cc_before: h.cc_before, cc_after: h.cc_after, result: 'failed', reason } });
}

export interface HandoverState { id: string; status: 'pending_email' | 'complete' | 'email_failed' | 'no_email'; error: string | null; message_id: string | null; to_department: Department; cc_after: string[]; created_at: string }

/** The latest handover of a job, for the job page ("Handover email failed", pending, complete). */
export async function latestHandover(tx: Tx, jobId: string): Promise<HandoverState | null> {
  const r = (await tx.query(`SELECT id, status, error, message_id, to_department, cc_after, created_at FROM job_handover WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1`, [jobId])).rows[0];
  return r ? { ...r, created_at: new Date(r.created_at).toISOString() } : null;
}

/** Retry: look again at what stopped it (the sending mailbox), and give back the message to send. */
export async function retryHandover(tx: Tx, actor: Actor, handoverId: string): Promise<{ messageId: string; contentHash: string; problems: Problem[] }> {
  const h = (await tx.query(`SELECT id, job_id, status, message_id FROM job_handover WHERE id = $1`, [handoverId])).rows[0];
  if (!h || !h.message_id) throw new WorkflowError('not_found', 'Not found.');
  if (h.status === 'complete') throw new WorkflowError('conflict', 'The introduction was already sent.');
  const problems = actor.userId ? await senderProblems(tx, actor.userId) : [];
  const m = (await tx.query(`SELECT to_addrs, cc_addrs, subject, body FROM job_message WHERE id = $1`, [h.message_id])).rows[0];
  const { jobMessageHash } = await import('./sales/send-state.ts');
  await audit(tx, { actor: actor.label, action: 'job.handover_email_retry', entity: 'job', entityId: h.job_id, data: { handover_id: h.id, blocked_by: problems.map((p) => p.code) } });
  return { messageId: h.message_id, contentHash: jobMessageHash(m), problems };
}
