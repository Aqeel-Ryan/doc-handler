import { decideSuggestion, recordSuggestion, withAiTrace } from '@marsa/kernel';
import { createHash } from 'node:crypto';
import { withTenant, type Db } from '@marsa/db';
import { DEPARTMENTS, getPolicies, mayWorkIn } from '@marsa/access';
import { dbEntitlements } from '@marsa/kernel';
import { INTENT_LABEL, sortMail, type Intent, type Sorted } from '../inbox/intent.ts';
import { logShadow, type MailSorter } from '../inbox/shadow.ts';
import { startItem } from '../inbox/items.ts';
import { anyFacts, extractFacts, ROUTE, summaryOf } from '../inbox/facts.ts';
import { addEvent, createJob, jobRow, jobScopeSql, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { closeHaulage, TRANSPORT_AUTOMATION } from '../transport.ts';
import { acceptCustomerQuote, readReply, rejectCustomerQuote, type Reply } from './customer.ts';
import { looksLikeEnquiry, readEnquiry, type EnquiryContext, type ReadEnquiry } from './enquiry.ts';
import { applyAnswers, assessAndAsk, draftStatusReply, proposeAmendment, proposeFromRead } from './followups.ts';
import { classifyByRules, classifyInbound, documentNames, findJobLinks, type InboundKind, type JobLink } from './inbound.ts';
import { extractIds, sameParty } from './identifiers.ts';
import { loadPortIndex, type JsonReader, type MailText } from './ports.ts';
import { heuristicQuote, isForwardSubject, isReplySubject, stripQuoted } from './quotes.ts';
import { readPartnerQuote } from './quote-model.ts';
import { parseForward } from './forward.ts';
import { closeTriage, createTriage, loadOpenTriage, mightBeEnquiry, noiseReason } from './triage.ts';
import { pauseForCancellation } from './pause.ts';
import { recordThreadMessage } from '../thread.ts';
import { rulesForJob } from '../customs-country.ts';
import { workingDaysAfter } from '../working-calendar.ts';
import { matchSupplierReply } from '../phase8/supplier-checks.ts';
import { etaOf } from '../timeline.ts';
import { escalationPeople } from '../followups/checklist.ts';
import { alertTask } from '../phase8/notices.ts';
import { followupsFromMail, type DocReplyLabeler } from '../followups/inbound.ts';
import { isHaulageFollowup, recordIncomingPartnerReply, storeReplyAttachments, type AttachmentSink } from './partner-replies.ts';
import { createLateRequest, looksLikeLateChange, noteCarrierReply } from './late-routing.ts';
import { pendingAmendment } from './amendment-types.ts';
import { AUTOMATION, closeSourcing, recordPartnerReply } from './sourcing.ts';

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
  /** Noise only, and always with the reason it is noise. A mail that is not noise is never ignored: it is handled, becomes a job, or is put in front of a person. */
  | { kind: 'ignored'; reason: string }
  | { kind: 'enquiry'; jobId: string; reference: string; drafted: number; note: string | null; asked?: boolean; duplicateOf?: string | null }
  | { kind: 'partner_reply'; jobId: string; result: 'quote' | 'declined' | 'unreadable' | 'stale'; compared: boolean }
  | { kind: 'customer_reply'; jobId: string; reply: Reply | null }
  | { kind: 'booking_reply'; jobId: string }
  | { kind: 'answers'; jobId: string; set: string[]; stillOpen: number; drafted: number }
  | { kind: 'linked'; jobId: string; as: InboundKind | 'needs_review'; detail: string; also?: InboundKind[] }
  | { kind: 'triage'; triageId: string | null; why: string };

export interface InboundContext {
  /** A model that reads a customer's answer about documents, asked only when the rules cannot (usage-logged by its provider). */
  docReplyLabeler?: DocReplyLabeler | null;
  reader: JsonReader | null;
  now: Date;
  /** The address of the mailbox that received it, and the person it belongs to. */
  mailbox: { address: string; userId: string };
  /** The reader for partner quotes (a stronger model than the one that classifies mail; the rules check what it returns). Absent: the general reader, then the rules. */
  quoteReader?: JsonReader | null;
  /** Where a partner's attached rate sheet is kept, and the scanner it passes first. Absent: attachments are not kept (names only). */
  files?: AttachmentSink;
  /** Shadow sorting by a model (company policy ai_sorting_mode). Absent: only the rules sort. */
  sorter?: MailSorter | null;
}

/** Same as @marsa/mail hashMessageId (a test pins them together). */
export const hashId = (id: string) => createHash('sha256').update(id.trim().toLowerCase()).digest('hex');
export const inboundMailKey = (m: Pick<MailText, 'messageId' | 'from' | 'date' | 'subject'>) => m.messageId ?? `<no-id:${m.from ?? ''}:${m.date?.toISOString() ?? ''}:${m.subject}>`;
const mailKey = inboundMailKey;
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

const FORWARD_PREFIX = /^\s*(?:fwd?|wg|tr|إعادة توجيه)\s*:\s*/i;

/** Who a sender is to us: our own staff (who forward enquiries), a freight partner (never an enquiry), or an outsider. */
async function senderKind(tx: Tx, addr: string): Promise<'staff' | 'partner' | null> {
  if ((await tx.query(`SELECT 1 FROM freight_partner WHERE $1 = ANY (emails) LIMIT 1`, [addr])).rows[0]) return 'partner';
  if ((await tx.query(`SELECT 1 FROM app_user WHERE lower(email) = $1 AND status = 'active' LIMIT 1`, [addr])).rows[0]) return 'staff';
  return null;
}

const CUSTOMS_WORDS = /\b(customs|clearance|clear(?:ing)? (?:the )?(?:cargo|shipment|container|goods)|declaration|import permit|duty|duties|hs ?code|tariff code|bill of lading|b\/l)\b|تخليص|جمرك|بيان جمركي|رسوم/i;
export const looksLikeCustomsRequest = (m: { subject: string; body: string }): boolean => CUSTOMS_WORDS.test(`${m.subject}\n${m.body.slice(0, 3000)}`) || looksLikeEnquiry({ from: null, subject: m.subject, body: m.body });
const uuidOfHash = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32).padEnd(12, '0')}`;
export const CUSTOMS_INTAKE: Actor = { label: 'service:customs-intake', userId: null, role: 'staff', functions: ['customs'] };

/** The customs request of a Customs-only company: a new job in Customs, or a note on the job the mail's reference names. A task for every active declarant (or the Owners and Managers when there are none), with its deadline. */
async function openCustomsRequest(tx: Tx, mail: MailText, from: string | null, mailHash: string, ctx: InboundContext): Promise<InboundOutcome> {
  const ref = REF.exec(mail.subject)?.[0]?.toUpperCase();
  const existing = ref ? (await tx.query(`SELECT * FROM job WHERE reference = $1`, [ref])).rows[0] as JobRow | undefined : undefined;
  let job: JobRow;
  let fresh = false;
  if (existing) job = jobRow(existing);
  else {
    try {
      job = await createJob(tx, CUSTOMS_INTAKE, { customer_email: from ?? undefined, customer_name: mail.fromName ?? undefined, commodity: undefined, details: { from, subject: mail.subject.slice(0, 200), intake: 'email' } }, { source: 'email', sourceMailId: uuidOfHash(mailHash), now: ctx.now, department: 'customs' });
      fresh = true;
    } catch (e) {
      if (e instanceof WorkflowError && e.code === 'conflict') return { kind: 'ignored', reason: 'already handled: this mail already made its job' };
      throw e;
    }
  }
  await recordMail(tx, job.id, mailHash, 'enquiry', 'customs_request', from, fresh ? 'customs request' : 'named the job by its reference');
  await addEvent(tx, job.id, { department: 'customs', kind: 'customs.request', actor: CUSTOMS_INTAKE.label, summary: `${fresh ? 'Customs request' : 'A new mail'} from ${from ?? 'an unknown sender'}: ${mail.subject.slice(0, 160)}` });
  // The deadline shown: the pre-filing deadline when the arrival is known, else the next working day.
  const eta = await etaOf(tx, job.id);
  // the pre-filing deadline of the clearance country (its profile), when the arrival is known; else the next working day of that calendar (its weekend and the company's holidays). No country's hours are assumed.
  const rules = await rulesForJob(tx, job.id).catch(() => null);
  const next = rules && rules.status === 'ok' ? await workingDaysAfter(tx, rules.profile.fields, ctx.now, 1) : new Date(ctx.now.getTime() + 86_400_000);
  const preHours = rules && rules.status === 'ok' && typeof rules.profile.fields.pre_filing_deadline_hours?.value === 'number' ? (rules.profile.fields.pre_filing_deadline_hours.value as number) : null;
  const due = (eta && eta > ctx.now && preHours != null ? new Date(Math.min(eta.getTime() - preHours * 3_600_000, next.getTime())) : next).toISOString().slice(0, 10);
  const users = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role = 'customs_declarant'`)).rows.map((r) => r.id as string);
  const people = users.length ? users : await escalationPeople(tx, { assignee_user_id: null, handed_to_user_id: null });
  const title = `New customs request ${job.reference}: ${mail.subject.slice(0, 120)}`;
  for (const u of people) {
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND title = $3 AND status = 'open'`, [u, `/jobs/${job.id}`, title])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, due_on, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'service:customs-intake')`, [u, title, `From ${from ?? 'an unknown sender'}. Read the request, attach its documents to the job's file and start the declaration.`, `/jobs/${job.id}`, due]);
    await alertTask(tx, u, title, `/jobs/${job.id}`);
  }
  return { kind: 'enquiry', jobId: job.id, reference: job.reference, drafted: 0, note: 'customs request' };
}

/** Does the company have a module a mailed enquiry or booking request starts a job in? (Sales, or Operations and Documentation; Core alone, Customs, Transport and Accounts do not: their jobs start from their own entry points.) */
export async function mayOpenJobs(tx: Tx): Promise<boolean> {
  const e = dbEntitlements(tx);
  return (await e.has('sales')) || (await e.has('ops_docs'));
}

/** The kinds of mail that are about a shipment and that the Sales flow does not act on itself: when it sets one aside it is still shown to a person. (A request for a price or a booking that Sales judged not to be one stays set aside: that is Sales' own call.) */
const ITEM_INTENTS = new Set<Intent>(['pre_alert', 'booking_confirmation', 'bl_instruction', 'status_enquiry', 'complaint', 'document_delivery']);

/** Staff on these addresses are not "our own domain": everyone uses them. */
const WEBMAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'aol.com']);

/** What a mail ended as, for the ledger. */
export function ledgerOf(o: InboundOutcome): { outcome: 'handled' | 'job' | 'person' | 'noise'; reason: string; jobId: string | null } {
  const text = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim() : d).slice(0, 400);
  switch (o.kind) {
    case 'ignored': return o.reason.startsWith('already handled') ? { outcome: 'handled', reason: o.reason, jobId: null } : { outcome: 'noise', reason: text(o.reason, 'not for this flow'), jobId: null };
    case 'enquiry': return { outcome: 'job', reason: `opened ${o.reference}${o.asked ? ' (questions drafted for the customer)' : ''}`, jobId: o.jobId };
    case 'triage': return { outcome: 'person', reason: text(o.why, 'a person decides'), jobId: null };
    case 'linked': return o.as === 'needs_review' ? { outcome: 'person', reason: text(o.detail, 'a person reads it'), jobId: o.jobId } : { outcome: 'handled', reason: text(`${o.as}: ${o.detail}`, o.as), jobId: o.jobId };
    case 'partner_reply': return o.result === 'unreadable' ? { outcome: 'person', reason: 'a partner replied but no price was read: open it under Received quotes', jobId: o.jobId } : { outcome: 'handled', reason: `partner reply: ${o.result}`, jobId: o.jobId };
    case 'customer_reply': return o.reply === 'accepted' || o.reply === 'declined' ? { outcome: 'handled', reason: `answer to the quotation: ${o.reply}`, jobId: o.jobId } : { outcome: 'person', reason: 'the customer replied to the quotation with a question or something unclear: a person reads it', jobId: o.jobId };
    case 'booking_reply': return { outcome: 'handled', reason: 'a reply to one of our messages, noted on the job for a person to read', jobId: o.jobId };
    case 'answers': return { outcome: 'handled', reason: `the customer's answers: ${o.set.length ? `${o.set.join(', ')} filled in` : 'none could be applied'}${o.stillOpen ? `; ${o.stillOpen} question(s) still open` : ''}`, jobId: o.jobId };
  }
}

/**
 * Every inbound mail goes through here, and every one leaves a row in the ledger saying what it ended as and why. A failure while processing is never a
 * silent loss: the mail is put in front of a person with the error. (A mail that could not even be written down is the worker's error log, and
 * `pnpm reprocess:unseen-mail` finds it again because it has no row.)
 */
export async function handleInboundMail(db: Db, tenantId: string, mail: MailText, ctx: InboundContext): Promise<InboundOutcome> {
  const hash = hashId(mailKey(mail));
  let outcome: InboundOutcome;
  try {
    outcome = await processInbound(db, tenantId, mail, ctx);
  } catch (e) {
    const why = `The mail could not be processed (${String((e as Error).message).slice(0, 160)}). Nothing was lost: a person should read it.`;
    outcome = await withTenant(db, tenantId, async (tx) => {
      const id = await createTriage(tx, { kind: 'unreadable', mailHash: hash, from: mail.from?.toLowerCase() ?? null, subject: mail.subject, receivedAt: mail.date, reason: why, data: { error: true } });
      return { kind: 'triage', triageId: id, why } as InboundOutcome;
    });
  }
  // Sort it first (rules; a model beside them in shadow mode), because a mail the Sales flow does not act on is still an Inbox item when it is about a shipment.
  const facts = { from: mail.from?.toLowerCase() ?? null, subject: mail.subject, body: mail.body, attachmentNames: mail.attachmentNames };
  const sortedAs = await withTenant(db, tenantId, async (tx) => {
    const policy = await getPolicies(tx);
    const staff = (await tx.query(`SELECT DISTINCT split_part(lower(email), '@', 2) AS d FROM app_user WHERE status = 'active'`)).rows.map((r) => r.d as string).filter((d) => d && !WEBMAIL.has(d));
    const rules: Sorted = sortMail({ ...facts, internalDomains: staff });
    let ai: Awaited<ReturnType<MailSorter>> = null;
    if (policy.ai_sorting_mode !== 'off' && ctx.sorter) ai = await ctx.sorter(facts).catch(() => null);
    // 'active' is the owner's switch: only then does the model's kind replace the rules'. Shadow and off never change anything.
    const useAi = policy.ai_sorting_mode === 'active' && !!ai;
    return { policy, rules, ai, intent: useAi ? ai!.intent : rules.intent, priority: useAi ? ai!.priority : rules.priority };
  });
  const { policy, rules, ai, intent, priority } = sortedAs;
  // A shipment-kind mail the Sales flow set aside as "not for this flow" (an Operations mailbox, a pre-alert from an agent, a status question) is NOT dropped:
  // it becomes an item for a person, who hands it to the right team. Our own sent mail, mail with no sender and mail already handled stay out.
  if (outcome.kind === 'ignored' && ITEM_INTENTS.has(intent) && !/^(already handled|sent from our own mailbox|the mail has no sender)/.test(outcome.reason)) {
    const why = `Sorted as ${INTENT_LABEL[intent].toLowerCase()}; the Sales flow did not act on it (${outcome.reason.slice(0, 160)}). A person decides.`;
    const id = await withTenant(db, tenantId, (tx) => createTriage(tx, { kind: 'inbox', mailHash: hash, from: mail.from?.toLowerCase() ?? null, subject: mail.subject, receivedAt: mail.date, reason: why }));
    if (id) outcome = { kind: 'triage', triageId: id, why };
  }
  // A mail put in front of a person is kept with WHERE it lives (its Message-ID, mailbox and the provider's id), never its text, so "Show mail" and
  // "Merge" fetch it directly later, however old, instead of searching the mailbox for it.
  if (outcome.kind === 'triage' && outcome.triageId && (mail.messageId || mail.origin)) {
    const where = { ...(mail.messageId ? { message_id: mail.messageId } : {}), ...(mail.origin ? { mailbox_id: mail.origin.mailboxId, provider_id: mail.origin.providerId } : {}) };
    await withTenant(db, tenantId, (tx) => tx.query(`UPDATE inbound_triage SET data = data || $2::jsonb WHERE id = $1`, [outcome.triageId, JSON.stringify(where)]));
  }
  const l = ledgerOf(outcome);
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(
      `INSERT INTO inbound_mail (tenant_id, mail_hash, from_addr, subject, received_at, mailbox, outcome, reason, job_id, intent, priority) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING`,
      [hash, mail.from?.toLowerCase() ?? null, mail.subject.slice(0, 300), mail.date, ctx.mailbox.address.toLowerCase(), l.outcome, l.reason, l.jobId, intent, priority]);
    if (ai) await logShadow(tx, hash, rules, ai);
    // The customer's own mail on a job goes into the job's thread (a thread that began with their enquiry is recorded here, in the mailbox that received it), so the next
    // reply from us, from whoever then owns the job, answers THIS message.
    if (l.jobId && mail.messageId && ['enquiry', 'customer_reply', 'answers', 'linked'].includes(outcome.kind) && !(outcome.kind === 'linked' && outcome.as === 'needs_review')) {
      // The mailbox that received it (the sync says which; a caller that does not is matched by the receiving address and person).
      const box = (await (mail.origin?.mailboxId
        ? tx.query(`SELECT id, provider FROM mailbox WHERE id = $1`, [mail.origin.mailboxId])
        : tx.query(`SELECT id, provider FROM mailbox WHERE user_id = $1 AND address = lower($2) AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [ctx.mailbox.userId, ctx.mailbox.address]))).rows[0];
      await recordThreadMessage(tx, l.jobId, {
        rfcId: mail.messageId, subject: mail.subject, from: mail.from?.toLowerCase() ?? null, to: [...mail.to, ...(mail.cc ?? [])], cc: [],
        holder: box ? { mailboxId: box.id, userId: ctx.mailbox.userId ?? null, provider: box.provider, providerThreadId: null, providerMessageId: mail.origin?.providerId ?? null } : null,
      });
    }
    // What the NEW text says (the quoted history is left out, so an old thread's numbers are not read as this mail's).
    const read = extractFacts(`${mail.subject}\n${freshOf(mail).body}`, ctx.now);
    const summary = summaryOf(intent, read, mail.subject);
    if (outcome.kind === 'linked' && (intent === 'pre_alert' || intent === 'booking_confirmation') && anyFacts(read)) {
      // A pre-alert or booking confirmation on a job we hold: it goes on the job's timeline with what it says, for Operations to see. Nothing is changed on the job by it.
      await tx.query(
        `INSERT INTO job_event (tenant_id, job_id, department, kind, summary, data, actor) VALUES (app_current_tenant(), $1, 'operations', $2, $3, $4, 'system:inbox')`,
        [outcome.jobId, intent, summary, JSON.stringify({ facts: read, from: mail.from?.toLowerCase() ?? null, subject: mail.subject.slice(0, 200) })]);
    }
    if (outcome.kind === 'triage' && outcome.triageId) {
      // The text of an item's mail is kept only as the policy says, and never for mail that is not about a shipment.
      const body = policy.mail_body_storage === 'items_only' && intent !== 'not_shipment' ? mail.body.slice(0, 20000) : null;
      await startItem(tx, outcome.triageId, { mailboxUserId: ctx.mailbox.userId, mailboxId: mail.origin?.mailboxId ?? null, intent, priority, body, summary, facts: anyFacts(read) ? read : null, route: ROUTE[intent] });
    }
  });
  // The customer thread: a customer's reply about documents is read, and a person's own reminder seen in the mailbox resets the clock. Never lets a mail fail.
  if (!(outcome.kind === 'ignored' && outcome.reason.startsWith('already handled'))) {
    await followupsFromMail(db, tenantId, mail, { now: ctx.now, mailbox: ctx.mailbox, label: ctx.docReplyLabeler ?? null }).catch((e) => console.error(`[followups] ${(e as Error).message}`));
  }
  return outcome;
}

async function processInbound(db: Db, tenantId: string, mail: MailText, ctx: InboundContext): Promise<InboundOutcome> {
  const from = mail.from?.toLowerCase() ?? null;
  const me = ctx.mailbox.address.toLowerCase();
  const forwardish = isForwardSubject(mail.subject) || parseForward(mail.body) !== null;
  // A salesperson forwarding an enquiry to their OWN inbox (from and to are the same mailbox) is not "our own mail".
  const selfForward = from === me && forwardish && mail.to.length > 0 && mail.to.every((a) => a.toLowerCase() === me);
  if (!from) return { kind: 'ignored', reason: 'the mail has no sender address' };
  if (from === me && !selfForward) return { kind: 'ignored', reason: 'sent from our own mailbox' };
  return withTenant(db, tenantId, async (tx) => {
    // The mail's ancestry, nearest parent first (In-Reply-To, then References newest to oldest).
    const chain = [...new Set([...mail.inReplyTo, ...[...mail.references].reverse()].map(hashId))];
    const mailHash = hashId(mailKey(mail));

    // A reply to a request one of our people sent to a SUPPLIER about an invoice (by the reply chain, never by the sender): Accounts are told and a person reads it. Supplier invoices are Accounts-only.
    if (chain.length && await dbEntitlements(tx).has('accounts')) {
      const hit = await matchSupplierReply(tx, chain, mailHash);
      if (hit) {
        const id = await createTriage(tx, { kind: 'inbox', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: `${hit.supplier} answered our request about invoice ${hit.invoiceNo}. Read it, then assign the invoice to its job.` });
        return { kind: 'triage', triageId: id, why: `an answer from ${hit.supplier} about invoice ${hit.invoiceNo}: a person reads it` } as InboundOutcome;
      }
    }

    // Jobs belong to Quotes and Bookings, not to Inbox. A company with neither never has a job opened from a mail: shipment-looking mail becomes an
    // item for a person (Inbox's own job), and mail that does not look like a shipment is left alone and not stored (company policy).
    // A reply to a message this company's own people sent (a haulier answering a truck request, a customer answering a document request) is matched to its job whatever modules the company has.
    const answersUs = chain.length > 0 && !!(await tx.query(`SELECT 1 FROM job_message WHERE rfc_message_id_hash = ANY($1) LIMIT 1`, [chain])).rows[0];
    if (!answersUs && !(await mayOpenJobs(tx))) {
      // A company with Customs only: a mail asking for a clearance opens a job in Customs (or lands on the job its reference names) and the declarants are told, with the deadline.
      if (await dbEntitlements(tx).has('customs') && looksLikeCustomsRequest({ subject: mail.subject, body: mail.body }) && !isReplySubject(mail.subject)) return openCustomsRequest(tx, mail, from, mailHash, ctx);
      if (!looksLikeEnquiry({ from, subject: mail.subject, body: mail.body })) return { kind: 'ignored', reason: 'not a shipment mail' };
      const id = await createTriage(tx, { kind: 'new_or_change', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: 'Looks like a shipment request. Your plan has no Sales or Operations and Documentation module, so no job was opened: a person handles it.', data: { no_job_module: true } });
      return { kind: 'triage', triageId: id, why: 'no Sales or Operations and Documentation module: a person handles it' } as InboundOutcome;
    }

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
             (m.kind IN ('customer_quote', 'document_request', 'arrival_notice', 'delivery_request', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update') AND lower(j.customer_email) = $2) OR (m.kind IN ('rfq', 'booking_confirmation', 'truck_request', 'truck_booking', 'amendment_request') AND $2 = ANY (p.emails)))
           ORDER BY m.sent_at DESC LIMIT 1`, [ref, from])).rows[0];
      }
    }
    if (msg) {
      // WHO answered decides the path, not what they answered: a partner or haulier (the request had a partner) is read for the price or the answer;
      // anyone else is a customer, and a customer's reply is classified like any other mail. The message answered only adds context.
      const partnerSide = !!msg.partner_id || ['rfq', 'truck_request', 'quote_followup', 'amendment_request', 'booking_confirmation', 'truck_booking'].includes(msg.kind);
      return partnerSide ? handleReply(tx, msg, mail, mailHash, from, ctx) : handleCustomerReply(tx, msg, mail, mailHash, from, ctx);
    }

    // Read once already (linked to a job, or put in front of a person)?
    if ((await tx.query(`SELECT 1 FROM job_mail WHERE message_id_hash = $1 UNION SELECT 1 FROM inbound_triage WHERE mail_hash = $1`, [mailHash])).rows[0]) return { kind: 'ignored', reason: 'already handled: it was recorded on a job or put in front of a person earlier' };

    // 2. Our own people. A freight partner's mail is never an enquiry. A staff member forwarding something to the Sales mailbox is passing on a CUSTOMER's mail:
    //    it is read as the original customer's, not the forwarder's. Anything else from staff is internal and not for this flow.
    const inside = selfForward ? 'staff' : await senderKind(tx, from);
    const noise = noiseReason(readable(freshOf(mail)));
    if (inside === 'partner') {
      // A partner writing to us NOT in answer to a request: a price or a job reference in it is for a person; a rate circular or a chat is noise.
      const named = REF.test(`${mail.subject}\n${mail.body}`) || heuristicQuote({ subject: mail.subject, body: mail.body }, ctx.now) !== null;
      if (noise || !named) return { kind: 'ignored', reason: noise ?? 'from a freight partner, not an answer to a request we sent (no price and no job reference in it)' };
      const why = `A freight partner (${from}) wrote to the Sales mailbox, not in answer to a request we sent, and it mentions a price or a job. A person should read it.`;
      return { kind: 'triage', triageId: await createTriage(tx, { kind: 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: why, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), cause: 'partner_unsolicited' } }), why };
    }
    if (inside === 'staff') {
      if (mail.senderUnverified) {
        // The sender check applies to our own people too: a forged "colleague" must not be able to open jobs or change them.
        const why = `A mail that claims to be from ${from} (our own staff) could not be verified: ${mail.senderNote ?? 'authentication failed'}. It was not read. A person should check it.`;
        return { kind: 'triage', triageId: await createTriage(tx, { kind: forwardish ? 'forwarded' : 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: why, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), unverified: true, cause: 'unverified' } }), why };
      }
      if (forwardish) return handleStaffForward(tx, mail, mailHash, from, ctx);
      if (noise) return { kind: 'ignored', reason: noise };
      const why = `A colleague (${from}) wrote to the Sales mailbox. It is not a forward of a customer's mail, so it was not read as an enquiry. A person decides: make a job from it, or dismiss it.`;
      return { kind: 'triage', triageId: await createTriage(tx, { kind: 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: why, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), cause: 'staff_note' } }), why };
    }

    return customerMail(tx, mail, mailHash, from, chain, ctx);
  });
}

/** The steps for a mail from an outsider (or, for a forward, the original customer's mail): link it, or make it a new enquiry, or put it in front of a person. */
async function customerMail(tx: Tx, mail: MailText, mailHash: string, from: string | null, chain: string[], ctx: InboundContext, forwardedBy: string | null = null): Promise<InboundOutcome> {
  const fresh = freshOf(mail);
  // 2. Does it belong to a job we already have? Then it is never a second job (unless it is plainly a NEW shipment on an old thread).
  const ids = extractIds(`${mail.subject}\n${fresh.body}`); // the quoted history is not searched: an old job's numbers would link the wrong job
  const links = await findJobLinks(tx, from, chain, ids, extractIds(fresh.body));
  if (links.length) return handleLinked(tx, links, mail, fresh, mailHash, from ?? '', ctx);
  if (!forwardedBy && (REF.test(mail.subject) || chain.length)) {
    // It continues a conversation, or names a job reference, that we do not know: not a new enquiry, but not for the bin either.
    const noise = noiseReason(readable(fresh));
    if (noise) return { kind: 'ignored', reason: noise };
    const docs = documentNames(mail.attachmentNames);
    const forward = isForwardSubject(mail.subject);
    // The conversation may be one WE already hold: an earlier mail of it is waiting in this very list. Say so, instead of "a conversation we do not know".
    const waiting = chain.length ? (await tx.query(`SELECT subject FROM inbound_triage WHERE status = 'open' AND mail_hash = ANY($1) ORDER BY created_at DESC LIMIT 1`, [chain])).rows[0] as { subject: string | null } | undefined : undefined;
    const names = docs.slice(0, 3).join(', ');
    let cause = 'unknown_thread';
    let why = `A mail from ${from ?? 'an unknown sender'} continues a conversation, or names a job reference, that this system does not recognise (${REF.test(mail.subject) ? `“${REF.exec(mail.subject)![0]}”` : 'a reply to a mail it did not send'}). A person should read it.`;
    if (waiting) {
      cause = 'follows_waiting';
      why = `This ${forward ? 'forwards' : 'answers'} “${waiting.subject ?? '(no subject)'}”, a mail from ${from ?? 'the same sender'} that is already waiting for a person in this list${docs.length ? `, and carries ${docs.length} document${docs.length === 1 ? '' : 's'} (${names})` : ''}. It was not read as a new request: decide it together with that mail.`;
    } else if (docs.length) {
      cause = 'documents';
      why = `A mail from ${from ?? 'an unknown sender'} has ${docs.length} document${docs.length === 1 ? '' : 's'} attached (${names}) and no request in its text, on a conversation this system does not know. It looks like documents for a shipment. A person decides which job they belong to.`;
    }
    return { kind: 'triage', triageId: await createTriage(tx, { kind: 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: why, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), cause } }), why };
  }

  // 3. A fresh enquiry? Only into a mailbox that belongs to Sales (or an Owner / Manager), and only when addressed to it.
  const owner = (await tx.query(`SELECT u.role, u.department, d.functions FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.id = $1 AND u.status = 'active'`, [ctx.mailbox.userId])).rows[0];
  if (!owner || !((owner.functions ?? [owner.department]).includes('sales') || ['owner', 'manager'].includes(owner.role))) return { kind: 'ignored', reason: 'this mailbox does not belong to Sales: customer enquiries are read only in a Sales, Owner or Manager mailbox' };
  // A thread between other people that merely COPIES this mailbox is not an enquiry to us. (Mail to a shared alias that delivers here has the alias in To, not us: that is fine.)
  const me = ctx.mailbox.address.toLowerCase();
  if (!forwardedBy && (mail.cc ?? []).some((a) => a.toLowerCase() === me) && !mail.to.some((a) => a.toLowerCase() === me)) {
    // Only copied. A thread between other people is noise; a mail that reads like an enquiry is not dropped just because of where we are in the header.
    const noise = noiseReason(readable(fresh));
    if (noise || !looksLikeEnquiry({ from, subject: mail.subject, body: fresh.body })) return { kind: 'ignored', reason: noise ?? 'this mailbox is only copied (Cc), and it does not read like an enquiry' };
    const why = `This mailbox is only copied (Cc) on a mail from ${from} that reads like an enquiry. A person decides whether it is for us.`;
    return { kind: 'triage', triageId: await createTriage(tx, { kind: 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: why, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), cause: 'cc_only' } }), why };
  }
  const ectx = await enquiryContext(tx, ctx);
  const failuresBefore = ctx.reader?.failures ?? 0;
  const enquiry = await readEnquiry(readable(fresh), ectx);
  if (enquiry) return openEnquiry(tx, sourceOf(mail, mailHash, from, ctx.mailbox.address), enquiry, ctx, null, forwardedBy);

  // Nothing the rules could read. With a language model its "not an enquiry" stands; without one (Arabic, say) this could be a real enquiry that would
  // otherwise vanish, so a person looks at it. A staff forward always lands in front of a person.
  // The model's "not an enquiry" stands only when the model actually answered. A call that FAILED is not an opinion: the mail is judged as if there were no model.
  const modelAnswered = !!ctx.reader && (ctx.reader.failures ?? 0) === failuresBefore;
  const why = forwardedBy ? `Forwarded by ${forwardedBy}, but it could not be read as an enquiry.` : modelAnswered ? null : mightBeEnquiry(readable(fresh), ectx.ports);
  if (!why) {
    const docs = documentNames(mail.attachmentNames);
    if (docs.length && !noiseReason(readable(fresh))) {
      // Documents with no request in the text (a rate sheet, an enquiry form): a person looks, the files are not lost.
      const w = `A mail from ${from} has ${docs.length} document${docs.length === 1 ? '' : 's'} attached (${docs.slice(0, 3).join(', ')}) and no request in its text. It looks like documents for a shipment (or an enquiry form). A person decides which job they belong to, or whether it is a new one.`;
      return { kind: 'triage', triageId: await createTriage(tx, { kind: 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: w, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), cause: 'documents' } }), why: w };
    }
    return { kind: 'ignored', reason: noiseReason(readable(fresh)) ?? (modelAnswered ? 'the reader judged it is not an enquiry or any other request to us' : 'no request for a price recognised (no enquiry words, and no place and cargo)') };
  }
  const id = await createTriage(tx, { kind: forwardedBy ? 'forwarded' : 'unreadable', mailHash, from, subject: mail.subject, receivedAt: mail.date, reason: why, data: { from_name: mail.fromName ?? null, uuid: mailUuid(mail), forwarded_by: forwardedBy, cause: forwardedBy ? 'forwarded_unreadable' : /script|Arabic/.test(why) ? 'language' : 'maybe_enquiry' } });
  return { kind: 'triage', triageId: id, why };
}

/** What a mail needs to become a job later: who it is from, its subject, a stable id (never its text). */
interface MailSource { uuid: string; hash: string; subject: string; from: string | null; fromName?: string | null; unverified?: boolean; note?: string | null; where?: MailWhere }
/** Where the enquiry lives, kept on the job so "Show the original mail" can fetch it from the mailbox later (its address and ids, never its text). */
export interface MailWhere { message_id?: string | null; mailbox_id?: string | null; provider_id?: string | null; mailbox?: string | null; received_at?: string | null }
const sourceOf = (mail: MailText, hash: string, from: string | null, mailbox?: string): MailSource => ({
  uuid: mailUuid(mail), hash, subject: mail.subject, from, fromName: mail.fromName, unverified: mail.senderUnverified, note: mail.senderNote,
  where: { message_id: mail.messageId, mailbox_id: mail.origin?.mailboxId ?? null, provider_id: mail.origin?.providerId ?? null, mailbox: mailbox ?? null, received_at: mail.date ? mail.date.toISOString() : null },
});

/**
 * A salesperson forwarding a mail to the Sales mailbox. The original sender, subject and text are taken from inside the forward, and the mail is
 * handled as the CUSTOMER's, flagged as unverified (the forward hides whether it was genuine). When the original cannot be read it goes to a person.
 */
async function handleStaffForward(tx: Tx, mail: MailText, mailHash: string, staff: string, ctx: InboundContext): Promise<InboundOutcome> {
  const fwd = parseForward(mail.body);
  const original: MailText = fwd
    ? { ...mail, from: fwd.from, fromName: fwd.fromName, subject: fwd.subject ?? mail.subject.replace(FORWARD_PREFIX, ''), body: fwd.body || mail.body, inReplyTo: [], references: [] }
    // No header block (a forward from WhatsApp, or pasted text): the forwarder's text is all there is, and the customer is not known.
    : { ...mail, from: null, fromName: null, subject: mail.subject.replace(FORWARD_PREFIX, ''), inReplyTo: [], references: [] };
  const me = ctx.mailbox.address.toLowerCase();
  if (original.from && (original.from === me || original.from === staff || (await senderKind(tx, original.from)))) return { kind: 'ignored', reason: 'a forward of our own mail or of a freight partner’s mail, passed along' };
  original.senderUnverified = true;
  original.senderNote = `it was forwarded by ${staff}, so the customer's address could not be checked`;
  return customerMail(tx, original, mailHash, original.from, [], ctx, staff);
}

/** A new job from an enquiry. `related` is the old job whose thread it arrived on, when it did; `forwardedBy` the colleague who passed it on. */
async function openEnquiry(tx: Tx, src: MailSource, enquiry: ReadEnquiry, ctx: InboundContext, related: JobRow | null, forwardedBy: string | null = null): Promise<InboundOutcome> {
  const { confidence, read_by, ambiguities, assumptions, customer_ref, extra: _extra, ids: quoted, flags = [], urgency, ...fields } = enquiry;
  let job: JobRow;
  try {
    job = await createJob(tx, AUTOMATION, {
      ...fields,
      details: { from: src.from, subject: src.subject.slice(0, 200), ...(urgency ? { urgency } : {}), ...(src.where ? { mail_where: src.where } : {}), read_by, confidence, ids: quoted, customer_ref, open_questions: { ambiguities, assumptions }, ...(flags.length ? { flags } : {}), ...(related ? { related_job: related.reference } : {}), ...(forwardedBy ? { forwarded_by: forwardedBy } : {}) },
    }, { source: 'email', sourceMailId: src.uuid, now: ctx.now });
  } catch (e) {
    if (e instanceof WorkflowError && e.code === 'conflict') return { kind: 'ignored', reason: 'already handled: this mail already made its job' };
    throw e;
  }
  await recordMail(tx, job.id, src.hash, 'enquiry', 'new_enquiry', src.from, related ? 'new shipment on an old thread' : forwardedBy ? 'forwarded by staff' : 'new enquiry');
  // What a person must look at before any rate request goes out. Said on the job; nothing is done about it by itself.
  for (const f of flags) await addEvent(tx, job.id, { department: 'sales', kind: 'enquiry.check', actor: AUTOMATION.label, summary: `CHECK BEFORE YOU SEND: ${f}` });
  if (related) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'enquiry.on_old_thread', actor: AUTOMATION.label, summary: `This enquiry arrived on the conversation of ${related.reference}, but it asks for a new shipment, so it is a new job. ${related.reference} was not changed.` });
    await addEvent(tx, related.id, { department: related.current_department, kind: 'enquiry.on_old_thread', actor: AUTOMATION.label, summary: `A new enquiry arrived on this job's conversation and was opened as ${job.reference}. Nothing on this job was changed.` });
  }
  if (forwardedBy) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'inbound.forwarded', actor: AUTOMATION.label, summary: `Opened from a mail forwarded by ${forwardedBy}. The customer (${src.from ?? 'address not found in the forward'}) was read from the forwarded message: check the address before you send anything to them.` });
  } else if (src.unverified) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'inbound.sender_unverified', actor: AUTOMATION.label, summary: `Check the sender before you send anything to ${src.from ?? 'them'}: ${src.note ?? 'the sender could not be verified'}.` });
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

const CHANGE_CUE = /\b(chang(?:e|ed|ing)|amend(?:ed|ment)?|revis(?:e|ed)|correct(?:ion|ed)?|instead of|rather than|not .{1,30} but|switch(?:ed)? (?:to|the)|move(?:d)? (?:it )?to|update(?:d)? (?:the )?(?:destination|port|route|pod|pol))\b|تغيير|تعديل|بدلاً من/i;
const NEW_CUE = /\b(new (?:order|shipment|enquiry|inquiry|booking|job|consignment)|another (?:order|shipment|container|consignment)|(?:a )?second (?:order|shipment)|additional (?:order|shipment)|separate (?:order|shipment)|one more (?:shipment|order)|also (?:need|require|want|looking for) (?:a )?(?:quote|quotation|rates?)|next (?:shipment|order))\b|شحنة جديدة|طلب جديد|شحنة أخرى/i;
const same = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/**
 * "Change the discharge port to Jebel Ali" and "please also quote Busan to Jebel Ali" can both state a route, and they are not the same thing.
 * A mail on a job's thread that reads as a whole enquiry is judged by what it SAYS about itself, never by the route alone:
 *   - it says it is new ("new order", "another shipment") and not a change      -> a NEW shipment
 *   - it says it is a change ("change", "instead of", "amend") and not new       -> a change to THIS job (even a full route, even on a booked job)
 *   - neither word, or both: the same route is a change; a different route with different goods is new; a different route with the same or no
 *     goods named could be either (a reroute, or a second shipment): a PERSON decides, nothing is guessed.
 * A closed job cannot be changed, so a full enquiry on its thread is new unless it says it is a change.
 */
export function newOrChange(job: JobRow, text: string, e: ReadEnquiry): 'new' | 'change' | 'unclear' {
  const change = CHANGE_CUE.test(text);
  const fresh = NEW_CUE.test(text);
  if (fresh && !change) return 'new';
  if (change && !fresh) return job.status === 'open' ? 'change' : 'new';
  const routeDiffers = !same(e.origin_country, job.origin_country) || !same(e.destination_country, job.destination_country);
  if (!routeDiffers) return job.status === 'open' ? 'change' : 'new';
  if (job.status !== 'open') return 'new';
  const cargoDiffers = !!(e.commodity && job.commodity && !same(e.commodity, job.commodity));
  if (cargoDiffers) return 'new';
  return 'unclear';
}

/**
 * A mail that belongs to a job we already have. Only the customer (or a colleague at their company, on a verified mail) can change anything;
 * anyone else, an unverified sender, or a mail that names several jobs is put in front of a person with the reason and nothing is touched.
 * A mail may do several things at once; every intent is acted on.
 */
/** The message of ours that the customer answered. It adds context to the mail; it never decides what the mail is. */
interface Answered { id: string; kind: string; status?: string; partner_name: string | null }

async function handleLinked(tx: Tx, links: JobLink[], mail: MailText, fresh: MailText, mailHash: string, from: string, ctx: InboundContext, answered?: Answered, forced = false): Promise<InboundOutcome> {
  const top = links[0]!;
  const text = `${readable(fresh).subject}\n${readable(fresh).body}`;
  /** A request to change something on a job that has left Sales goes to the people who hold it, whoever sent it and whether or not it could be verified. */
  const routeLate = async (job: JobRow, verified: boolean, note: string | null, parsed: Record<string, unknown> = {}): Promise<string | null> => {
    if (job.current_department === 'sales' || job.status !== 'open' || !looksLikeLateChange(text)) return null;
    const cancel = classifyByRulesKinds(readable(fresh)).includes('cancellation');
    const r = await createLateRequest(tx, job, { mailHash, kind: cancel ? 'cancellation' : 'change', from, subject: mail.subject, receivedAt: mail.date, text: readable(fresh).body, parsed, verified, verifyNote: note }, ctx.now);
    return r.created ? `routed to ${job.current_department}${verified ? '' : ' (sender not verified)'}` : null;
  };
  const flag = async (detail: string, verified = false, note: string | null = detail): Promise<InboundOutcome> => {
    for (const l of links.slice(0, 3)) await addEvent(tx, l.job.id, { department: l.job.current_department, kind: 'inbound.needs_review', actor: AUTOMATION.label, summary: detail });
    const routed: string[] = [];
    for (const l of links.slice(0, 3)) { const r = await routeLate(l.job, verified, note); if (r) routed.push(r); }
    await recordMail(tx, top.job.id, mailHash, 'follow_up', 'needs_review', from, top.via);
    return { kind: 'linked', jobId: top.job.id, as: 'needs_review', detail: `${detail}${routed.length ? ` (${routed.join('; ')})` : ''}` };
  };
  if (new Set(links.map((l) => l.job.id)).size > 1 && links.every((l) => l.via === top.via)) {
    return flag(`An email from ${from} could belong to several jobs (${links.slice(0, 4).map((l) => l.job.reference).join(', ')}). Nothing was changed. Please read it and deal with it on the right job.`, true, null);
  }
  const quoted = top.via === 'thread' ? 'it continues a conversation we have' : `it quotes ${top.matched}`;
  if (!forced && !top.sameParty) {
    return flag(`An email from ${from} mentions this job (${quoted}), but ${from} is not the customer on file${top.job.customer_email ? ` (${top.job.customer_email})` : ''}. Nothing was changed. Please read it.`, false, `${from} is not the customer on file`);
  }
  if (!forced && mail.senderUnverified) {
    return flag(`An email that looks like it is from the customer (${from}) mentions this job, but the sender could not be verified: ${mail.senderNote ?? 'authentication failed'}. Nothing was changed. Check with the customer before acting on it.`, false, mail.senderNote ?? 'authentication failed');
  }
  const job = top.job;
  const dept = job.current_department;
  const ectx = await enquiryContext(tx, ctx);

  // A whole enquiry on a job's thread is either a NEW shipment or a CHANGE to this job (a reroute states a route too): told apart by what it says,
  // and a person decides when it is unclear.
  const asEnquiry = await readEnquiry(readable(fresh), ectx);
  if (asEnquiry && asEnquiry.origin_country && asEnquiry.destination_country) {
    const verdict = newOrChange(job, `${readable(fresh).subject}\n${readable(fresh).body}`, asEnquiry);
    if (verdict === 'new' && !forced) {
      const out = await openEnquiry(tx, sourceOf(mail, mailHash, from, ctx.mailbox.address), asEnquiry, ctx, job);
      if (out.kind === 'enquiry') return { kind: 'linked', jobId: out.jobId, as: 'other', detail: `new job ${out.reference} opened (it asks for a new shipment)` };
      return out;
    }
    if (verdict === 'unclear' && !forced) {
      const id = await createTriage(tx, {
        kind: 'new_or_change', mailHash, from, subject: mail.subject, receivedAt: mail.date, jobId: job.id,
        reason: `A mail from ${from} on the conversation of ${job.reference} states the route ${asEnquiry.origin_port ?? asEnquiry.origin_country} → ${asEnquiry.destination_port ?? asEnquiry.destination_country}, which differs from the job's. It could be a change of route or a second shipment.`,
        data: { enquiry: asEnquiry, from_name: mail.fromName ?? null, uuid: mailUuid(mail), via: top.via },
      });
      return { kind: 'triage', triageId: id, why: 'new shipment or change of route: a person decides' };
    }
    // 'change': carried on below as an amendment.
  }

  const { result: intents, calls: intentCalls } = await withAiTrace(() => classifyInbound(readable(fresh), ctx.reader));
  // the AI decision trail: what the mail was taken to be doing (an amendment, a cancellation, a question, documents), by the model when one is set up, else by the rules
  await recordSuggestion(tx, { kind: 'reply_classification', subjectType: 'mail', subjectId: mailHash, jobId: job.id, source: intents.by === 'rules' ? 'rules' : 'model', calls: intents.by === 'rules' ? [] : intentCalls, promptVersion: intents.by === 'rules' ? 'inbound-rules-1' : undefined, model: intents.by === 'rules' ? null : undefined, inputRefs: { mail_hash: mailHash, job_id: job.id, subject: 'the mail (not copied here)' }, output: { kinds: intents.kinds, reason: intents.reason }, certainty: intents.by === 'rules' ? 'fixed phrases' : 'model read' });
  const details: string[] = [];
  let proposed = false;
  // What the message answered adds context: a reply to the quotation is read for accept / decline / question, a reply to our questions is applied, and so on.
  // Whatever ELSE the mail says (a change, a cancellation, a question, documents) is classified and acted on as for any mail.
  const consumed = new Set<InboundKind>();
  let legacy: InboundOutcome | null = null;
  let answeredFields = false;
  if (answered) {
    const body = readable(fresh).body;
    const explicitAsk = /\b(when|where|status|eta|etd|sail|sailing|track|update on|how long)\b/i.test(body);
    if (answered.kind === 'customer_quote') {
      const { result: rr, calls: replyCalls } = await withAiTrace(() => readReply(readable(fresh), ctx.reader));
      await recordSuggestion(tx, { kind: 'reply_classification', subjectType: 'job_reply', subjectId: job.id, jobId: job.id, source: ctx.reader && replyCalls.length ? 'model' : 'rules', calls: replyCalls, promptVersion: ctx.reader && replyCalls.length ? undefined : 'reply-rules-1', model: ctx.reader && replyCalls.length ? undefined : null, inputRefs: { mail_hash: mailHash, job_id: job.id }, output: { reply: rr }, certainty: rr ? 'read' : 'no answer to the quotation' });
      const blockers = intents.kinds.filter((k) => k === 'amendment' || k === 'cancellation');
      if (rr === 'accepted' && !blockers.length && dept === 'sales' && job.status === 'open') { await acceptCustomerQuote(tx, AUTOMATION, job.id, 'email'); await decideSuggestion(tx, { kind: 'reply_classification', subjectType: 'job_reply', subjectId: job.id, decision: 'accepted', by: 'system:auto-apply', output: { applied: 'quotation accepted' } }); details.push('quotation accepted'); }
      else if (rr === 'declined' && dept === 'sales' && job.status === 'open') { await rejectCustomerQuote(tx, AUTOMATION, job.id); details.push('quotation declined'); consumed.add('cancellation'); }
      else {
        await addEvent(tx, job.id, { department: 'sales', kind: 'quote.reply', actor: AUTOMATION.label, summary: rr === 'accepted' ? 'The customer says yes to the quotation but also asks for something else (shown on this job). A person confirms before it is booked.' : rr === 'question' ? 'The customer replied with a question or asked for a better price. Please read their email.' : 'The customer replied. Please read their email.' });
        details.push('reply to the quotation needs a person');
      }
      if (rr) { consumed.add('status_question'); if (explicitAsk) consumed.delete('status_question'); }
      legacy = { kind: 'customer_reply', jobId: job.id, reply: rr };
    } else if (answered.kind === 'enquiry_clarification') {
      if (dept !== 'sales' || job.status !== 'open') {
        await addEvent(tx, job.id, { department: dept, kind: 'enquiry.reply_late', actor: AUTOMATION.label, summary: 'The customer answered our questions after the job had moved on. Please read their email.' });
        details.push('late answers noted');
        legacy = { kind: 'booking_reply', jobId: job.id };
      } else {
        const r = await applyAnswers(tx, job.id, mail, ectx, ctx.now);
        answeredFields = r.set.length > 0;
        if (answeredFields && !explicitAsk) consumed.add('status_question');
        details.push(`answers applied: ${r.set.join(', ') || 'none'}`);
        legacy = { kind: 'answers', jobId: job.id, ...r };
      }
    } else {
      const noted: Record<string, [string, string]> = {
        status_update: [dept, 'The customer replied to our status update. Please read their email.'],
        delivery_request: ['transport', 'The customer replied to the request for delivery details. Enter them on the job and the hauliers are asked for prices.'],
        invoice: ['accounts', 'The customer replied to the invoice. Please read their email.'],
        payment_reminder: ['accounts', 'The customer replied to the payment reminder. Please read their email.'],
        document_request: ['documentation', 'The customer replied to the request for documents. Anything attached is filed on the shipment and read.'],
        arrival_notice: ['operations', 'The customer replied to the arrival notice. Please read their email.'],
        late_fee_notice: [dept, 'The customer replied to the amendment fee notice. Please read their email: it says whether they accept the fee.'],
      };
      const [d, summary] = noted[answered.kind] ?? [dept, `The customer replied to our ${answered.kind.replace(/_/g, ' ')}. Please read their email.`];
      await addEvent(tx, job.id, { department: d as never, kind: `${answered.kind}.reply`, actor: AUTOMATION.label, summary });
      details.push(`noted: reply to our ${answered.kind.replace(/_/g, ' ')}`);
      legacy = { kind: 'booking_reply', jobId: job.id };
    }
  }
  if (intents.kinds.includes('cancellation') && !consumed.has('cancellation')) {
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
  if (wantsChange || (textual && !intents.kinds.includes('cancellation') && !answeredFields && !answered)) {
    const note = top.via === 'identifier' && top.idKind && top.idKind !== 'container' ? ` Linked by ${top.idKind === 'bl' ? 'B/L' : 'booking'} number ${top.matched}, which has no check digit: make sure it is the right job.` : '';
    const r = await proposeAmendment(tx, job, mail, ectx, mailHash, from, wantsChange ? intents.reason : 'states different details', ctx.now, note, !wantsChange);
    if (r === 'proposed') { proposed = true; details.push('changes proposed'); } else if (wantsChange) details.push('nothing differs');
  }
  if (intents.kinds.includes('status_question') && !consumed.has('status_question')) {
    // A reply is drafted where someone can send it: Sales, and the shipment-file team. Later stages are told to answer by hand.
    if (['sales', 'documentation', 'operations'].includes(dept)) {
      const made = await draftStatusReply(tx, job);
      await addEvent(tx, job.id, { department: dept, kind: 'customer.status_question', actor: AUTOMATION.label, summary: made ? `The customer asks where things stand${proposed ? ' (and asks for a change, shown above)' : ''}. A reply is drafted from the job’s current step; add what they asked about specifically, then review and send it.` : 'The customer asks where things stand again. A reply is already drafted and waiting for you to send.' });
    } else {
      await addEvent(tx, job.id, { department: dept, kind: 'customer.status_question', actor: AUTOMATION.label, summary: 'The customer asks where things stand. Please answer them directly.' });
    }
    details.push('status reply drafted');
  }
  if (!details.length && !answered) {
    await addEvent(tx, job.id, { department: dept, kind: 'customer.wrote', actor: AUTOMATION.label, summary: 'The customer wrote about this job. No change, question or documents were recognised: please read their email.' });
  }
  // Past Sales, ANY request to change something is handed to the people who hold the job (broad on purpose), whatever the field and whether or not it could be read.
  if (dept !== 'sales' && job.status === 'open' && (intents.kinds.includes('amendment') || intents.kinds.includes('cancellation') || proposed || looksLikeLateChange(text))) {
    const pa = pendingAmendment(jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [job.id])).rows[0] as JobRow));
    const r = await routeLate(job, true, null, pa ? { changes: pa.changes } : {});
    if (r) details.push(r);
  }
  const final: InboundKind = proposed && intents.kind === 'other' ? 'amendment' : intents.kind;
  await recordMail(tx, job.id, mailHash, 'follow_up', [...new Set([final, ...intents.kinds])].join('+'), from, top.via);
  // A reply that said nothing beyond what it answered keeps the outcome it always had.
  const beyond = intents.kinds.filter((k) => k !== 'other' && !consumed.has(k));
  if (legacy && !beyond.length && !proposed) return legacy;
  const also = intents.kinds.filter((k) => k !== final);
  return { kind: 'linked', jobId: job.id, as: final, detail: details.join('; ') || 'nothing recognised', ...(also.length ? { also } : {}) };
}

/** A customer (or anyone who is not a partner) answered one of our messages. It is classified like any other mail; the message only adds context. */
async function handleCustomerReply(tx: Tx, msg: Answered & { job_id: string }, mail: MailText, mailHash: string, from: string, ctx: InboundContext): Promise<InboundOutcome> {
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [msg.job_id])).rows[0] as JobRow | undefined;
  if (!found) return { kind: 'ignored', reason: 'the job this reply belongs to no longer exists' };
  const job = jobRow(found);
  await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
  const link: JobLink = { job, via: 'thread', matched: 'the conversation', sameParty: sameParty(from, job.customer_email) };
  return handleLinked(tx, [link], mail, freshOf(mail), mailHash, from, ctx, msg);
}

async function handleReply(
  tx: Tx, msg: { id: string; job_id: string; kind: string; status?: string; partner_id: string | null; partner_name: string | null }, mail: MailText, mailHash: string, from: string, ctx: InboundContext,
): Promise<InboundOutcome> {
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [msg.job_id])).rows[0] as JobRow | undefined;
  if (!found) return { kind: 'ignored', reason: 'the job this reply belongs to no longer exists' };
  const job = jobRow(found);
  // Later mail in this conversation (the customer writing again on the same thread) finds its job through this.
  await recordMail(tx, job.id, mailHash, 'reply', msg.kind, from, 'reply to ours');
  // The sender check applies to a partner's reply too: a forged "quote" must not enter the comparison, and a forged "carrier answer" must not look like one.
  const unverified = mail.senderUnverified ? `the sender could not be verified (${mail.senderNote ?? 'authentication failed'})` : null;
  const markReplied = () => tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
  if (msg.kind === 'rfq' && msg.status === 'superseded') {
    // They answered the request we have since replaced: the price is for the OLD details, so it takes no part in any comparison.
    await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
    await addEvent(tx, job.id, { department: 'sales', kind: 'sourcing.reply_stale', actor: AUTOMATION.label, summary: `${msg.partner_name ?? 'A partner'} answered our earlier request, which was replaced because the details changed. Their price is for the old details and is not used; they are being asked again.` });
    return { kind: 'partner_reply', jobId: job.id, result: 'stale', compared: false };
  }
  if ((msg.kind === 'rfq' || msg.kind === 'truck_request' || msg.kind === 'quote_followup') && msg.partner_id) {
    // A reply to our follow-up belongs where the conversation started: a haulier's (Transport) or a freight partner's (Sales).
    const haulage = msg.kind === 'truck_request' || (msg.kind === 'quote_followup' && isHaulageFollowup(msg, (await tx.query(`SELECT kind, partner_id FROM job_message WHERE job_id = $1 AND partner_id = $2`, [job.id, msg.partner_id])).rows));
    const keep = async (outcome: 'quote' | 'declined' | 'unread' | 'options', options: unknown[] = []) => {
      const replyId = await recordIncomingPartnerReply(tx, job, { partnerId: msg.partner_id!, messageId: msg.id, purpose: haulage ? 'haulage' : 'freight', mailHash, from, subject: mail.subject, receivedAt: mail.date, body: mail.body, attachments: mail.attachmentNames ?? [], outcome, options });
      if (replyId && ctx.files && mail.attachmentFiles) {
        const r = await storeReplyAttachments(tx, ctx.files, job, replyId, mail.attachmentFiles());
        if (r.refused.length) await addEvent(tx, job.id, { department: haulage ? 'transport' : 'sales', kind: 'sourcing.attachment_refused', actor: AUTOMATION.label, summary: `${msg.partner_name ?? 'The partner'} attached ${r.refused.map((x) => `${x.filename} (${x.why})`).join(', ')}: not kept. Open the original email if you need it.` });
      }
    };
    const dept = haulage ? 'transport' : 'sales';
    if (unverified) {
      await addEvent(tx, job.id, { department: dept, kind: 'sourcing.reply_unverified', actor: AUTOMATION.label, summary: `${msg.partner_name} replied, but ${unverified}: the price was NOT read. Open it under “Received ${haulage ? 'haulage prices' : 'quotes'}”, check with the partner, and enter the price by hand.` });
      await markReplied();
      await keep('unread');
      return { kind: 'partner_reply', jobId: job.id, result: 'unreadable', compared: false };
    }
    // A partner often sends the rate as a sheet: read the attachment too, for the container type we asked about.
    const attachments = await mail.attachmentsText?.().catch(() => '') ?? '';
    const { read } = await readPartnerQuote({ subject: mail.subject, body: mail.body, attachments }, { reader: ctx.quoteReader ?? ctx.reader, today: ctx.now, hint: { purpose: haulage ? 'haulage' : 'freight', container_type: haulage ? null : job.container_type, mode: haulage ? null : job.mode, volume_cbm: haulage || job.volume_cbm == null ? null : Number(job.volume_cbm), weight_kg: haulage || job.weight_kg == null ? null : Number(job.weight_kg), incoterm: job.incoterm } });
    if (!read) {
      await addEvent(tx, job.id, { department: dept, kind: 'sourcing.reply_unread', actor: AUTOMATION.label, summary: `${msg.partner_name} replied, but no price could be read from it. Open it under “Received quotes” to read it, enter the price by hand, or reply to them.` });
      await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
      await keep('unread');
      return { kind: 'partner_reply', jobId: job.id, result: 'unreadable', compared: false };
    }
    if (read.kind === 'options') {
      // Several priced options: none is taken and nothing is suggested. A person opens the reply and chooses.
      const unit = (o: { unit: string; unit_said?: string }) => (o.unit_said ? `per ${o.unit_said}` : o.unit === 'per_cbm' ? 'per cbm' : o.unit === 'per_container' ? 'per container' : 'in total');
      await addEvent(tx, job.id, { department: dept, kind: 'sourcing.reply_options', actor: AUTOMATION.label, summary: `${msg.partner_name} replied with ${read.options.length} priced option${read.options.length === 1 ? '' : 's'} (${read.options.map((o) => `${o.currency} ${o.unit_amount} ${unit(o)}${o.label ? ` — ${o.label.slice(0, 60)}` : ''}`).join('; ')}).${read.why ? ` ${read.why}` : ''} None was taken. Open it under “Received ${haulage ? 'haulage prices' : 'quotes'}” and choose one.` });
      await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
      await keep('options', read.options);
      return { kind: 'partner_reply', jobId: job.id, result: 'unreadable', compared: false };
    }
    const { allAnswered } = await recordPartnerReply(tx, job, { id: msg.id, partner_id: msg.partner_id, partner_name: msg.partner_name ?? 'A partner' }, read, mailHash, ctx.now, { purpose: haulage ? 'haulage' : 'freight' });
    await keep(read.kind === 'quote' ? 'quote' : 'declined');
    let compared = false;
    if (!haulage && allAnswered && job.current_department === 'sales' && job.stage === 'sourcing') { await closeSourcing(tx, AUTOMATION, job.id, 'all_answered', ctx.now); compared = true; }
    if (haulage && allAnswered && job.current_department === 'transport') { await closeHaulage(tx, TRANSPORT_AUTOMATION, job.id, 'all_answered', ctx.now).catch((e) => { if (!(e instanceof WorkflowError)) throw e; }); compared = true; }
    return { kind: 'partner_reply', jobId: job.id, result: read.kind === 'quote' ? 'quote' : 'declined', compared };
  }
  await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [msg.id, ctx.now, mailHash]);
  if (unverified) {
    await addEvent(tx, job.id, { department: job.current_department, kind: 'inbound.reply_unverified', actor: AUTOMATION.label, summary: `${msg.partner_name ?? 'A partner'} replied to our ${msg.kind.replace(/_/g, ' ')}, but ${unverified}: it was not read. Please check it with them before acting on it.` });
    return { kind: 'booking_reply', jobId: job.id };
  }
  if (msg.kind === 'amendment_request') {
    // The carrier's answer to a late change is READ (accepted / refused, the fee, the vessel) and put in front of the people who hold the job as a suggestion. Nothing is recorded from it.
    await noteCarrierReply(tx, job, from, msg.partner_name ?? 'The carrier', mail.body, ctx.now);
    return { kind: 'booking_reply', jobId: job.id };
  }
  if (msg.kind === 'truck_booking') {
    await addEvent(tx, job.id, { department: 'transport', kind: 'truck_booking.reply', actor: AUTOMATION.label, summary: `${msg.partner_name ?? 'The haulier'} replied to the truck booking. Please read their email.` });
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

// ── a person decides what to do with a mail the automation put in front of them ──

function whereOfTriage(t: { data: unknown; received_at?: Date | string | null }): MailWhere {
  const d = t.data as { message_id?: string; mailbox_id?: string; provider_id?: string | null };
  return { message_id: d.message_id ?? null, mailbox_id: d.mailbox_id ?? null, provider_id: d.provider_id ?? null, mailbox: null, received_at: t.received_at ? new Date(t.received_at).toISOString() : null };
}

/** The fields of an enquiry reading that can change a job (never the customer's own name or address). */
const jobFieldsOf = (e: Record<string, unknown>) => Object.fromEntries(Object.entries(e).filter(([k, v]) => v != null && (TRACKED_FIELDS as readonly string[]).includes(k)));
const TRACKED_FIELDS = ['mode', 'origin_country', 'origin_port', 'destination_country', 'destination_port', 'commodity', 'container_type', 'container_count', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'required_by'] as const;

/**
 * Sales's answer to a triage item. dismiss: not for us. make_job: a job from the sender, to fill in by hand (nothing of the mail's text is kept).
 * as_new / as_change (a mail on a job's thread that could be either): open a new job from what was read, or propose it as a change to the job.
 */
export async function resolveTriage(tx: Tx, actor: Actor, id: string, action: 'dismiss' | 'make_job' | 'as_new' | 'as_change', now = new Date()): Promise<{ jobId: string | null }> {
  const t = await loadOpenTriage(tx, actor, id);
  const data = t.data as Record<string, unknown>;
  if (action !== 'dismiss' && !(await mayOpenJobs(tx))) throw new WorkflowError('forbidden', 'Opening a job needs the Sales or Operations and Documentation module.');
  if (action === 'dismiss') { await closeTriage(tx, actor, id, 'dismissed'); return { jobId: null }; }
  if (action === 'make_job') {
    if (t.kind === 'new_or_change') throw new WorkflowError('invalid', 'Say whether it is a new shipment or a change.');
    const job = await createJob(tx, actor, { customer_email: t.from_addr, customer_name: (data.from_name as string | null) ?? undefined, details: { from: t.from_addr, subject: (t.subject ?? '').slice(0, 200), mail_where: whereOfTriage(t), from_triage: t.kind, ...(data.forwarded_by ? { forwarded_by: data.forwarded_by } : {}) } }, { source: 'email', sourceMailId: data.uuid as string, now });
    await recordMail(tx, job.id, t.mail_hash, 'enquiry', 'triaged', t.from_addr, 'a person made a job from it');
    await addEvent(tx, job.id, { department: 'sales', kind: 'inbound.from_triage', actor: actor.label, summary: `Opened by ${actor.label.replace(/^user:/, 'a person')} from a mail MARSA could not read (“${t.subject ?? ''}” from ${t.from_addr ?? 'an unknown sender'}). Fill in the details from the mail, then prepare the rate requests.` });
    await closeTriage(tx, actor, id, 'resolved', job.id);
    return { jobId: job.id };
  }
  if (t.kind !== 'new_or_change' || !t.job_id) throw new WorkflowError('invalid', 'This is not a question of new shipment or change.');
  const enquiry = data.enquiry as ReadEnquiry;
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [t.job_id])).rows[0] as JobRow);
  if (action === 'as_new') {
    const out = await openEnquiry(tx, { uuid: data.uuid as string, hash: t.mail_hash, subject: t.subject ?? '', from: t.from_addr, fromName: data.from_name as string | null, where: whereOfTriage(t) }, enquiry, { reader: null, now, mailbox: { address: '', userId: '' } }, job);
    const jobId = out.kind === 'enquiry' ? out.jobId : null;
    await closeTriage(tx, actor, id, 'resolved', jobId);
    return { jobId };
  }
  const r = await proposeFromRead(tx, job, { fields: jobFieldsOf(enquiry as unknown as Record<string, unknown>), extra: enquiry.extra ?? {}, ambiguities: enquiry.ambiguities ?? [], assumptions: enquiry.assumptions ?? [] }, t.mail_hash, t.from_addr ?? '', 'a person said it is a change', now);
  await recordMail(tx, job.id, t.mail_hash, 'follow_up', 'amendment', t.from_addr, 'a person said it is a change');
  await addEvent(tx, job.id, { department: job.current_department, kind: 'inbound.decided', actor: actor.label, summary: `A person decided the mail from ${t.from_addr ?? 'the customer'} is a change to this job, not a new shipment${r === 'no_change' ? ' (nothing in it differs from what we have)' : ': the changes are proposed below'}.` });
  await closeTriage(tx, actor, id, 'resolved', job.id);
  return { jobId: job.id };
}

const classifyByRulesKinds = (m: MailText): InboundKind[] => classifyByRules(m).kinds;

// ── merging a mail a person has read into a job that already exists ──

/**
 * A person says this mail belongs to an existing job. It is then treated EXACTLY as a mail from that job's customer: read against what the job
 * already holds (route, goods, dates, documents, where it is in the flow), so it is classified (change, documents, question, cancellation) and
 * acted on the same way: differences become proposed changes the job's people approve, documents are noted (and filed on the shipment by the
 * caller when there is one), a question gets a drafted reply. The person's decision stands in for the sender checks; nothing is sent.
 */
export async function mergeTriage(tx: Tx, actor: Actor, id: string, jobId: string, mail: MailText, ctx: InboundContext): Promise<{ jobId: string; reference: string; detail: string; shipmentId: string | null }> {
  const t = await loadOpenTriage(tx, actor, id);
  if (t.kind === 'new_or_change') throw new WorkflowError('invalid', 'Say whether it is a new shipment or a change.');
  if (hashId(inboundMailKey(mail)) !== String(t.mail_hash).trim()) throw new WorkflowError('invalid', 'The mail found in the mailbox is not the one in this list.');
  // Merging a mail into a job is working on that job: it must be one this person may see and work, and a job that is not theirs is simply not found (MARSA-SEC-002).
  const found = await lockJob(tx, actor, jobId).catch((e) => { throw e instanceof WorkflowError && e.code === 'not_found' ? new WorkflowError('not_found', 'That job was not found.') : e; });
  const job = jobRow(found);
  if (job.status !== 'open') throw new WorkflowError('invalid', `${job.reference} is closed: a mail cannot be merged into it. Make a new job instead.`);
  const trusted: MailText = { ...mail, senderUnverified: false, senderNote: null };
  const from = t.from_addr ?? mail.from ?? '';
  const link: JobLink = { job, via: 'person', matched: 'chosen by a person', sameParty: true };
  const out = await handleLinked(tx, [link], trusted, freshOf(trusted), t.mail_hash, from, ctx, undefined, true);
  const detail = out.kind === 'linked' ? out.detail : 'noted';
  await addEvent(tx, job.id, { department: job.current_department, kind: 'inbound.merged', actor: actor.label, summary: `${actor.label.replace(/^user:/, 'A person')} merged the mail “${t.subject ?? ''}” from ${from || 'an unknown sender'} into this job. What was done: ${detail}.` });
  await closeTriage(tx, actor, id, 'resolved', job.id);
  return { jobId: job.id, reference: job.reference, detail, shipmentId: job.shipment_id };
}

export interface JobSuggestion { job_id: string; reference: string; customer: string | null; route: string; department: string; stage: string; score: number; why: string[]; best: boolean }
export interface MergeTargets { suggestions: JobSuggestion[]; jobs: Array<{ job_id: string; reference: string; customer: string | null; route: string }>; by: 'rules' | 'model' }

const MERGE_SCHEMA = { type: 'object', properties: { job_id: { type: ['string', 'null'], description: 'The id of the one job this mail belongs to, copied exactly from the list, or null when none clearly does.' }, reason: { type: 'string', description: 'One sentence: what in the mail matches what the job already holds.' }, confidence: { type: 'string', enum: ['high', 'low'], description: 'high only when something specific ties the mail to this job (its reference, the customer\'s own reference, a number the job holds, the same route and goods). low when it rests on the sender alone or is a guess.' } }, required: ['job_id', 'reason', 'confidence'], additionalProperties: false };

/**
 * Which open job a mail a person is reading most likely belongs to, with the reasons. Rules score what can be proven (the conversation, a job
 * reference, the customer's own reference or a number we hold, the sender being the customer, the same ports or goods); when a model is set up it
 * then chooses among the best candidates with the whole job in front of it. A suggestion only: the person picks.
 */
export async function mergeTargets(tx: Tx, actor: Actor, id: string, mail: MailText | null, reader: JsonReader | null): Promise<MergeTargets> {
  const t = await loadOpenTriage(tx, actor, id);
  // Only jobs this person may see: the list goes to the screen and to the model (MARSA-SEC-002).
  const scope = jobScopeSql(actor, 'j', 1);
  const workable = DEPARTMENTS.filter((d) => mayWorkIn({ role: actor.role, functions: actor.functions }, d));   // a job handed on is visible but cannot be merged into: only offer what can be
  const rows = (await tx.query(
    `SELECT j.id, j.reference, j.customer_email, j.customer_name, j.origin_country, j.origin_port, j.destination_country, j.destination_port, j.commodity, j.mode, j.container_type, j.container_count, j.current_department, j.stage, j.shipment_id, j.details
       FROM job j WHERE j.status = 'open' AND ${scope.sql} AND j.current_department = ANY($${scope.params.length + 1}) ORDER BY j.updated_at DESC LIMIT 200`, [...scope.params, workable])).rows;
  const route = (r: Record<string, unknown>) => `${r.origin_port ?? r.origin_country ?? '?'} → ${r.destination_port ?? r.destination_country ?? '?'}`;
  const jobs = rows.map((r) => ({ job_id: r.id as string, reference: r.reference as string, customer: ((r.customer_name ?? r.customer_email) as string | null) ?? null, route: route(r) }));
  const from = (t.from_addr ?? mail?.from ?? '').toLowerCase();
  const names = mail?.attachmentNames ?? [];
  const text = `${t.subject ?? ''}\n${mail?.subject ?? ''}\n${names.join(' ')}\n${mail ? stripQuoted(mail.body) : ''}`;
  const lower = text.toLowerCase();
  const ids = extractIds(text);
  const ext = new Set([...ids.containers, ...ids.bookings, ...ids.bls]);
  const chain = mail ? [...new Set([...mail.inReplyTo, ...mail.references].map(hashId))] : [];
  const threadJobs = new Set<string>(chain.length ? (await tx.query(`SELECT job_id FROM job_mail WHERE message_id_hash = ANY($1)`, [chain])).rows.map((r) => r.job_id as string) : []);
  const scored: JobSuggestion[] = [];
  for (const r of rows) {
    const why: string[] = []; let score = 0;
    const d = (r.details ?? {}) as { ids?: string[]; customer_ref?: string | null };
    if (threadJobs.has(r.id)) { score += 8; why.push('it continues a conversation already on this job'); }
    if (ids.jobRefs.includes(String(r.reference).toUpperCase())) { score += 10; why.push(`it names ${r.reference}`); }
    const cref = d.customer_ref?.trim();
    if (cref && cref.length >= 3 && lower.includes(cref.toLowerCase())) { score += 7; why.push(`it quotes the customer's reference ${cref}`); }
    const shared = (d.ids ?? []).find((x) => ext.has(String(x).toUpperCase()));
    if (shared) { score += 6; why.push(`it quotes ${shared}, which the job holds`); }
    if (from && r.customer_email && String(r.customer_email).toLowerCase() === from) { score += 4; why.push('it is from the customer on this job'); }
    else if (from && sameParty(from, r.customer_email as string | null)) { score += 2; why.push('it is from the customer’s company'); }
    for (const [label, v] of [['origin', r.origin_port], ['destination', r.destination_port], ['goods', r.commodity]] as const) {
      const x = String(v ?? '').trim().toLowerCase();
      if (x.length >= 4 && lower.includes(x)) { score += 2; why.push(`it mentions the ${label} (${v})`); }
    }
    if (score > 0) scored.push({ job_id: r.id, reference: r.reference, customer: (r.customer_name ?? r.customer_email) ?? null, route: route(r), department: r.current_department, stage: r.stage, score, why, best: false });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 5);
  let by: MergeTargets['by'] = 'rules';
  if (reader && top.length) {
    const brief = top.map((s) => { const r = rows.find((x) => x.id === s.job_id)!; return `id: ${s.job_id}\n${s.reference} · ${s.customer ?? 'customer unknown'} · ${s.route} · ${[r.mode, r.container_count ? `${r.container_count}x${r.container_type ?? ''}` : null, r.commodity].filter(Boolean).join(' · ')} · now: ${s.department} / ${s.stage}${r.shipment_id ? ' · shipment file open' : ''}\nmatches found: ${s.why.join('; ')}`; }).join('\n\n');
    const raw = await reader.readJson({
      name: 'merge_target', schema: MERGE_SCHEMA,
      text: `MAIL\nFrom: ${from}\nSubject: ${t.subject ?? ''}\nAttachments: ${names.join(', ') || 'none'}\n\n${mail ? stripQuoted(mail.body).slice(0, 3000) : '(the text of the mail could not be loaded)'}\n\nOPEN JOBS\n${brief}`,
      instructions: 'You help a freight forwarder file an incoming mail onto the job it belongs to. Choose the ONE job the mail is about, using what each job already holds. Never guess: if no job clearly fits, answer null.',
    }).catch(() => null) as { job_id?: string | null; reason?: string; confidence?: string } | null;
    const pick = top.find((s) => s.job_id === raw?.job_id);
    // The model's pick is a recommendation only when it is sure; a hedged pick keeps its reason (so the person sees the doubt) but is not marked best.
    if (pick && raw?.confidence === 'high') { pick.best = true; by = 'model'; }
    if (pick && raw?.reason) pick.why.unshift(raw.reason.slice(0, 240));
    if (raw) by = 'model';
  }
  if (by === 'rules' && !top.some((s) => s.best) && top[0] && top[0].score >= 6 && (!top[1] || top[0].score - top[1].score >= 3)) top[0].best = true;
  return { suggestions: top, jobs, by };
}

/**
 * A carrier's status mail that could not be read into facts we can tie to a shipment (no container, B/L or booking number) is never dropped: it becomes an Inbox item
 * for a person, who reads it and enters the milestone by hand if it matters. Idempotent per mail (the same mail hash as the ledger's: a mail already in front of a person
 * is not made twice).
 */
export async function statusMailToInbox(db: Db, tenantId: string, mail: Pick<MailText, 'messageId' | 'from' | 'date' | 'subject' | 'body'>, why: string, origin: { mailboxId?: string | null; mailboxUserId?: string | null } = {}): Promise<string | null> {
  const hash = hashId(inboundMailKey(mail));
  return withTenant(db, tenantId, async (tx) => {
    const id = await createTriage(tx, { kind: 'inbox', mailHash: hash, from: mail.from?.toLowerCase() ?? null, subject: mail.subject, receivedAt: mail.date, reason: `A status mail we could not tie to a shipment: ${why}. A person reads it.` });
    if (id) await startItem(tx, id, { mailboxUserId: origin.mailboxUserId ?? null, mailboxId: origin.mailboxId ?? null, intent: null, priority: 'normal', body: null, summary: 'Status mail with no usable reference', route: 'operations' });
    return id;
  });
}
