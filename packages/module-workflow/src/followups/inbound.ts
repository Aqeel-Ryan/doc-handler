import { withTenant, type Db } from '@marsa/db';
import { addEvent } from '../jobs.ts';
import type { MailText } from '../sales/ports.ts';
import { recordThreadMessage } from '../thread.ts';
import { calendarFor, jobFacts } from './checklist.ts';
import { applyDocReply, FOLLOWUP_AUTOMATION, onStaffMailSeen, waitingOn } from './engine.ts';
import { classifyDocReply, type DocReply } from './reply.ts';

/**
 * Mail that belongs to a job's customer thread (it answers, or is answered by, a message in the thread's chain): a customer's reply is read for what it says about the documents we are
 * waiting for, and a person's own email on the thread counts as a reminder. Rules decide first; `label` (a model, usage-logged by its provider) is asked only when they cannot.
 * Reads and records only: nothing here sends.
 */
export type DocReplyLabeler = (mail: { subject: string; body: string }, now: Date, tz: string) => Promise<DocReply>;
const strip = (id: string) => id.trim().replace(/^<|>$/g, '');

export async function followupsFromMail(db: Db, tenantId: string, mail: MailText, ctx: { now: Date; mailbox: { address: string }; label?: DocReplyLabeler | null }): Promise<string[]> {
  const chain = [...mail.inReplyTo, ...mail.references].map(strip).filter(Boolean);
  if (!chain.length || !mail.from) return [];
  const from = mail.from.toLowerCase();
  const found = await withTenant(db, tenantId, async (tx) => {
    const t = (await tx.query(
      `SELECT t.job_id FROM job_thread t JOIN job j ON j.id = t.job_id WHERE j.status = 'open' AND EXISTS (SELECT 1 FROM unnest(t.refs) r WHERE trim(both '<>' from r) = ANY($1)) ORDER BY t.updated_at DESC LIMIT 1`, [chain])).rows[0];
    if (!t) return null;
    const own = mail.messageId ? (await tx.query(`SELECT 1 FROM job_message WHERE rfc_message_id = $1 OR rfc_message_id = $2`, [mail.messageId, `<${strip(mail.messageId)}>`])).rows[0] : null;
    if (own) return null; // a copy of what MARSA itself sent
    if (mail.messageId && (await tx.query(`SELECT 1 FROM job_event WHERE job_id = $1 AND kind = 'followup.mail_seen' AND data->>'message_id' = $2`, [t.job_id, mail.messageId])).rows[0]) return null;
    const staff = from === ctx.mailbox.address.toLowerCase() || !!(await tx.query(`SELECT 1 FROM app_user WHERE lower(email) = $1 AND status = 'active'`, [from])).rows[0];
    const j = await jobFacts(tx, t.job_id);
    return { jobId: t.job_id as string, staff, tz: (await calendarFor(tx, j)).timezone, waiting: await waitingOn(tx, t.job_id) };
  });
  if (!found) return [];
  const at = ctx.now;
  if (found.staff) {
    return withTenant(db, tenantId, async (tx) => {
      await addEvent(tx, found.jobId, { department: null, kind: 'followup.mail_seen', actor: FOLLOWUP_AUTOMATION.label, summary: 'A mail from our side was seen on the customer thread.', data: { message_id: mail.messageId } });
      await recordThreadMessage(tx, found.jobId, { rfcId: mail.messageId, subject: mail.subject, from, to: mail.to, cc: [], holder: null });
      return (await onStaffMailSeen(tx, found.jobId, at)) ? ['manual reminder seen'] : [];
    });
  }
  if (!found.waiting) return [];
  const cal = await withTenant(db, tenantId, async (tx) => calendarFor(tx, await jobFacts(tx, found.jobId)));
  const body = mail.body ?? '';
  let reply = classifyDocReply({ subject: mail.subject, body }, at, cal);
  if (!reply && ctx.label) reply = await ctx.label({ subject: mail.subject, body }, at, found.tz).catch(() => null);
  return withTenant(db, tenantId, async (tx) => {
    await addEvent(tx, found.jobId, { department: null, kind: 'followup.mail_seen', actor: FOLLOWUP_AUTOMATION.label, summary: 'A reply on the customer thread was read.', data: { message_id: mail.messageId, read_as: reply?.kind ?? null } });
    await recordThreadMessage(tx, found.jobId, { rfcId: mail.messageId, subject: mail.subject, from, to: mail.to, cc: mail.cc ?? [], holder: null });
    return reply ? applyDocReply(tx, found.jobId, reply, at) : [];
  });
}
