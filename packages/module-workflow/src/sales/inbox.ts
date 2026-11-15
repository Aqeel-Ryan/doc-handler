import { createHash } from 'node:crypto';
import { withTenant, type Db } from '@marsa/db';
import { addEvent, createJob, jobRow, WorkflowError, type JobRow } from '../jobs.ts';
import { closeHaulage, TRANSPORT_AUTOMATION } from '../transport.ts';
import { acceptCustomerQuote, readReply, rejectCustomerQuote, type Reply } from './customer.ts';
import { readEnquiry } from './enquiry.ts';
import { loadPortIndex, type JsonReader, type MailText } from './ports.ts';
import { readQuote } from './quotes.ts';
import { AUTOMATION, closeSourcing, recordPartnerReply, startSourcing } from './sourcing.ts';

/**
 * What to do with a mail that has just arrived in a connected mailbox, for the Sales flow:
 *   - a reply to a rate request we sent       -> read the price (or refusal) and record it;
 *   - a reply to a quotation we sent          -> accepted / declined / question;
 *   - a reply to a booking confirmation       -> noted on the job;
 *   - a fresh mail asking for a quote         -> a new job, with the rate requests drafted.
 * Mail bodies are read in memory; only what was understood (prices, dates, route) is stored, never the text.
 * Nothing here sends: it only writes drafts and timeline entries. Safe to run twice on the same mail.
 */

export type InboundOutcome =
  | { kind: 'ignored' }
  | { kind: 'enquiry'; jobId: string; reference: string; drafted: number; note: string | null }
  | { kind: 'partner_reply'; jobId: string; result: 'quote' | 'declined' | 'unreadable'; compared: boolean }
  | { kind: 'customer_reply'; jobId: string; reply: Reply | null }
  | { kind: 'booking_reply'; jobId: string };

export interface InboundContext {
  reader: JsonReader | null;
  now: Date;
  /** The address of the mailbox that received it, and the person it belongs to. */
  mailbox: { address: string; userId: string };
}

/** Same as @marsa/mail hashMessageId (a test pins them together). */
export const hashId = (id: string) => createHash('sha256').update(id.trim().toLowerCase()).digest('hex');
const mailKey = (m: MailText) => m.messageId ?? `<no-id:${m.from ?? ''}:${m.date?.toISOString() ?? ''}:${m.subject}>`;
/** A stable uuid for a mail, used as the job's source so one mail can only ever make one job. */
export const mailUuid = (m: MailText) => { const h = hashId(mailKey(m)); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };

const REF = /\bJOB-\d{4}-\d{4,}\b/i;

export async function handleInboundMail(db: Db, tenantId: string, mail: MailText, ctx: InboundContext): Promise<InboundOutcome> {
  const from = mail.from?.toLowerCase() ?? null;
  if (!from || from === ctx.mailbox.address.toLowerCase()) return { kind: 'ignored' };
  return withTenant(db, tenantId, async (tx) => {
    const chain = [...mail.inReplyTo, ...mail.references].map(hashId);
    const mailHash = hashId(mailKey(mail));

    // 1. Is it the answer to something we sent? By the reply chain first, then by the job reference and who sent it.
    let msg = chain.length ? (await tx.query(
      `SELECT m.id, m.job_id, m.kind, m.partner_id, p.name AS partner_name FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id
       WHERE m.rfc_message_id_hash = ANY($1) AND m.status = 'sent' ORDER BY m.sent_at DESC LIMIT 1`, [chain])).rows[0] : undefined;
    if (!msg) {
      const ref = REF.exec(mail.subject)?.[0]?.toUpperCase();
      if (ref) {
        msg = (await tx.query(
          `SELECT m.id, m.job_id, m.kind, m.partner_id, p.name AS partner_name FROM job_message m JOIN job j ON j.id = m.job_id LEFT JOIN freight_partner p ON p.id = m.partner_id
           WHERE j.reference = $1 AND m.status = 'sent' AND (
             (m.kind IN ('customer_quote', 'document_request', 'arrival_notice', 'delivery_request', 'invoice', 'payment_reminder') AND lower(j.customer_email) = $2) OR (m.kind IN ('rfq', 'booking_confirmation', 'truck_request', 'truck_booking') AND $2 = ANY (p.emails)))
           ORDER BY m.sent_at DESC LIMIT 1`, [ref, from])).rows[0];
      }
    }
    if (msg) return handleReply(tx, msg, mail, mailHash, ctx);
    if (REF.test(mail.subject) || chain.length) return { kind: 'ignored' }; // part of some other conversation: not a new enquiry

    // 2. A fresh enquiry? Only from outsiders, only into a mailbox that belongs to Sales (or an Owner / Manager).
    const owner = (await tx.query(`SELECT u.role, u.department, d.functions FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.id = $1 AND u.status = 'active'`, [ctx.mailbox.userId])).rows[0];
    if (!owner || !((owner.functions ?? [owner.department]).includes('sales') || ['owner', 'manager'].includes(owner.role))) return { kind: 'ignored' };
    const insider = (await tx.query(
      `SELECT 1 FROM app_user WHERE email = $1 UNION SELECT 1 FROM freight_partner WHERE $1 = ANY (emails) LIMIT 1`, [from])).rows[0];
    if (insider) return { kind: 'ignored' };
    const tenantCountry = ((await tx.query(`SELECT country FROM tenant LIMIT 1`)).rows[0]?.country ?? 'QA').trim() as string;
    const enquiry = await readEnquiry(mail, { reader: ctx.reader, ports: await loadPortIndex(tx), tenantCountry, today: ctx.now });
    if (!enquiry) return { kind: 'ignored' };
    const { confidence, read_by, ...fields } = enquiry;
    let job: JobRow;
    try {
      job = await createJob(tx, AUTOMATION, { ...fields, details: { from, subject: mail.subject.slice(0, 200), read_by, confidence } }, { source: 'email', sourceMailId: mailUuid(mail), now: ctx.now });
    } catch (e) {
      if (e instanceof WorkflowError && e.code === 'conflict') return { kind: 'ignored' }; // this mail already made its job
      throw e;
    }
    // Ask the partners straight away when the route is clear. Otherwise leave it with a person, saying what is missing.
    try {
      const s = await startSourcing(tx, AUTOMATION, job.id, ctx.now);
      return { kind: 'enquiry', jobId: job.id, reference: job.reference, drafted: s.drafted, note: s.noPartners ? 'no partner on this route' : null };
    } catch (e) {
      if (!(e instanceof WorkflowError)) throw e;
      await addEvent(tx, job.id, { department: 'sales', kind: 'sourcing.needs_details', actor: AUTOMATION.label, summary: `Check the details: ${e.message}` });
      return { kind: 'enquiry', jobId: job.id, reference: job.reference, drafted: 0, note: e.message };
    }
  });
}

type Tx = Parameters<Parameters<typeof withTenant>[2]>[0];

async function handleReply(
  tx: Tx, msg: { id: string; job_id: string; kind: string; partner_id: string | null; partner_name: string | null }, mail: MailText, mailHash: string, ctx: InboundContext,
): Promise<InboundOutcome> {
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [msg.job_id])).rows[0] as JobRow | undefined;
  if (!found) return { kind: 'ignored' };
  const job = jobRow(found);
  if ((msg.kind === 'rfq' || msg.kind === 'truck_request') && msg.partner_id) {
    const haulage = msg.kind === 'truck_request';
    const dept = haulage ? 'transport' : 'sales';
    // A partner often sends the rate as a sheet: read the attachment too, for the container type we asked about.
    const attachments = await mail.attachmentsText?.().catch(() => '') ?? '';
    const read = await readQuote({ subject: mail.subject, body: mail.body, attachments }, { reader: ctx.reader, today: ctx.now, hint: { container_type: haulage ? null : job.container_type, mode: haulage ? null : job.mode } });
    if (!read) {
      await addEvent(tx, job.id, { department: dept, kind: 'sourcing.reply_unread', actor: AUTOMATION.label, summary: `${msg.partner_name} replied, but no price could be read from it. Please look at their email.` });
      await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
      return { kind: 'partner_reply', jobId: job.id, result: 'unreadable', compared: false };
    }
    const { allAnswered } = await recordPartnerReply(tx, job, { id: msg.id, partner_id: msg.partner_id, partner_name: msg.partner_name ?? 'A partner' }, read, mailHash, ctx.now, { purpose: haulage ? 'haulage' : 'freight' });
    let compared = false;
    if (!haulage && allAnswered && job.current_department === 'sales' && job.stage === 'sourcing') { await closeSourcing(tx, AUTOMATION, job.id, 'all_answered', ctx.now); compared = true; }
    if (haulage && allAnswered && job.current_department === 'transport') { await closeHaulage(tx, TRANSPORT_AUTOMATION, job.id, 'all_answered', ctx.now).catch((e) => { if (!(e instanceof WorkflowError)) throw e; }); compared = true; }
    return { kind: 'partner_reply', jobId: job.id, result: read.kind === 'quote' ? 'quote' : 'declined', compared };
  }
  if (msg.kind === 'customer_quote') {
    const reply = await readReply(mail, ctx.reader);
    await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
    if (reply === 'accepted' && job.current_department === 'sales' && job.status === 'open') await acceptCustomerQuote(tx, AUTOMATION, job.id, 'email');
    else if (reply === 'declined' && job.current_department === 'sales') await rejectCustomerQuote(tx, AUTOMATION, job.id);
    else await addEvent(tx, job.id, { department: 'sales', kind: 'quote.reply', actor: AUTOMATION.label, summary: reply === 'question' ? 'The customer replied with a question or asked for a better price. Please read their email.' : 'The customer replied. Please read their email.' });
    return { kind: 'customer_reply', jobId: job.id, reply };
  }
  await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
  if (msg.kind === 'delivery_request' || msg.kind === 'truck_booking') {
    await addEvent(tx, job.id, { department: 'transport', kind: `${msg.kind}.reply`, actor: AUTOMATION.label, summary: msg.kind === 'delivery_request' ? 'The customer replied to the request for delivery details. Enter them on the job and the hauliers are asked for prices.' : `${msg.partner_name ?? 'The haulier'} replied to the truck booking. Please read their email.` });
    return { kind: 'booking_reply', jobId: job.id };
  }
  if (msg.kind === 'invoice' || msg.kind === 'payment_reminder') {
    await addEvent(tx, job.id, { department: 'accounts', kind: `${msg.kind}.reply`, actor: AUTOMATION.label, summary: 'The customer replied to the invoice. Please read their email.' });
    return { kind: 'booking_reply', jobId: job.id };
  }
  if (msg.kind === 'document_request' || msg.kind === 'arrival_notice') {
    // The reply's attachments are filed on the shipment by the ordinary mail path (the job reference is the shipment reference).
    await addEvent(tx, job.id, { department: msg.kind === 'document_request' ? 'documentation' : 'operations', kind: `${msg.kind}.reply`, actor: AUTOMATION.label, summary: msg.kind === 'document_request' ? 'The customer replied to the request for documents. Anything attached is filed on the shipment and read.' : 'The customer replied to the arrival notice. Please read their email.' });
    return { kind: 'booking_reply', jobId: job.id };
  }
  await addEvent(tx, job.id, { department: 'sales', kind: 'booking.reply', actor: AUTOMATION.label, summary: `${msg.partner_name ?? 'The partner'} replied to the booking confirmation. Please read their email.` });
  return { kind: 'booking_reply', jobId: job.id };
}

/**
 * The worker's timer: for one company, compare every job whose wait for quotes is over. Returns the references compared.
 */
export async function compareDueJobs(db: Db, tenantId: string, now = new Date()): Promise<string[]> {
  const ids = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT id FROM job WHERE status = 'open' AND current_department = 'sales' AND stage = 'sourcing' AND rfq_deadline IS NOT NULL AND rfq_deadline <= $1`, [now])).rows.map((r) => r.id as string));
  const done: string[] = [];
  for (const id of ids) {
    await withTenant(db, tenantId, async (tx) => {
      const r = await closeSourcing(tx, AUTOMATION, id, 'deadline', now).catch((e) => { if (e instanceof WorkflowError) return null; throw e; });
      if (r) done.push(id);
    });
  }
  return done;
}
