import { createHash } from 'node:crypto';
import { withTenant, type Db } from '@marsa/db';
import { addEvent, createJob, jobRow, WorkflowError, type JobRow } from '../jobs.ts';
import { closeHaulage, TRANSPORT_AUTOMATION } from '../transport.ts';
import { acceptCustomerQuote, readReply, rejectCustomerQuote, type Reply } from './customer.ts';
import { readEnquiry, type EnquiryContext, type ReadEnquiry } from './enquiry.ts';
import { applyAnswers, assessAndAsk, draftStatusReply, proposeAmendment } from './followups.ts';
import { classifyInbound, documentNames, findJobLinks, type InboundKind, type JobLink } from './inbound.ts';
import { extractIds } from './identifiers.ts';
import { loadPortIndex, type JsonReader, type MailText } from './ports.ts';
import { isForwardSubject, isReplySubject, readQuote, stripQuoted } from './quotes.ts';
import { pauseForCancellation } from './pause.ts';
import { AUTOMATION, closeSourcing, recordPartnerReply, startSourcing } from './sourcing.ts';

/**
 * What to do with a mail that has just arrived in a connected mailbox, for the Sales flow:
 *   - a reply to a rate request we sent       -> read the price (or refusal) and record it;
 *   - a reply to a quotation we sent          -> accepted / declined / question;
 *   - a reply to a booking confirmation       -> noted on the job;
 *   - a mail that belongs to a job we have    -> linked by conversation, job reference, or the customer's container / booking / B/L
 *                                                number, then read as an amendment, a status question, a document submission, a
 *                                                cancellation or other, and acted on (never a second job);
 *   - a fresh mail asking for a quote         -> a new job; what is missing or could mean two things is asked of the customer in a
 *                                                drafted reply (nothing is guessed), and the rate requests start once the route is clear.
 * Mail bodies are read in memory; only what was understood (prices, dates, route) is stored, never the text.
 * Nothing here sends: it only writes drafts and timeline entries. Safe to run twice on the same mail.
 */

export type InboundOutcome =
  | { kind: 'ignored' }
  | { kind: 'enquiry'; jobId: string; reference: string; drafted: number; note: string | null; asked?: boolean; duplicateOf?: string | null }
  | { kind: 'partner_reply'; jobId: string; result: 'quote' | 'declined' | 'unreadable' | 'stale'; compared: boolean }
  | { kind: 'customer_reply'; jobId: string; reply: Reply | null }
  | { kind: 'booking_reply'; jobId: string }
  | { kind: 'answers'; jobId: string; set: string[]; stillOpen: number; drafted: number }
  | { kind: 'linked'; jobId: string; as: InboundKind | 'needs_review'; detail: string; also?: InboundKind[] };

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

/** What the sender wrote NEW in this mail: the quoted history, signature and footers are cut, so earlier values are never read as stated now. A forward keeps its content. */
function freshOf(mail: MailText): MailText {
  if (isForwardSubject(mail.subject)) return mail;
  const stripped = stripQuoted(mail.body);
  // Nothing above the quote at all (the customer typed inline, or only sent an attachment): fall back to the whole body for a fresh mail, never for a reply.
  const body = stripped.length < 12 && !mail.inReplyTo.length && !mail.references.length ? mail.body : stripped;
  return { ...mail, body };
}

/** What to read for details: the new text, and the subject only when it is not a reply's (a reply repeats the first mail's subject, with its old route). */
const readable = (fresh: MailText): MailText => (isReplySubject(fresh.subject) ? { ...fresh, subject: '' } : fresh);

export async function handleInboundMail(db: Db, tenantId: string, mail: MailText, ctx: InboundContext): Promise<InboundOutcome> {
  const from = mail.from?.toLowerCase() ?? null;
  if (!from || from === ctx.mailbox.address.toLowerCase()) return { kind: 'ignored' };
  return withTenant(db, tenantId, async (tx) => {
    // The mail's ancestry, nearest parent first (In-Reply-To, then References newest to oldest).
    const chain = [...new Set([...mail.inReplyTo, ...[...mail.references].reverse()].map(hashId))];
    const mailHash = hashId(mailKey(mail));
    const fresh = freshOf(mail);

    // 1. Is it the answer to something we sent? By the reply chain first, then by the job reference and who sent it.
    let msg = chain.length ? (await tx.query(
      `SELECT m.id, m.job_id, m.kind, m.status, m.partner_id, p.name AS partner_name FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id
       WHERE m.rfc_message_id_hash = ANY($1) AND m.status IN ('sent', 'superseded') ORDER BY m.sent_at DESC LIMIT 1`, [chain])).rows[0] : undefined;
    if (!msg) {
      const ref = REF.exec(mail.subject)?.[0]?.toUpperCase();
      if (ref) {
        msg = (await tx.query(
          `SELECT m.id, m.job_id, m.kind, m.status, m.partner_id, p.name AS partner_name FROM job_message m JOIN job j ON j.id = m.job_id LEFT JOIN freight_partner p ON p.id = m.partner_id
           WHERE j.reference = $1 AND m.status IN ('sent', 'superseded') AND (
             (m.kind IN ('customer_quote', 'document_request', 'arrival_notice', 'delivery_request', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update') AND lower(j.customer_email) = $2) OR (m.kind IN ('rfq', 'booking_confirmation', 'truck_request', 'truck_booking') AND $2 = ANY (p.emails)))
           ORDER BY m.sent_at DESC LIMIT 1`, [ref, from])).rows[0];
      }
    }
    if (msg) return handleReply(tx, msg, mail, mailHash, from, ctx);

    // 2. Does it belong to a job we already have? Then it is never a second job (unless it is plainly a NEW shipment on an old thread).
    if ((await tx.query(`SELECT 1 FROM job_mail WHERE message_id_hash = $1`, [mailHash])).rows[0]) return { kind: 'ignored' }; // already read
    const ids = extractIds(`${mail.subject}\n${fresh.body}`); // the quoted history is not searched: an old job's numbers would link the wrong job
    const links = await findJobLinks(tx, from, chain, ids);
    if (links.length) return handleLinked(tx, links, mail, fresh, mailHash, from, ctx);
    if (REF.test(mail.subject) || chain.length) return { kind: 'ignored' }; // part of some other conversation: not a new enquiry

    // 3. A fresh enquiry? Only from outsiders, only into a mailbox that belongs to Sales (or an Owner / Manager), and only when it is addressed to us.
    const owner = (await tx.query(`SELECT u.role, u.department, d.functions FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.id = $1 AND u.status = 'active'`, [ctx.mailbox.userId])).rows[0];
    if (!owner || !((owner.functions ?? [owner.department]).includes('sales') || ['owner', 'manager'].includes(owner.role))) return { kind: 'ignored' };
    // A thread between other people that merely COPIES this mailbox is not an enquiry to us. (Mail to a shared alias that delivers here has the alias in To, not us: that is fine.)
    const me = ctx.mailbox.address.toLowerCase();
    if ((mail.cc ?? []).some((a) => a.toLowerCase() === me) && !mail.to.some((a) => a.toLowerCase() === me)) return { kind: 'ignored' };
    const insider = (await tx.query(
      `SELECT 1 FROM app_user WHERE email = $1 UNION SELECT 1 FROM freight_partner WHERE $1 = ANY (emails) LIMIT 1`, [from])).rows[0];
    if (insider) return { kind: 'ignored' };
    const ectx = await enquiryContext(tx, ctx);
    const enquiry = await readEnquiry(readable(fresh), ectx);
    if (!enquiry) return { kind: 'ignored' };
    return openEnquiry(tx, mail, mailHash, from, enquiry, ctx, null);
  });
}

/** A new job from an enquiry. `related` is the old job whose thread it arrived on, when it did. */
async function openEnquiry(tx: Tx, mail: MailText, mailHash: string, from: string, enquiry: ReadEnquiry, ctx: InboundContext, related: JobRow | null): Promise<InboundOutcome> {
  const { confidence, read_by, ambiguities, assumptions, customer_ref, ids: quoted, ...fields } = enquiry;
  let job: JobRow;
  try {
    job = await createJob(tx, AUTOMATION, {
      ...fields,
      details: { from, subject: mail.subject.slice(0, 200), read_by, confidence, ids: quoted, customer_ref, open_questions: { ambiguities, assumptions }, ...(related ? { related_job: related.reference } : {}) },
    }, { source: 'email', sourceMailId: mailUuid(mail), now: ctx.now });
  } catch (e) {
    if (e instanceof WorkflowError && e.code === 'conflict') return { kind: 'ignored' }; // this mail already made its job
    throw e;
  }
  await recordMail(tx, job.id, mailHash, 'enquiry', 'new_enquiry', from, related ? 'new shipment on an old thread' : 'new enquiry');
  if (related) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'enquiry.on_old_thread', actor: AUTOMATION.label, summary: `This enquiry arrived on the conversation of ${related.reference}, but it asks for a new shipment, so it is a new job. ${related.reference} was not changed.` });
    await addEvent(tx, related.id, { department: related.current_department, kind: 'enquiry.on_old_thread', actor: AUTOMATION.label, summary: `A new enquiry arrived on this job's conversation and was opened as ${job.reference}. Nothing on this job was changed.` });
  }
  if (mail.senderUnverified) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'inbound.sender_unverified', actor: AUTOMATION.label, summary: `Check the sender before you send anything to ${from}: ${mail.senderNote ?? 'the sender could not be verified'}.` });
  }
  // The same customer sending the same shipment again: keep the enquiry (never lose one) but hold the partners, who must not be asked twice.
  const twin = await likelyDuplicate(tx, job, customer_ref, ctx.now);
  if (twin) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'enquiry.possible_duplicate', actor: AUTOMATION.label, summary: `This looks like ${twin.reference}: the same customer, route, cargo, ${twin.matched.join(', ')} ${twin.days === 0 ? 'today' : `${twin.days} day${twin.days === 1 ? '' : 's'} ago`}. Rate requests are held so partners are not asked twice. If it is a different shipment, press “Prepare the rate requests”.` });
    await addEvent(tx, twin.id, { department: 'sales', kind: 'enquiry.possible_duplicate', actor: AUTOMATION.label, summary: `The customer wrote again with the same shipment; a new job (${job.reference}) was made from it. Check whether it is the same one.` });
    const r = await assessAndAsk(tx, AUTOMATION, job.id, ctx.now, { startWhenReady: false });
    return { kind: 'enquiry', jobId: job.id, reference: job.reference, drafted: 0, note: `possible duplicate of ${twin.reference}`, asked: r.clarification === 'drafted', duplicateOf: twin.reference };
  }
  // Ask the partners straight away when the route and equipment are clear. Otherwise ask the customer what is missing or unclear, and wait.
  const r = await assessAndAsk(tx, AUTOMATION, job.id, ctx.now);
  return { kind: 'enquiry', jobId: job.id, reference: job.reference, drafted: r.drafted, note: r.note, asked: r.clarification === 'drafted' };
}

/**
 * Another open Sales job for the same customer and lane that is the SAME SHIPMENT: nothing that identifies a shipment differs (ready date, size,
 * customer reference, goods) and at least three of them agree. A regular shipper sends the same lane and cargo every week, with another ready
 * date or reference: that is not a duplicate. Missing information never counts as agreement.
 */
async function likelyDuplicate(tx: Tx, job: JobRow, customerRef: string | null, now: Date): Promise<{ id: string; reference: string; days: number; matched: string[] } | null> {
  if (!job.customer_email || !job.origin_country || !job.destination_country) return null;
  const rows = (await tx.query(
    `SELECT id, reference, created_at, commodity, ready_date, container_type, container_count, weight_kg, volume_cbm, details ->> 'customer_ref' AS ref FROM job
      WHERE id <> $1 AND status = 'open' AND current_department = 'sales' AND stage <> 'booked' AND lower(customer_email) = lower($2)
        AND origin_country = $3 AND destination_country = $4 AND coalesce(mode, '') = coalesce($5, '') AND created_at > $6::timestamptz - interval '14 days' ORDER BY created_at DESC LIMIT 8`,
    [job.id, job.customer_email, job.origin_country, job.destination_country, job.mode, now])).rows;
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const day = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : v ? String(v).slice(0, 10) : null);
  for (const r of rows) {
    const matched: string[] = [];
    let differs = false;
    const cmp = (name: string, a: unknown, b: unknown) => { if (a == null || a === '' || b == null || b === '') return; if (norm(a) === norm(b)) matched.push(name); else differs = true; };
    cmp('goods', job.commodity, r.commodity);
    cmp('ready date', job.ready_date, day(r.ready_date));
    cmp('reference', customerRef, r.ref);
    const mine = job.container_count ? `${job.container_count}x${job.container_type ?? ''}` : job.weight_kg ? `${Number(job.weight_kg)}kg${job.volume_cbm ? `/${Number(job.volume_cbm)}cbm` : ''}` : job.volume_cbm ? `${Number(job.volume_cbm)}cbm` : null;
    const theirs = r.container_count ? `${r.container_count}x${r.container_type ?? ''}` : r.weight_kg ? `${Number(r.weight_kg)}kg${r.volume_cbm ? `/${Number(r.volume_cbm)}cbm` : ''}` : r.volume_cbm ? `${Number(r.volume_cbm)}cbm` : null;
    cmp('size', mine, theirs);
    if (!differs && matched.length >= 3) return { id: r.id, reference: r.reference, days: Math.max(0, Math.floor((now.getTime() - new Date(r.created_at).getTime()) / 86_400_000)), matched };
  }
  return null;
}

type Tx = Parameters<Parameters<typeof withTenant>[2]>[0];

async function enquiryContext(tx: Tx, ctx: InboundContext): Promise<EnquiryContext> {
  const tenantCountry = ((await tx.query(`SELECT country FROM tenant LIMIT 1`)).rows[0]?.country ?? 'QA').trim() as string;
  return { reader: ctx.reader, ports: await loadPortIndex(tx), tenantCountry, today: ctx.now };
}

/** This mail is now part of the job: later mail in its thread links to the job through it, and it is never processed twice. */
async function recordMail(tx: Tx, jobId: string, mailHash: string, role: 'enquiry' | 'reply' | 'follow_up', classified: string, from: string | null, linkedBy: string): Promise<void> {
  await tx.query(
    `INSERT INTO job_mail (tenant_id, message_id_hash, job_id, role, classified_as, from_addr, linked_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [mailHash, jobId, role, classified, from, linkedBy]);
}

/** Does this mail, on the conversation of an existing job, really ask for a NEW shipment? Then it opens a new job instead of amending the old one. */
async function asksForNewShipment(job: JobRow, fresh: MailText, ectx: EnquiryContext): Promise<ReadEnquiry | null> {
  const e = await readEnquiry(readable(fresh), ectx);
  if (!e || !e.origin_country || !e.destination_country) return null; // a change names one thing; a new shipment states a whole route
  const closed = job.status !== 'open';
  const handledElsewhere = job.current_department !== 'sales' || job.stage === 'booked'; // already booked or in motion: another full enquiry is another shipment
  const routeDiffers = e.origin_country !== job.origin_country || e.destination_country !== job.destination_country;
  return closed || handledElsewhere || routeDiffers ? e : null;
}

/**
 * A mail that belongs to a job we already have. Only the customer (or a colleague at their company, on a verified mail) can change anything;
 * anyone else, an unverified sender, or a mail that names several jobs is put in front of a person with the reason and nothing is touched.
 * A mail may do several things at once; every intent is acted on.
 */
async function handleLinked(tx: Tx, links: JobLink[], mail: MailText, fresh: MailText, mailHash: string, from: string, ctx: InboundContext): Promise<InboundOutcome> {
  const top = links[0]!;
  const flag = async (detail: string): Promise<InboundOutcome> => {
    for (const l of links.slice(0, 3)) await addEvent(tx, l.job.id, { department: l.job.current_department, kind: 'inbound.needs_review', actor: AUTOMATION.label, summary: detail });
    await recordMail(tx, top.job.id, mailHash, 'follow_up', 'needs_review', from, top.via);
    return { kind: 'linked', jobId: top.job.id, as: 'needs_review', detail };
  };
  if (new Set(links.map((l) => l.job.id)).size > 1 && links.every((l) => l.via === top.via)) {
    return flag(`An email from ${from} could belong to several jobs (${links.slice(0, 4).map((l) => l.job.reference).join(', ')}). Nothing was changed. Please read it and deal with it on the right job.`);
  }
  const quoted = top.via === 'thread' ? 'it continues a conversation we have' : `it quotes ${top.matched}`;
  if (!top.sameParty) {
    return flag(`An email from ${from} mentions this job (${quoted}), but ${from} is not the customer on file${top.job.customer_email ? ` (${top.job.customer_email})` : ''}. Nothing was changed. Please read it.`);
  }
  if (mail.senderUnverified) {
    return flag(`An email that looks like it is from the customer (${from}) mentions this job, but the sender could not be verified: ${mail.senderNote ?? 'authentication failed'}. Nothing was changed. Check with the customer before acting on it.`);
  }
  const job = top.job;
  const dept = job.current_department;
  const ectx = await enquiryContext(tx, ctx);

  // A new shipment on an old thread (or on a job that is already closed, booked or in motion) is a new job, not an amendment.
  const fullEnquiry = await asksForNewShipment(job, fresh, ectx);
  if (fullEnquiry) {
    const out = await openEnquiry(tx, mail, mailHash, from, fullEnquiry, ctx, job);
    if (out.kind === 'enquiry') return { kind: 'linked', jobId: out.jobId, as: 'other', detail: `new job ${out.reference} opened (it asks for a new shipment)` };
    return out;
  }

  const intents = await classifyInbound(readable(fresh), ctx.reader);
  const details: string[] = [];
  let proposed = false;
  if (intents.kinds.includes('cancellation')) {
    const r = await pauseForCancellation(tx, job, from, ctx.now);
    details.push(`paused${r.stillOut.length ? `; ${r.stillOut.length} request(s) already out` : ''}`);
  }
  if (intents.kinds.includes('document_submission')) {
    const names = documentNames(mail.attachmentNames);
    await addEvent(tx, job.id, { department: dept === 'sales' ? 'sales' : 'documentation', kind: 'customer.documents', actor: AUTOMATION.label, summary: `The customer sent ${names.length} document${names.length === 1 ? '' : 's'} (${names.slice(0, 5).join(', ')}). ${job.shipment_id ? 'They are filed on the shipment file and read; anything that could not be matched is on the Unmatched list.' : 'The shipment file is not open yet; the documents are kept with the mail until it is.'}` });
    details.push('documents noted');
  }
  // A change in the words, or details that differ from the job even without change-words ("cargo is ready on 20 Nov now").
  const wantsChange = intents.kinds.includes('amendment');
  const textual = readable(fresh).body.trim().length >= 15;
  if (wantsChange || (textual && !intents.kinds.includes('cancellation'))) {
    const note = top.via === 'identifier' && top.idKind && top.idKind !== 'container' ? ` Linked by ${top.idKind === 'bl' ? 'B/L' : 'booking'} number ${top.matched}, which has no check digit: make sure it is the right job.` : '';
    const r = await proposeAmendment(tx, job, mail, ectx, mailHash, from, wantsChange ? intents.reason : 'states different details', ctx.now, note, !wantsChange);
    if (r === 'proposed') { proposed = true; details.push('changes proposed'); } else if (wantsChange) details.push('nothing differs');
  }
  if (intents.kinds.includes('status_question')) {
    // A reply is drafted where someone can send it: Sales, and the shipment-file team. Later stages are told to answer by hand.
    if (['sales', 'documentation', 'operations'].includes(dept)) {
      const made = await draftStatusReply(tx, job);
      await addEvent(tx, job.id, { department: dept, kind: 'customer.status_question', actor: AUTOMATION.label, summary: made ? `The customer asks where things stand${proposed ? ' (and asks for a change, shown above)' : ''}. A reply is drafted from the job’s current step; add what they asked about specifically, then review and send it.` : 'The customer asks where things stand again. A reply is already drafted and waiting for you to send.' });
    } else {
      await addEvent(tx, job.id, { department: dept, kind: 'customer.status_question', actor: AUTOMATION.label, summary: 'The customer asks where things stand. Please answer them directly.' });
    }
    details.push('status reply drafted');
  }
  if (!details.length) {
    await addEvent(tx, job.id, { department: dept, kind: 'customer.wrote', actor: AUTOMATION.label, summary: 'The customer wrote about this job. No change, question or documents were recognised: please read their email.' });
  }
  const final: InboundKind = proposed && intents.kind === 'other' ? 'amendment' : intents.kind;
  await recordMail(tx, job.id, mailHash, 'follow_up', [...new Set([final, ...intents.kinds])].join('+'), from, top.via);
  const also = intents.kinds.filter((k) => k !== final);
  return { kind: 'linked', jobId: job.id, as: final, detail: details.join('; ') || 'nothing recognised', ...(also.length ? { also } : {}) };
}

async function handleReply(
  tx: Tx, msg: { id: string; job_id: string; kind: string; status?: string; partner_id: string | null; partner_name: string | null }, mail: MailText, mailHash: string, from: string, ctx: InboundContext,
): Promise<InboundOutcome> {
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [msg.job_id])).rows[0] as JobRow | undefined;
  if (!found) return { kind: 'ignored' };
  const job = jobRow(found);
  // Later mail in this conversation (the customer writing again on the same thread) finds its job through this.
  await recordMail(tx, job.id, mailHash, 'reply', msg.kind, from, 'reply to ours');
  if (msg.kind === 'enquiry_clarification') {
    // The customer's answers to our questions: apply what they chose, fill what was missing, then start the rate requests if the route is clear.
    await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
    if (job.current_department !== 'sales' || job.status !== 'open') {
      await addEvent(tx, job.id, { department: job.current_department, kind: 'enquiry.reply_late', actor: AUTOMATION.label, summary: 'The customer answered our questions after the job had moved on. Please read their email.' });
      return { kind: 'booking_reply', jobId: job.id };
    }
    const r = await applyAnswers(tx, job.id, mail, await enquiryContext(tx, ctx), ctx.now);
    return { kind: 'answers', jobId: job.id, ...r };
  }
  if (msg.kind === 'status_update') {
    await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
    await addEvent(tx, job.id, { department: job.current_department, kind: 'status_update.reply', actor: AUTOMATION.label, summary: 'The customer replied to our status update. Please read their email.' });
    return { kind: 'booking_reply', jobId: job.id };
  }
  if (msg.kind === 'rfq' && msg.status === 'superseded') {
    // They answered the request we have since replaced: the price is for the OLD details, so it takes no part in any comparison.
    await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
    await addEvent(tx, job.id, { department: 'sales', kind: 'sourcing.reply_stale', actor: AUTOMATION.label, summary: `${msg.partner_name ?? 'A partner'} answered our earlier request, which was replaced because the details changed. Their price is for the old details and is not used; they are being asked again.` });
    return { kind: 'partner_reply', jobId: job.id, result: 'stale', compared: false };
  }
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
  const ids = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT id FROM job WHERE status = 'open' AND current_department = 'sales' AND stage = 'sourcing' AND rfq_deadline IS NOT NULL AND rfq_deadline <= $1 AND NOT (details ? 'paused')`, [now])).rows.map((r) => r.id as string));
  const done: string[] = [];
  for (const id of ids) {
    await withTenant(db, tenantId, async (tx) => {
      const r = await closeSourcing(tx, AUTOMATION, id, 'deadline', now).catch((e) => { if (e instanceof WorkflowError) return null; throw e; });
      if (r) done.push(id);
    });
  }
  return done;
}
