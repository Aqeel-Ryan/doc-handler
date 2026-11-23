import { visibleDepartments } from '@marsa/access';
import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import type { MalwareScanner, ObjectStore } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { closeIfAllAnswered, recordPartnerReply } from './sourcing.ts';
import { companyName } from './sourcing.ts';
import { heuristicQuote, stripQuoted, totalFor, type QuoteOption, type QuoteUnit } from './quotes.ts';
import type { MailText } from './ports.ts';
import { priceCharges, type QuoteCharge } from './quote-charges.ts';

/**
 * The partners' answers to our rate requests, kept where Sales can read them. Each reply shows what was extracted (or that nothing could be),
 * the partner's own words, and three things a person can do: enter the price by hand when none was read, answer the partner from the job
 * (a draft, sent by a person) when more conversation is needed before there is a quote, and use the quote in the comparison.
 */
const BODY_CAP = 20_000;
type Purpose = 'freight' | 'haulage';
/** Freight replies belong to Sales, haulage replies to Transport: the department that asked is the one that sees and works them. */
const deptOf = (p: Purpose) => (p === 'haulage' ? 'transport' : 'sales') as 'transport' | 'sales';
const sees = (actor: Actor, p: Purpose) => visibleDepartments({ role: actor.role, functions: actor.functions }).includes(deptOf(p));

export interface PartnerReplyRow {
  id: string; partner_id: string; partner_name: string; purpose: 'freight' | 'haulage'; from_addr: string | null; subject: string | null; received_at: string | null;
  body: string; truncated: boolean; attachments: string[]; files: Array<{ id: string; filename: string; size_bytes: number }>; outcome: 'quote' | 'declined' | 'unread' | 'options'; options: QuoteOption[]; entered_by: string | null; message_id: string | null;
  quote: null | { id: string; currency: string; unit_amount: number; unit: string; unit_said: string | null; total_amount: number; transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null; confidence: string; status: string; charges: QuoteCharge[]; warnings: string[]; charge_notes: string[] };
  followups: Array<{ id: string; status: string; subject: string; created_at: string }>;
}

export async function recordIncomingPartnerReply(tx: Tx, job: JobRow, r: {
  partnerId: string; messageId: string; purpose: 'freight' | 'haulage'; mailHash: string; from: string | null; subject: string; receivedAt: Date | null; body: string; attachments: string[];
  outcome: 'quote' | 'declined' | 'unread' | 'options'; options?: unknown[];
}): Promise<string | null> {
  const text = stripQuoted(r.body);
  const quote = r.outcome === 'quote' ? (await tx.query(`SELECT id FROM partner_quote WHERE job_id = $1 AND partner_id = $2 AND source_mail_hash = $3`, [job.id, r.partnerId, r.mailHash])).rows[0] : null;
  const ins = await tx.query(
    `INSERT INTO partner_reply (tenant_id, job_id, partner_id, message_id, purpose, mail_hash, from_addr, subject, received_at, body, attachments, outcome, quote_id, truncated, options)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT DO NOTHING RETURNING id`,
    [job.id, r.partnerId, r.messageId, r.purpose, r.mailHash, r.from, (r.subject ?? '').slice(0, 300), r.receivedAt, text.slice(0, BODY_CAP), r.attachments.slice(0, 20), r.outcome, quote?.id ?? null, text.length > BODY_CAP, JSON.stringify(r.outcome === 'options' ? r.options ?? [] : [])]);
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
    const name = f.filename.replace(/[\\/]|\p{Cc}/gu, '_').slice(0, 300) || 'attachment';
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
  const a = (await tx.query(`SELECT a.filename, a.mime_type, a.object_key, r.purpose FROM partner_reply_attachment a JOIN partner_reply r ON r.id = a.reply_id WHERE a.id = $1 AND a.reply_id = $2 AND a.job_id = $3`, [attachmentId, replyId, jobId])).rows[0];
  if (!a || !sees(actor, a.purpose)) throw new WorkflowError('not_found', 'Not found.');
  return a;
}

/** The partner replies on a job, newest first, with the quote read from each and the follow-ups we have drafted or sent. */
export async function receivedReplies(tx: Tx, actor: Actor, jobId: string, purpose: Purpose = 'freight'): Promise<PartnerReplyRow[]> {
  const found = (await tx.query(`SELECT current_department FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!found || !sees(actor, purpose)) throw new WorkflowError('not_found', 'Not found.');
  const rows = (await tx.query(
    `SELECT r.id, r.partner_id, p.name AS partner_name, r.purpose, r.from_addr, r.subject, r.received_at, r.body, r.truncated, r.attachments, r.outcome, r.options, r.entered_by, r.message_id,
            q.id AS q_id, q.currency, q.unit_amount, q.unit, q.unit_said, q.total_amount, q.transit_days, to_char(q.etd, 'YYYY-MM-DD') AS etd, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.carrier, q.notes, q.confidence, q.status AS q_status, q.charges, q.warnings, q.charge_notes
     FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id LEFT JOIN partner_quote q ON q.id = r.quote_id
     WHERE r.job_id = $1 AND r.purpose = $2 ORDER BY r.received_at DESC NULLS LAST, r.created_at DESC`, [jobId, purpose])).rows;
  const fu = (await tx.query(`SELECT id, partner_id, status, subject, created_at FROM job_message WHERE job_id = $1 AND kind = 'quote_followup' AND status <> 'cancelled' ORDER BY created_at`, [jobId])).rows;
  const files = (await tx.query(`SELECT id, reply_id, filename, size_bytes FROM partner_reply_attachment WHERE job_id = $1 ORDER BY created_at, filename`, [jobId])).rows;
  return rows.map((r) => ({
    files: files.filter((f) => f.reply_id === r.id).map((f) => ({ id: f.id, filename: f.filename, size_bytes: Number(f.size_bytes) })),
    id: r.id, partner_id: r.partner_id, partner_name: r.partner_name, purpose: r.purpose, from_addr: r.from_addr, subject: r.subject, received_at: r.received_at, body: r.body, truncated: r.truncated, attachments: r.attachments, outcome: r.outcome, options: r.options ?? [], entered_by: r.entered_by, message_id: r.message_id,
    quote: r.q_id ? { id: r.q_id, currency: r.currency.trim(), unit_amount: Number(r.unit_amount), unit: r.unit, unit_said: r.unit_said ?? null, total_amount: Number(r.total_amount), transit_days: r.transit_days, etd: r.etd, valid_until: r.valid_until, carrier: r.carrier, notes: r.notes, confidence: r.confidence, status: r.q_status, charges: r.charges ?? [], warnings: r.warnings ?? [], charge_notes: r.charge_notes ?? [] } : null,
    followups: fu.filter((f) => f.partner_id === r.partner_id).map((f) => ({ id: f.id, status: f.status, subject: f.subject, created_at: f.created_at })),
  }));
}

export interface HandQuote { unit_said?: string | null; currency: string; unit_amount: number; unit: QuoteUnit; transit_days?: number | null; etd?: string | null; valid_until?: string | null; carrier?: string | null; notes?: string | null }

/** A person reads the partner's email and enters the price: it becomes the partner's quote, marked as entered by hand (certain: a person read it). */
export async function enterQuoteByHand(tx: Tx, actor: Actor, jobId: string, replyId: string, q: HandQuote): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  const r = (await tx.query(`SELECT r.*, p.name AS partner_name FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id WHERE r.id = $1 AND r.job_id = $2 FOR UPDATE OF r`, [replyId, jobId])).rows[0];
  if (!r || !sees(actor, r.purpose)) throw new WorkflowError('not_found', 'Not found.');
  if (job.current_department !== deptOf(r.purpose) || job.status !== 'open') throw new WorkflowError('conflict', `This job is not with ${r.purpose === 'haulage' ? 'Transport' : 'Sales'}.`);
  if (r.outcome === 'quote') throw new WorkflowError('conflict', 'A quote has already been read from this reply.');
  if (!/^[A-Za-z]{3}$/.test(q.currency) || !(q.unit_amount > 0)) throw new WorkflowError('invalid', 'Enter the currency (such as USD) and the price.');
  await recordPartnerReply(tx, job, { id: r.message_id, partner_id: r.partner_id, partner_name: r.partner_name }, {
    kind: 'quote', currency: q.currency.toUpperCase(), unit_amount: q.unit_amount, unit: q.unit, ...(q.unit_said ? { unit_said: q.unit_said } : {}), transit_days: q.transit_days ?? null, etd: q.etd ?? null, valid_until: q.valid_until ?? null,
    carrier: q.carrier ?? null, notes: [q.notes, `Entered by hand by ${actor.label}.`].filter(Boolean).join(' ').slice(0, 500), confidence: 'certain', read_by: actor.label,
  }, r.mail_hash, new Date(), { purpose: r.purpose });
  const quote = (await tx.query(`SELECT id FROM partner_quote WHERE job_id = $1 AND partner_id = $2 AND source_mail_hash = $3`, [jobId, r.partner_id, r.mail_hash])).rows[0];
  await tx.query(`UPDATE partner_reply SET outcome = 'quote', quote_id = $2, entered_by = $3 WHERE id = $1`, [replyId, quote?.id ?? null, actor.label]);
  if (r.purpose === 'freight') await closeIfAllAnswered(tx, jobId);
}

/** Answers a partner from the job: a draft in the same place as every other message (edit, then a person sends it). Their answer comes back and is read like the first reply. */
export async function draftFollowup(tx: Tx, actor: Actor, jobId: string, replyId: string, text?: string): Promise<{ messageId: string }> {
  const job = await lockJob(tx, actor, jobId);
  const r = (await tx.query(`SELECT r.*, p.name AS partner_name, p.emails FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id WHERE r.id = $1 AND r.job_id = $2`, [replyId, jobId])).rows[0];
  if (!r || !sees(actor, r.purpose)) throw new WorkflowError('not_found', 'Not found.');
  if (job.current_department !== deptOf(r.purpose) || job.status !== 'open') throw new WorkflowError('conflict', `This job is not with ${r.purpose === 'haulage' ? 'Transport' : 'Sales'}.`);
  const open = (await tx.query(`SELECT id FROM job_message WHERE job_id = $1 AND partner_id = $2 AND kind = 'quote_followup' AND status = 'draft' LIMIT 1`, [jobId, r.partner_id])).rows[0];
  if (open) return { messageId: open.id };
  const company = await companyName(tx);
  const subject = /\[?JOB-/i.test(r.subject ?? '') ? (/^\s*re:/i.test(r.subject) ? r.subject : `Re: ${r.subject}`) : `Re: [${job.reference}] ${r.subject ?? 'Rate request'}`;
  const body = `Dear ${r.partner_name} team,\n\n${(text ?? '').trim() || 'Thank you for your reply on ' + job.reference + '. '}\n\nBest regards,\n${company}`;
  const to = r.from_addr ? [r.from_addr] : r.emails;
  const ins = await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'quote_followup', $2, $3, $4, $5, $6) RETURNING id`, [jobId, r.partner_id, to, subject, body, actor.label]);
  await addEvent(tx, jobId, { department: deptOf(r.purpose), kind: 'sourcing.followup_drafted', actor: actor.label, summary: `A reply to ${r.partner_name} is drafted. Write what you need to ask, review it and send it.` });
  return { messageId: ins.rows[0].id as string };
}

// ── backfill: replies that arrived before they were kept ──

export interface MissingReply { mail_hash: string; message_id: string; job_id: string; partner_id: string; partner_name: string; kind: string }

/** Partner replies we know arrived (the request is marked answered, with the mail's hash) but whose text was never kept. */
export async function missingPartnerReplies(tx: Tx): Promise<MissingReply[]> {
  return (await tx.query(
    `SELECT m.reply_message_id_hash AS mail_hash, m.id AS message_id, m.job_id, m.partner_id, p.name AS partner_name, m.kind
     FROM job_message m JOIN freight_partner p ON p.id = m.partner_id
     WHERE m.kind IN ('rfq', 'truck_request', 'quote_followup') AND m.reply_message_id_hash IS NOT NULL AND m.partner_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM partner_reply r WHERE r.job_id = m.job_id AND r.mail_hash = m.reply_message_id_hash)`)).rows as MissingReply[];
}

/**
 * Keeps one such reply, from the mail as it is in the mailbox now. Nothing about the job changes unless `reread` is set: then, for a job still open
 * in Sales whose reply had no price read, the mail is read again with today's rules and a price found becomes the partner's quote (with a timeline
 * entry). Without it the reply is stored as it was judged then: a quote if one is on file for this mail, "cannot offer" if it reads as a refusal,
 * otherwise "no price read" (a person can enter it by hand).
 */
export async function backfillPartnerReply(tx: Tx, t: MissingReply, mail: MailText, opts: { files?: AttachmentSink; reread?: boolean; now?: Date } = {}): Promise<{ outcome: 'quote' | 'declined' | 'unread' | 'options'; reread: boolean; files: number }> {
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [t.job_id])).rows[0] as JobRow);
  const haulage = t.kind === 'truck_request';
  const had = !!(await tx.query(`SELECT 1 FROM partner_quote WHERE job_id = $1 AND partner_id = $2 AND source_mail_hash = $3`, [t.job_id, t.partner_id, t.mail_hash])).rowCount;
  let outcome: 'quote' | 'declined' | 'unread' | 'options' = had ? 'quote' : 'unread';
  let options: QuoteOption[] = [];
  let reread = false;
  if (!had) {
    const attachments = await mail.attachmentsText?.().catch(() => '') ?? '';
    const read = heuristicQuote({ subject: mail.subject, body: mail.body, attachments }, opts.now ?? new Date(), { purpose: haulage ? 'haulage' : 'freight', container_type: haulage ? null : job.container_type, mode: haulage ? null : job.mode });
    if (read?.kind === 'options') { options = read.options; }
    else if (read?.kind === 'declined') outcome = 'declined';
    else if (read?.kind === 'quote' && opts.reread && !haulage && job.status === 'open' && job.current_department === 'sales') {
      await recordPartnerReply(tx, job, { id: t.message_id, partner_id: t.partner_id, partner_name: t.partner_name }, { ...read, notes: [read.notes, 'Read again from the mailbox after the reader was fixed.'].filter(Boolean).join(' ').slice(0, 500) }, t.mail_hash, opts.now ?? new Date());
      outcome = 'quote'; reread = true;
    }
  }
  const replyId = await recordIncomingPartnerReply(tx, job, { partnerId: t.partner_id, messageId: t.message_id, purpose: haulage ? 'haulage' : 'freight', mailHash: t.mail_hash, from: mail.from, subject: mail.subject, receivedAt: mail.date, body: mail.body, attachments: mail.attachmentNames ?? [], outcome: options.length ? 'options' : outcome, options });
  let files = 0;
  if (replyId && opts.files && mail.attachmentFiles) files = (await storeReplyAttachments(tx, opts.files, job, replyId, mail.attachmentFiles())).stored;
  return { outcome: options.length ? 'options' : outcome, reread, files };
}

/**
 * "Read again": the stored reply is read with today's rules. For a reply with no quote, a price found becomes the partner's quote. For a quote the
 * rules read earlier (never one a person entered), a different reading CORRECTS it in place, with the old and new values on the timeline; if that
 * quote was the chosen one the timeline says so, because the customer's quotation may have been built on the old figure. Sales, open jobs only.
 */
export async function rereadReply(tx: Tx, actor: Actor, jobId: string, replyId: string, now = new Date()): Promise<{ result: 'unchanged' | 'quote_added' | 'quote_corrected' | 'details_added' | 'nothing_read' | 'options' }> {
  const job = await lockJob(tx, actor, jobId);
  const r = (await tx.query(`SELECT r.*, p.name AS partner_name FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id WHERE r.id = $1 AND r.job_id = $2 FOR UPDATE OF r`, [replyId, jobId])).rows[0];
  if (!r || !sees(actor, r.purpose)) throw new WorkflowError('not_found', 'Not found.');
  const haul = r.purpose === 'haulage';
  if (job.current_department !== deptOf(r.purpose) || job.status !== 'open') throw new WorkflowError('conflict', `This job is not with ${haul ? 'Transport' : 'Sales'}.`);
  if (r.entered_by) throw new WorkflowError('conflict', 'This price was entered by a person: it is not read again.');
  const read = heuristicQuote({ subject: r.subject ?? '', body: r.body }, now, { purpose: r.purpose, container_type: haul ? null : job.container_type, mode: haul ? null : job.mode });
  if (read?.kind === 'options') {
    // Read today, the mail gives several options. Nothing is taken; a quote the rules took from it earlier is left as it is, and said.
    if (!r.quote_id) await tx.query(`UPDATE partner_reply SET outcome = 'options', options = $2 WHERE id = $1`, [replyId, JSON.stringify(read.options)]);
    else await addEvent(tx, jobId, { department: deptOf(r.purpose), kind: 'sourcing.reply_options', actor: actor.label, summary: `${r.partner_name}'s reply gives ${read.options.length} priced options; the quote on file took one of them earlier. Open the reply and check it is the one you want.` });
    return { result: 'options' };
  }
  if (read?.kind !== 'quote') return { result: 'nothing_read' };
  if (!r.quote_id) {
    await recordPartnerReply(tx, job, { id: r.message_id, partner_id: r.partner_id, partner_name: r.partner_name }, read, r.mail_hash, now, { purpose: r.purpose });
    const q = (await tx.query(`SELECT id FROM partner_quote WHERE job_id = $1 AND partner_id = $2 AND source_mail_hash = $3`, [jobId, r.partner_id, r.mail_hash])).rows[0];
    await tx.query(`UPDATE partner_reply SET outcome = 'quote', quote_id = $2 WHERE id = $1`, [replyId, q?.id ?? null]);
    if (r.purpose === 'freight') await closeIfAllAnswered(tx, jobId, now);
    return { result: 'quote_added' };
  }
  const old = (await tx.query(`SELECT currency, unit_amount, unit, total_amount, status, transit_days, charges, warnings, charge_notes FROM partner_quote WHERE id = $1 FOR UPDATE`, [r.quote_id])).rows[0];
  const total = totalFor(read.unit, read.unit_amount, job);
  const x = priceCharges(read.extras ?? { charges: [], warnings: [], charge_notes: [] }, job);
  if (read.unit_said) await tx.query(`UPDATE partner_quote SET unit_said = $2 WHERE id = $1 AND unit_said IS DISTINCT FROM $2`, [r.quote_id, read.unit_said]);
  const samePrice = old.currency.trim() === read.currency && Number(old.unit_amount) === read.unit_amount && old.unit === read.unit && Number(old.total_amount) === total;
  // Compared with the keys in one order: the database returns stored JSON with its keys rearranged.
  const canon = (v: unknown): string => JSON.stringify(v, (_k, o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([, val]) => val !== undefined).sort(([a], [b]) => a.localeCompare(b))) : o));
  const sameRest = canon([old.charges, old.warnings, old.charge_notes]) === canon([x.charges, x.warnings, x.charge_notes]) && old.transit_days === read.transit_days;
  if (samePrice && sameRest) return { result: 'unchanged' };
  if (samePrice) {
    // The price stands; more is read from the same mail now (the charge lines, the partner's warnings, the longer transit time).
    await tx.query(`UPDATE partner_quote SET transit_days = $2, notes = $3, charges = $4, warnings = $5, charge_notes = $6 WHERE id = $1`, [r.quote_id, read.transit_days, read.notes, JSON.stringify(x.charges), JSON.stringify(x.warnings), JSON.stringify(x.charge_notes)]);
    await addEvent(tx, jobId, { department: deptOf(r.purpose), kind: 'sourcing.quote_detail', actor: actor.label, summary: `More was read from ${r.partner_name}'s quote: ${x.charges.length} charge line${x.charges.length === 1 ? '' : 's'}${x.warnings.length ? `. THE PARTNER WARNS: ${x.warnings.join(' ')}` : ''}` });
    return { result: 'details_added' };
  }
  await tx.query(`UPDATE partner_quote SET currency = $2, unit_amount = $3, unit = $4, total_amount = $5, transit_days = $6, etd = $7, valid_until = $8, carrier = $9, notes = $10, confidence = $11, charges = $12, warnings = $13, charge_notes = $14 WHERE id = $1`,
    [r.quote_id, read.currency, read.unit_amount, read.unit, total, read.transit_days, read.etd, read.valid_until, read.carrier, read.notes, read.confidence, JSON.stringify(x.charges), JSON.stringify(x.warnings), JSON.stringify(x.charge_notes)]);
  const unit = (u: string) => (u === 'per_cbm' ? 'per cbm' : u === 'per_container' ? 'per container' : 'in total');
  await addEvent(tx, jobId, {
    department: deptOf(r.purpose), kind: 'sourcing.quote_corrected', actor: actor.label,
    summary: `The quote from ${r.partner_name} was read again and CORRECTED: it was ${old.currency.trim()} ${Number(old.unit_amount)} ${unit(old.unit)} (${Number(old.total_amount)} for this job); it is ${read.currency} ${read.unit_amount} ${unit(read.unit)} (${total} for this job).${old.status === 'selected' ? ' This is the CHOSEN quote: check the quotation to the customer, it may be built on the old figure.' : ''}`,
  });
  return { result: 'quote_corrected' };
}

/** Is this follow-up part of a HAULAGE conversation (Transport's) rather than a freight one (Sales')? The partner was asked for a truck on this job and not for a freight rate. */
export function isHaulageFollowup(m: { kind: string; partner_id: string | null }, all: Array<{ kind: string; partner_id: string | null }>): boolean {
  if (m.kind !== 'quote_followup' || !m.partner_id) return false;
  const kinds = new Set(all.filter((x) => x.partner_id === m.partner_id).map((x) => x.kind));
  return kinds.has('truck_request') && !kinds.has('rfq');
}
