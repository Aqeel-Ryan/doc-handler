import { visibleDepartments } from '@marsa/access';
import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import type { MalwareScanner, ObjectStore } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { recordPartnerReply } from './sourcing.ts';
import { companyName } from './sourcing.ts';
import { stripQuoted, type QuoteUnit } from './quotes.ts';

/**
 * The partners' answers to our rate requests, kept where Sales can read them. Each reply shows what was extracted (or that nothing could be),
 * the partner's own words, and three things a person can do: enter the price by hand when none was read, answer the partner from the job
 * (a draft, sent by a person) when more conversation is needed before there is a quote, and use the quote in the comparison.
 */
const BODY_CAP = 20_000;

export interface PartnerReplyRow {
  id: string; partner_id: string; partner_name: string; purpose: 'freight' | 'haulage'; from_addr: string | null; subject: string | null; received_at: string | null;
  body: string; truncated: boolean; attachments: string[]; files: Array<{ id: string; filename: string; size_bytes: number }>; outcome: 'quote' | 'declined' | 'unread'; entered_by: string | null; message_id: string | null;
  quote: null | { id: string; currency: string; unit_amount: number; unit: string; total_amount: number; transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null; confidence: string; status: string };
  followups: Array<{ id: string; status: string; subject: string; created_at: string }>;
}

export async function recordIncomingPartnerReply(tx: Tx, job: JobRow, r: {
  partnerId: string; messageId: string; purpose: 'freight' | 'haulage'; mailHash: string; from: string | null; subject: string; receivedAt: Date | null; body: string; attachments: string[];
  outcome: 'quote' | 'declined' | 'unread';
}): Promise<string | null> {
  const text = stripQuoted(r.body);
  const quote = r.outcome === 'quote' ? (await tx.query(`SELECT id FROM partner_quote WHERE job_id = $1 AND partner_id = $2 AND source_mail_hash = $3`, [job.id, r.partnerId, r.mailHash])).rows[0] : null;
  const ins = await tx.query(
    `INSERT INTO partner_reply (tenant_id, job_id, partner_id, message_id, purpose, mail_hash, from_addr, subject, received_at, body, attachments, outcome, quote_id, truncated)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT DO NOTHING RETURNING id`,
    [job.id, r.partnerId, r.messageId, r.purpose, r.mailHash, r.from, (r.subject ?? '').slice(0, 300), r.receivedAt, text.slice(0, BODY_CAP), r.attachments.slice(0, 20), r.outcome, quote?.id ?? null, text.length > BODY_CAP]);
  return (ins.rows[0]?.id as string | undefined) ?? null;
}

// ── the files a partner attaches (their rate sheet) ──

export interface AttachmentSink { store: Pick<ObjectStore, 'put'>; scanner: MalwareScanner }
export const ATTACHMENT_LIMITS = { files: 10, bytes: 20 * 1024 * 1024 } as const;
const KEPT_TYPES = /\.(pdf|png|jpe?g|tiff?|xlsx?|docx?|csv)$/i;
const NOT_A_DOCUMENT = /^(image\d*|logo|signature|outlook-|~wrd)/i;

/** The object key of a kept attachment: under this company and this reply only, so it is never shared and goes when the company's records go. */
export const attachmentKey = (tenantId: string, replyId: string, id: string) => `partner-replies/${tenantId}/${replyId}/${id}`;

/**
 * Keeps the ORIGINAL files of a partner's reply (not just the price read from them), after a malware scan. Signature images and logos are not
 * documents; a file that is too big, of another type, or that fails the scan is refused and named, never stored.
 */
export async function storeReplyAttachments(tx: Tx, sink: AttachmentSink, job: JobRow, replyId: string, files: Array<{ filename: string; mimeType: string; bytes: Uint8Array }>): Promise<{ stored: number; refused: Array<{ filename: string; why: string }> }> {
  const tenantId = (await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t as string;
  const refused: Array<{ filename: string; why: string }> = [];
  let stored = 0;
  for (const f of files.filter((x) => !NOT_A_DOCUMENT.test(x.filename))) {
    const name = f.filename.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 300) || 'attachment';
    if (!KEPT_TYPES.test(name)) { refused.push({ filename: name, why: 'not a document type we keep' }); continue; }
    if (stored >= ATTACHMENT_LIMITS.files) { refused.push({ filename: name, why: `more than ${ATTACHMENT_LIMITS.files} files` }); continue; }
    if (f.bytes.byteLength > ATTACHMENT_LIMITS.bytes) { refused.push({ filename: name, why: 'larger than 20 MB' }); continue; }
    const scan = await sink.scanner.scan(f.bytes);
    if (!scan.clean) { refused.push({ filename: name, why: 'failed the malware scan' }); continue; }
    const id = (await tx.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    const key = attachmentKey(tenantId, replyId, id);
    await sink.store.put(key, f.bytes, f.mimeType || 'application/octet-stream');
    await tx.query(
      `INSERT INTO partner_reply_attachment (id, tenant_id, reply_id, job_id, filename, mime_type, size_bytes, sha256, object_key, scan) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, replyId, job.id, name, f.mimeType || 'application/octet-stream', f.bytes.byteLength, createHash('sha256').update(f.bytes).digest('hex'), key, scan.result]);
    stored++;
  }
  return { stored, refused };
}

/** One kept attachment, for download: only for people who can see the job's Sales side (the same rule as the reply it came with). */
export async function replyAttachment(tx: Tx, actor: Actor, jobId: string, replyId: string, attachmentId: string): Promise<{ filename: string; mime_type: string; object_key: string }> {
  if (!visibleDepartments({ role: actor.role, functions: actor.functions }).includes('sales')) throw new WorkflowError('not_found', 'Not found.');
  const a = (await tx.query(`SELECT filename, mime_type, object_key FROM partner_reply_attachment WHERE id = $1 AND reply_id = $2 AND job_id = $3`, [attachmentId, replyId, jobId])).rows[0];
  if (!a) throw new WorkflowError('not_found', 'Not found.');
  return a;
}

/** The partner replies on a job, newest first, with the quote read from each and the follow-ups we have drafted or sent. */
export async function receivedReplies(tx: Tx, actor: Actor, jobId: string): Promise<PartnerReplyRow[]> {
  const found = (await tx.query(`SELECT current_department FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!found || !visibleDepartments({ role: actor.role, functions: actor.functions }).includes('sales')) throw new WorkflowError('not_found', 'Not found.');
  const rows = (await tx.query(
    `SELECT r.id, r.partner_id, p.name AS partner_name, r.purpose, r.from_addr, r.subject, r.received_at, r.body, r.truncated, r.attachments, r.outcome, r.entered_by, r.message_id,
            q.id AS q_id, q.currency, q.unit_amount, q.unit, q.total_amount, q.transit_days, to_char(q.etd, 'YYYY-MM-DD') AS etd, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.carrier, q.notes, q.confidence, q.status AS q_status
     FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id LEFT JOIN partner_quote q ON q.id = r.quote_id
     WHERE r.job_id = $1 AND r.purpose = 'freight' ORDER BY r.received_at DESC NULLS LAST, r.created_at DESC`, [jobId])).rows;
  const fu = (await tx.query(`SELECT id, partner_id, status, subject, created_at FROM job_message WHERE job_id = $1 AND kind = 'quote_followup' AND status <> 'cancelled' ORDER BY created_at`, [jobId])).rows;
  const files = (await tx.query(`SELECT id, reply_id, filename, size_bytes FROM partner_reply_attachment WHERE job_id = $1 ORDER BY created_at, filename`, [jobId])).rows;
  return rows.map((r) => ({
    files: files.filter((f) => f.reply_id === r.id).map((f) => ({ id: f.id, filename: f.filename, size_bytes: Number(f.size_bytes) })),
    id: r.id, partner_id: r.partner_id, partner_name: r.partner_name, purpose: r.purpose, from_addr: r.from_addr, subject: r.subject, received_at: r.received_at, body: r.body, truncated: r.truncated, attachments: r.attachments, outcome: r.outcome, entered_by: r.entered_by, message_id: r.message_id,
    quote: r.q_id ? { id: r.q_id, currency: r.currency.trim(), unit_amount: Number(r.unit_amount), unit: r.unit, total_amount: Number(r.total_amount), transit_days: r.transit_days, etd: r.etd, valid_until: r.valid_until, carrier: r.carrier, notes: r.notes, confidence: r.confidence, status: r.q_status } : null,
    followups: fu.filter((f) => f.partner_id === r.partner_id).map((f) => ({ id: f.id, status: f.status, subject: f.subject, created_at: f.created_at })),
  }));
}

export interface HandQuote { currency: string; unit_amount: number; unit: QuoteUnit; transit_days?: number | null; etd?: string | null; valid_until?: string | null; carrier?: string | null; notes?: string | null }

/** A person reads the partner's email and enters the price: it becomes the partner's quote, marked as entered by hand (certain: a person read it). */
export async function enterQuoteByHand(tx: Tx, actor: Actor, jobId: string, replyId: string, q: HandQuote): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not with Sales.');
  const r = (await tx.query(`SELECT r.*, p.name AS partner_name FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id WHERE r.id = $1 AND r.job_id = $2 FOR UPDATE OF r`, [replyId, jobId])).rows[0];
  if (!r || r.purpose !== 'freight') throw new WorkflowError('not_found', 'Not found.');
  if (r.outcome === 'quote') throw new WorkflowError('conflict', 'A quote has already been read from this reply.');
  if (!/^[A-Za-z]{3}$/.test(q.currency) || !(q.unit_amount > 0)) throw new WorkflowError('invalid', 'Enter the currency (such as USD) and the price.');
  await recordPartnerReply(tx, job, { id: r.message_id, partner_id: r.partner_id, partner_name: r.partner_name }, {
    kind: 'quote', currency: q.currency.toUpperCase(), unit_amount: q.unit_amount, unit: q.unit, transit_days: q.transit_days ?? null, etd: q.etd ?? null, valid_until: q.valid_until ?? null,
    carrier: q.carrier ?? null, notes: [q.notes, `Entered by hand by ${actor.label}.`].filter(Boolean).join(' ').slice(0, 500), confidence: 'certain', read_by: actor.label,
  }, r.mail_hash);
  const quote = (await tx.query(`SELECT id FROM partner_quote WHERE job_id = $1 AND partner_id = $2 AND source_mail_hash = $3`, [jobId, r.partner_id, r.mail_hash])).rows[0];
  await tx.query(`UPDATE partner_reply SET outcome = 'quote', quote_id = $2, entered_by = $3 WHERE id = $1`, [replyId, quote?.id ?? null, actor.label]);
}

/** Answers a partner from the job: a draft in the same place as every other message (edit, then a person sends it). Their answer comes back and is read like the first reply. */
export async function draftFollowup(tx: Tx, actor: Actor, jobId: string, replyId: string, text?: string): Promise<{ messageId: string }> {
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not with Sales.');
  const r = (await tx.query(`SELECT r.*, p.name AS partner_name, p.emails FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id WHERE r.id = $1 AND r.job_id = $2`, [replyId, jobId])).rows[0];
  if (!r || r.purpose !== 'freight') throw new WorkflowError('not_found', 'Not found.');
  const open = (await tx.query(`SELECT id FROM job_message WHERE job_id = $1 AND partner_id = $2 AND kind = 'quote_followup' AND status = 'draft' LIMIT 1`, [jobId, r.partner_id])).rows[0];
  if (open) return { messageId: open.id };
  const company = await companyName(tx);
  const subject = /\[?JOB-/i.test(r.subject ?? '') ? (/^\s*re:/i.test(r.subject) ? r.subject : `Re: ${r.subject}`) : `Re: [${job.reference}] ${r.subject ?? 'Rate request'}`;
  const body = `Dear ${r.partner_name} team,\n\n${(text ?? '').trim() || 'Thank you for your reply on ' + job.reference + '. '}\n\nBest regards,\n${company}`;
  const to = r.from_addr ? [r.from_addr] : r.emails;
  const ins = await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'quote_followup', $2, $3, $4, $5, $6) RETURNING id`, [jobId, r.partner_id, to, subject, body, actor.label]);
  await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.followup_drafted', actor: actor.label, summary: `A reply to ${r.partner_name} is drafted. Write what you need to ask, review it and send it.` });
  return { messageId: ins.rows[0].id as string };
}
