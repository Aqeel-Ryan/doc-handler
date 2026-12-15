import { raiseCustomerLegReview } from './lanes.ts';
import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@spot/db';
import { addTimeline, AUTOMATION, audit, flagDuplicatesFor, loadPortResolver, recordReview, volumetricDivisor, type JsonReader } from '@spot/kernel';
import {
  classifyInside, classifyMail, KIND_WORDS, insideStanding, likelyDuplicate, assumptionNote, linkKeys, makeInsideCheck, matchCustomer, mightBeEnquiry, needsPerson, readEnquiry, readPlainRequest,
  readParties, refsInNewText, assemble, readContactEmail, mentionedNotUsed, newTextOf, type Facts, type ImageEnquiryRead, type ReadEnquiryImages, type AllotUser, type CustomerCandidate, type DupRfq, type EnquiryRead, type InboundMail, type ReadPlace, type TriageKind,
} from '../read/index.ts';
import { decideAssignment, type AllotResult, type AssignmentRule } from './assignment.ts';
import { upsertQuestionsDraft } from './drafts.ts';
import { answersColleagueQuestion, noteColleagueReply } from './colleague.ts';
import { createRfq, type CustomerEmailSource, type Mode, type NewLane, type Note, type NewRfq } from './rfq.ts';
import { deriveNames, type Derived, type NameSource } from './customer-name.ts';
import { storeMailParties } from './rfq-parties.ts';
import { markImageRead, saysOnlySeeAttached, storeImageParties } from './image-rfq.ts';
import { sortMail, type SortLookups, type SortResult, type SignCode } from '../sort/index.ts';
import { writeMailRef, type RefRole } from '../inbox/refs.ts';

/**
 * STEP 3b (decisions 13, 30, 32): every mail is SORTED FIRST, by rules, in memory, with reads only (sort/sort.ts). Ordinary mail ("none") is never written anywhere and never read by the model: this
 * function returns 'noise' for it and nothing else happens. A mail that belongs to an RFQ, or that has a sign of being one, goes on:
 * the ledger row is written FIRST (outcome "received") in its own transaction, so a crash never leaves such a mail with no trace; it is then processed in a second transaction.
 * The ledger row holds NO sender and NO subject (they come live from the provider): the hash of the provider's id, the provider id (to fetch it again), the time, the outcome, a short
 * reason, the intent and the RFQ. A mail with a sign that was not read as an RFQ becomes a "Possible RFQ": a triage_item row with the provider ref, a short rule code (kind) and the sign
 * codes, no sender, no subject, no text; the list shows the mark and a person decides ("Make an RFQ from it" or "Not for us"). A failure while processing is such a mark too, with the
 * reason processing_failed and one plain alert to the mailbox's person. The text of the mail is read in memory and never stored.
 */
export type InboundOutcome =
  | { outcome: 'rfq'; rfqId: string; reference: string; reason: string }
  | { outcome: 'handled'; rfqId: string | null; reason: string }
  | { outcome: 'person'; triageId: string; reason: string }
  | { outcome: 'noise'; reason: string }
  | { outcome: 'duplicate_mail'; reason: string };

/**
 * What a mail that belongs to an RFQ may do beyond being noted: the sourcing package registers a hook that stores a partner's reply and reads its quote.
 * Returns what to write in the ledger (a reason and an intent), or null when the mail is not for it. A hook that throws is rolled back to a savepoint, so the
 * mail is still noted ("handled") and a person is told; it never fails the whole intake.
 */
export type LinkedMailHook = (tx: Tx, mail: InboundMail, rfq: { id: string; reference: string; assignee_id: string | null }) => Promise<{ reason: string; intent: string } | null>;
/** Reads the text layer of a PDF, Word or Excel attachment (the worker supplies it). `scanned` = pages but no text: Round 8 reads those. */
export type AttachmentReader = (a: { filename: string; mime: string; bytes: Uint8Array }) => Promise<{ text: string; scanned: boolean }>;
/** `readImages`: reads a customer's enquiry that arrived as a scan or a photo (packages/vision supplies it; tests a fake). Absent: such a mail becomes a labelled card, as before. */
/**
 * Urgency and mood (decision 37 item 3): called ONCE per customer mail that is linked to an RFQ (`linkMail` below, the only place), with the mail's plain text as the provider gave it, the number of
 * customer mails already on the RFQ before this one, and the `rfq_mail_ref` id. The worker supplies it (apps/worker/src/mood.ts); this package imports nothing of the mood reader. It may fail or do nothing:
 * a failure is rolled back to a savepoint and never breaks the intake.
 */
export type MoodHook = (tx: Tx, input: { rfqId: string; mailRef: string; mailText: string; earlierCustomerMails: number }) => Promise<void>;
export interface InboundOptions { reader: JsonReader | null; now?: Date; onLinkedMail?: LinkedMailHook; readAttachment?: AttachmentReader; readImages?: ReadEnquiryImages; mood?: MoodHook }
const DOC_FILE = /\.(?:pdf|docx?|xlsx?|xlsm|csv|txt)$/i;
interface MailboxRow { id: string; kind: 'personal' | 'common'; user_id: string; address: string }

export const messageKey = (m: Pick<InboundMail, 'messageId' | 'mailboxId' | 'providerId'>) =>
  createHash('sha256').update((m.messageId ? `mid:${m.messageId.trim().replace(/^<|>$/g, '').toLowerCase()}` : `pid:${m.mailboxId}:${m.providerId}`)).digest('hex');

const cut = (s: string | null | undefined, n: number) => (s ?? '').slice(0, n);
const snakeToCamel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
/** The mode and equipment as one comparable string. Keys are sorted: Postgres does not keep the order a JSON object was written in. */
const equipmentKey = (mode: string | null, eq: Record<string, unknown>) => [mode, ...Object.entries(eq).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}${v}`)].filter(Boolean).join(' ');
export const camelEquipment = (e: Record<string, unknown>) => Object.fromEntries(Object.entries(e).map(([k, v]) => [snakeToCamel(k), v]));

/** How long a mail whose processing never finished is tried again when the mailbox hands it over again; after that the stale-ledger sweep makes it a card (the same 10 minutes). */
export const RETRY_MINUTES = 10;

/** The entry point the worker calls for each mail a mailbox read hands over. Idempotent: the same mail twice is the same ledger row. */
export async function handleInbound(db: Db, tenantId: string, mail: InboundMail, o: InboundOptions): Promise<InboundOutcome> {
  const now = o.now ?? new Date();
  const key = messageKey(mail);
  // 0. SORT FIRST (reads only). Ordinary mail leaves nothing behind: no ledger row, no card, no alert, no model call.
  const sorted = await withTenant(db, tenantId, (tx) => sortInbound(tx, mail));
  if (sorted.class === 'none') return { outcome: 'noise', reason: `ordinary mail (${sorted.rule}): nothing was kept` };
  // (Until 13 Dec 2026 a Possible RFQ was stored as codes only and not read: the owner's F2 rule, decisions 13 and 32. See the change below.)
  // A KNOWN PARTNER's mail that no RFQ holds and that looks like an answer (decision 41): "Partner reply, not linked": the same as a Possible RFQ, codes only, nothing read until a person links it
  // CHANGED by the owner, 13 Dec 2026: a Possible RFQ (a sign the rules cannot settle) is now READ like any other request mail; it becomes an RFQ only when the reading is sure, and stays a Possible RFQ (with the reason) when it is not.
  // a known partner's mail is never read as an RFQ (it stays "Partner replied" / Possible for a person)
  if (sorted.verdict === 'partner_reply' || (sorted.verdict === 'possible' && sorted.signs.includes('known_partner'))) return storePossible(db, tenantId, mail, key, sorted);
  // 1. the ledger row, first and on its own: no sender and no subject
  const ledgerId = await withTenant(db, tenantId, async (tx) => {
    const r = await tx.query(
      `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref) VALUES (app_current_tenant(), $1, $2, $3, $4)
       ON CONFLICT (tenant_id, mailbox_id, message_key) DO NOTHING RETURNING id`, [mail.mailboxId, key, mail.receivedAt, mail.providerId]);
    if (r.rows[0]) return r.rows[0].id as string;
    // The same mail again. An earlier try that never finished (the database failed before even the mark could be written, so the mailbox handed it over again) is
    // tried once more while it is young; after RETRY_MINUTES the stale-ledger sweep (sweep.ts) turns it into a Possible RFQ instead. Nothing is dropped.
    const stuck = await tx.query(
      `SELECT id FROM inbound_ledger WHERE mailbox_id = $1 AND message_key = $2 AND outcome = 'received' AND created_at > now() - make_interval(mins => $3)`, [mail.mailboxId, key, RETRY_MINUTES]);
    return (stuck.rows[0]?.id as string | undefined) ?? null;
  });
  if (!ledgerId) return { outcome: 'duplicate_mail', reason: 'This mail was already taken in.' };
  // 2. processing; a failure is never silent. The ledger row is locked first, so the same mail handed over twice at the same moment is processed once.
  try {
    return await withTenant(db, tenantId, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM inbound_ledger WHERE id = $1 AND outcome = 'received' FOR UPDATE SKIP LOCKED`, [ledgerId])).rowCount) return { outcome: 'duplicate_mail' as const, reason: 'This mail was already taken in.' };
      return processInbound(tx, mail, ledgerId, o.reader, now, undefined, { onLinkedMail: o.onLinkedMail, readAttachment: o.readAttachment, readImages: o.readImages, mood: o.mood }, sorted);
    });
  } catch (err) {
    // Only the kind of error is kept (never its text: a database error can quote the mail). The mark says "reading it failed"; the mailbox's person gets one plain alert.
    const why = needsPerson('processing_failed');
    void err;
    return withTenant(db, tenantId, async (tx) => {
      const triageId = await openTriage(tx, ledgerId, mail, why, sorted.signs);
      await tx.query(`UPDATE inbound_ledger SET outcome = 'person', reason = $2, finished_at = now() WHERE id = $1`, [ledgerId, `possible RFQ: ${why.kind}`]);
      await alertProcessingFailed(tx, triageId, mail.mailboxId);
      return { outcome: 'person' as const, triageId, reason: why.reason };
    });
  }
}

/**
 * The Possible RFQ of a mail whose sign the rules could not settle: ONE transaction writes the ledger row (provider ref, time, outcome `person`, the rule's code as the reason) and the mark
 * (`triage_item`: provider ref, kind `other`, the sign codes, the label `probably_not_rfq` when it reads as a bill or an offer or its only sign is a known sender, the standard sentence). No sender, name, subject or text, and
 * nothing was read for it: this function takes the mail only for its mailbox, provider id and time. The same mail again is the same row.
 */
async function storePossible(db: Db, tenantId: string, mail: InboundMail, key: string, sorted: SortResult): Promise<InboundOutcome> {
  return withTenant(db, tenantId, async (tx) => {
    const r = await tx.query(
      `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref) VALUES (app_current_tenant(), $1, $2, $3, $4)
       ON CONFLICT (tenant_id, mailbox_id, message_key) DO NOTHING RETURNING id`, [mail.mailboxId, key, mail.receivedAt, mail.providerId]);
    if (!r.rows[0]) return { outcome: 'duplicate_mail' as const, reason: 'This mail was already taken in.' };
    const ledgerId = r.rows[0].id as string;
    const n = { ...needsPerson('other'), label: sorted.probablyNot ? 'probably_not_rfq' as const : null };
    const triageId = await openTriage(tx, ledgerId, mail, n, sorted.signs);
    await finish(tx, ledgerId, 'person', `${sorted.partnerReply ? 'partner reply, not linked' : 'possible RFQ'}: ${sorted.rule}`);
    return { outcome: 'person' as const, triageId, reason: n.reason };
  });
}

/** The mail answers (In-Reply-To or References) a Message-ID that is on one of the company's own domains: a reply to something WE sent. Identifiers only. */
async function answersOwnMail(tx: Tx, mail: InboundMail): Promise<boolean> {
  const ids = [...mail.inReplyTo, ...mail.references].filter(Boolean).map((x) => x.toLowerCase().replace(/>$/, ''));
  if (!ids.length) return false;
  const domains = (await tx.query(`SELECT lower(domain) AS d FROM company_domain`)).rows.map((r) => r.d as string);
  return ids.some((id) => domains.some((d) => id.endsWith(`@${d}`)));
}

/** The sign sort for one mail: the reads it needs (link keys, our reference, a known sender, the mailbox) and nothing else. Exported for the tests and for the live list. */
export async function sortInbound(tx: Tx, mail: InboundMail): Promise<SortResult> {
  const mb = (await tx.query(`SELECT kind, address FROM mailbox WHERE id = $1`, [mail.mailboxId])).rows[0] as { kind: 'personal' | 'common'; address: string } | undefined;
  const keys = linkKeys(mail);
  let inside: ReturnType<typeof makeInsideCheck> | undefined;
  const lookups: SortLookups = {
    linkedByKeys: async () => {
      for (const l of [...(keys.messageId ? [{ kind: 'message_id' as const, key: keys.messageId }] : []), ...keys.lookup]) {
        const r = (await tx.query(`SELECT rfq_id FROM rfq_mail_link WHERE kind = $1 AND key_hash = $2`, [l.kind, l.key])).rows[0];
        if (r) return r.rfq_id as string;
      }
      const ref = (await tx.query(`SELECT rfq_id FROM rfq_mail_ref WHERE mailbox_id = $1 AND provider_id = $2`, [mail.mailboxId, mail.providerId])).rows[0];
      return (ref?.rfq_id as string | undefined) ?? null;
    },
    linkedByRef: async (text) => {
      for (const ref of refsInNewText(text)) {
        const r = (await tx.query(`SELECT id FROM rfq WHERE reference = $1`, [ref])).rows[0];
        if (r) return r.id as string;
      }
      return null;
    },
    knownSender: async (addr) => {
      if ((await tx.query(`SELECT 1 FROM customer_contact WHERE lower(email) = $1 LIMIT 1`, [addr])).rowCount) return 'customer';
      if ((await tx.query(`SELECT 1 FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [addr])).rowCount) return 'partner';
      return null;
    },
    // a colleague: an active user's address or an address on a company domain (never public webmail): the same test the readers use (makeInsideCheck)
    insideSender: async (addr) => {
      inside ??= makeInsideCheck({
        userEmails: (await tx.query(`SELECT email FROM app_user WHERE status = 'active'`)).rows.map((r) => r.email as string),
        companyDomains: (await tx.query(`SELECT domain FROM company_domain`)).rows.map((r) => r.domain as string),
      });
      return inside(addr);
    },
  };
  return sortMail({
    facts: { answersOwnMail: await answersOwnMail(tx, mail), mailboxKind: mb?.kind ?? 'unknown', mailboxAddress: mb?.address ?? null, from: mail.from.address || null, subject: mail.subject, attachmentNames: mail.attachments.map((a) => a.filename), ...(mail.headers ?? {}), ...(mail.sent ? { sent: true } : {}) },
    lookups, body: () => mail.text, resolver: () => loadPortResolver(tx),
  });
}

/** One plain alert to the mailbox's person (the common mailbox: every coordinator) that a mail could not be read. No sender, no subject, no text. Once: the mark remembers. */
export async function alertProcessingFailed(tx: Tx, triageId: string, mailboxId: string | null): Promise<void> {
  const mb = mailboxId ? (await tx.query(`SELECT kind, user_id FROM mailbox WHERE id = $1`, [mailboxId])).rows[0] as { kind: string; user_id: string } | undefined : undefined;
  const to = mb?.kind === 'personal' ? [mb.user_id] : (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows.map((r) => r.id as string);
  const won = await tx.query(`UPDATE triage_item SET unhandled_alerted_at = now() WHERE id = $1 AND unhandled_alerted_at IS NULL RETURNING id`, [triageId]);
  if (!won.rowCount) return;
  for (const id of to) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, text) VALUES (app_current_tenant(), $1, 'mail_unhandled', $2)`, [id, 'A mail could not be read. Open your inbox: it is marked as a possible RFQ.']);
}

/** A "Possible RFQ": the provider ref, a short rule code and the sign codes. Never a sender, a name, a subject or any text of the mail. */
async function openTriage(tx: Tx, ledgerId: string, mail: Pick<InboundMail, 'mailboxId' | 'providerId' | 'receivedAt'>, n: { kind: TriageKind; label?: 'probably_not_rfq' | null; modelKind?: string | null }, signs: SignCode[] = []): Promise<string> {
  const row = (await tx.query(
    `INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, provider_ref, kind, received_at, reason, label, model_kind, signs)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [ledgerId, mail.mailboxId, mail.providerId, n.kind, mail.receivedAt, needsPerson(n.kind).reason, n.label ?? null, n.modelKind ?? null, signs])).rows[0];
  return row.id as string;
}
const finish = (tx: Tx, ledgerId: string, outcome: 'handled' | 'rfq' | 'person' | 'noise', reason: string, rfqId: string | null = null, intent: string | null = null) =>
  tx.query(`UPDATE inbound_ledger SET outcome = $2, reason = $3, rfq_id = $4, intent = $5, finished_at = now() WHERE id = $1`, [ledgerId, outcome, cut(reason, 400), rfqId, intent]);

/** What the company is, as the readers need it. */
const works = (u: { role: string; also_coordinator: boolean }) => u.role === 'coordinator' || (u.role === 'owner' && u.also_coordinator);

async function loadContext(tx: Tx, mail: InboundMail) {
  const company = (await tx.query(`SELECT trim(country) AS country FROM company`)).rows[0] as { country: string };
  const settings = (await tx.query(`SELECT common_mailbox_address FROM company_setting`)).rows[0] as { common_mailbox_address: string | null };
  const domains = (await tx.query(`SELECT domain FROM company_domain`)).rows.map((r) => r.domain as string);
  const users = (await tx.query(`SELECT id, email, display_name, handle, role, status, also_coordinator FROM app_user`)).rows as Array<{ id: string; email: string; display_name: string; handle: string | null; role: string; status: string; also_coordinator: boolean }>;
  const mailbox = (await tx.query(`SELECT id, kind, user_id, address FROM mailbox WHERE id = $1`, [mail.mailboxId])).rows[0] as MailboxRow | undefined;
  // an RFQ is allotted only to a person who works RFQs: a coordinator, or an Owner marked also a coordinator (never the Admin, a Manager or an Owner as such)
  const allotUsers: AllotUser[] = users.map((u) => ({ id: u.id, email: u.email, name: u.display_name, handle: u.handle, active: u.status === 'active' && works(u) }));
  const isInside = makeInsideCheck({ userEmails: users.filter((u) => u.status === 'active').map((u) => u.email), companyDomains: domains });
  const resolver = (await loadPortResolver(tx));
  const divisor = await volumetricDivisor(tx);
  return { company, settings, users, allotUsers, isInside, mailbox, resolver, volumetricDivisor: divisor };
}

/** `force`: a person pressed "make an RFQ from it" on a card. They decide, so the sender check, the noise rules and link-first are not applied, and what cannot be read stays blank. */
async function processInbound(tx: Tx, mail: InboundMail, ledgerId: string, reader: JsonReader | null, now: Date, force?: { userId: string }, hooks: { onLinkedMail?: LinkedMailHook; readAttachment?: AttachmentReader; readImages?: ReadEnquiryImages; mood?: MoodHook } = {}, sorted?: SortResult): Promise<InboundOutcome> {
  const onLinkedMail = hooks.onLinkedMail;
  // one mail at a time per company: two mailboxes holding the same mail must not both make an RFQ
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext(app_current_tenant()::text || ':inbound'))`);
  const ctx = await loadContext(tx, mail);
  const signs: SignCode[] = sorted?.signs ?? [];
  /** A Possible RFQ: the mail has a sign and was not read as an RFQ. Only a short code is kept (see openTriage); the detail the reader gave is shown to nobody and stored nowhere. */
  const person = async (n: { kind: TriageKind; reason?: string; label?: 'probably_not_rfq' | null; modelKind?: string | null }): Promise<InboundOutcome> => {
    const triageId = await openTriage(tx, ledgerId, mail, n, signs);
    const code = needsPerson(n.kind).reason;
    await finish(tx, ledgerId, 'person', `possible RFQ: ${n.kind}`);
    if (n.kind === 'processing_failed') await alertProcessingFailed(tx, triageId, mail.mailboxId);
    return { outcome: 'person', triageId, reason: code };
  };

  // (our own mail and automatic mail never get here: the sort files them as ordinary mail before anything is written. A person who chose "make an RFQ from it" bypasses the rules.)

  // LINK FIRST: a mail that belongs to an RFQ never makes a second one
  const keys = linkKeys(mail);
  const lookups = [...(keys.messageId ? [{ kind: 'message_id' as const, key: keys.messageId }] : []), ...keys.lookup];
  let linked: { id: string; reference: string; assignee_id: string | null } | null = null, how = '';
  for (const l of force ? [] : lookups) {
    const r = (await tx.query(`SELECT r.id, r.reference, r.assignee_id FROM rfq_mail_link k JOIN rfq r ON r.id = k.rfq_id AND r.tenant_id = k.tenant_id WHERE k.kind = $1 AND k.key_hash = $2 AND r.not_an_rfq_at IS NULL`, [l.kind, l.key])).rows[0];
    if (r) { linked = r; how = l.kind === 'thread' ? 'the same conversation' : 'a reply or a copy of a mail we already hold'; break; }
  }
  if (!linked && !force) {
    for (const ref of [...new Set([...refsInNewText(mail.subject), ...refsInNewText(mail.text)])]) {   // our reference rides in the subject of what we send
      const r = (await tx.query(`SELECT id, reference, assignee_id FROM rfq WHERE reference = $1`, [ref])).rows[0];
      if (r) { linked = r; how = `its reference ${ref} in the subject or new text`; break; }
    }
  }
  if (linked) {
    if (keys.messageId) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'message_id', $2) ON CONFLICT DO NOTHING`, [linked.id, keys.messageId]);
    if (keys.thread) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'thread', $2) ON CONFLICT DO NOTHING`, [linked.id, keys.thread]);
    // SENT MAIL (the person answered from their own client): role 'sent', direction 'out'. It is recorded so the bunch shows it and "who is waiting on whom" sees the answer; nothing reads it, nobody is alerted.
    const role: RefRole = mail.sent ? 'sent' : await senderRole(tx, mail, ctx.isInside);
    // A COLLEAGUE'S MAIL IS NEVER READ BY A MODEL (decision 48; docs/records/REVIEW-LATER.md). It is a mail from someone INSIDE the company, or a mail that answers a question asked of a colleague (the Message-ID it
    // answers is a sent colleague question), whoever sent it: even a colleague who is also the RFQ's requester. ONE flag, decided here, switches off EVERY hook that reads mail text (the customer-answer reader, the
    // mood reader, and any reader added later): they are all reached only through `readers` below.
    const hashes = [...keys.inReplyTo, ...keys.references];
    const colleagueMail = !mail.sent && (role === 'inside' || await answersColleagueQuestion(tx, { rfqId: linked.id, headerHashes: hashes }));
    const readers = colleagueMail ? { onLinkedMail: undefined, mood: undefined } : { onLinkedMail, mood: hooks.mood };
    const refId = await linkMail(tx, mail, linked.id, role, readers.mood, mail.sent ? 'out' : 'in');
    // the question is marked replied and the coordinator told. The text of the mail is not read.
    if (colleagueMail) await noteColleagueReply(tx, { rfqId: linked.id, fromAddress: mail.from.address, headerHashes: hashes, refId, strict: role !== 'inside', now });
    if (!mail.sent) await addTimeline(tx, { rfqId: linked.id, actor: AUTOMATION, kind: 'mail.arrived', data: { role, unverified: !mail.senderCheck.verified } });
    let reason = `belongs to ${linked.reference} (${how}); nothing was changed on it`;
    let intent = 'linked';
    if (readers.onLinkedMail && !mail.sent) {
      await tx.query('SAVEPOINT linked_hook');
      try {
        const done = await readers.onLinkedMail(tx, mail, linked);
        await tx.query('RELEASE SAVEPOINT linked_hook');
        if (done) { reason = `belongs to ${linked.reference} (${how}); ${done.reason}`; intent = done.intent; }
      } catch (err) {
        await tx.query('ROLLBACK TO SAVEPOINT linked_hook');
        reason = `belongs to ${linked.reference} (${how}); it could not be read further: ${cut(err instanceof Error ? err.name : String(err), 60)}`;
        if (linked.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'review_open', $2, $3)`, [linked.assignee_id, linked.id, `${linked.reference}: a mail on this RFQ could not be read; please look at it.`]);
      }
    }
    // QUIET BY DEFAULT (decision 37 item 7): one alert, and only when somebody is waiting on this person: an outside party's mail that no reader of ours already told them about
    // (a partner's reply and the customer's answer raise their own alert). A colleague's mail, or our own mail seen again, is not waiting on anybody.
    if (linked.assignee_id && intent === 'linked' && role !== 'inside' && role !== 'sent') await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'mail_on_rfq', $2, $3)`, [linked.assignee_id, linked.id, `${linked.reference}: a new mail arrived on this RFQ.`]);
    await finish(tx, ledgerId, 'handled', reason, linked.id, intent);
    return { outcome: 'handled', rfqId: linked.id, reason };
  }

  const raw = insideStanding(mail, ctx.isInside);
  const standing = force && raw === 'inside_unverified' ? 'inside' : raw;
  if (standing === 'inside_unverified') return person(needsPerson('inside_unverified', mail.senderCheck.note ? `(${mail.senderCheck.note})` : undefined));

  const users: AllotUser[] = ctx.allotUsers;
  const commonMailbox = ctx.settings.common_mailbox_address ?? '';
  const resolver = ctx.resolver;
  const ectx = { reader, resolver, companyCountry: ctx.company.country, today: now, volumetricDivisor: ctx.volumetricDivisor };

  let read: EnquiryRead | null = null;
  let imageRead: ImageEnquiryRead | null = null;   // set when the enquiry was read from a scan or a photo
  let source: NewRfq['source'] = ctx.mailbox?.kind === 'common' ? 'common_mailbox' : 'own_mailbox';
  let customer: { name: string | null; email: string | null; contactName: string | null } = { name: null, email: null, contactName: null };
  // how the customer's company name was found (every name made from a mail is "not confirmed" until a person confirms it)
  let names: Derived = { companyFromText: null, fallback: null, contactName: null };
  let companySource: NameSource = 'signature';
  let requester: { id: string | null; email: string; name: string | null } | null = null;
  let forwarder: { id: string | null; email: string } | null = null;
  let allot: AllotResult = { status: 'none' };
  let hold: 'customer' | 'contact' | null = null, heldReason: string | null = null;
  const userByEmail = (e: string) => ctx.users.find((u) => u.email.toLowerCase() === e.toLowerCase() && u.status === 'active');
  const notes: Note[] = [];
  let partyText = '';   // the NEW text the consignee, shipper and notify party are read from (never quoted history)
  // Where the customer's address came from: confirmed at once only when it is the verified sender of this mail; anything else waits for a person ("address not confirmed").
  let emailSource: CustomerEmailSource | null = null;
  let heldEmail: string | null = null;   // a forward with no header: an address read from its text, kept on the RFQ (not confirmed) but never used to pick the customer
  let mentioned: string[] = [];          // addresses inside an instruction ("send ... to", "cc", "أرسل"): never the customer's

  if (standing === 'inside') {
    source = 'inside_mail';
    const ic = await classifyInside(mail, { isInsideAddress: ctx.isInside, commonMailbox, users });
    const sender = userByEmail(mail.from.address);
    requester = { id: sender?.id ?? null, email: mail.from.address.toLowerCase(), name: mail.from.name ?? sender?.display_name ?? null };
    allot = ic.allot as AllotResult;
    if (ic.shape === 'other' && !force) return person(needsPerson('inside_other'));
    if (ic.shape === 'forward') {
      forwarder = { id: sender?.id ?? null, email: requester.email };
      const orig = ic.original;
      const asMail = { from: ic.customer?.address ?? orig.from, fromName: ic.customer?.name ?? orig.fromName, subject: orig.subject ?? mail.subject, body: orig.body || mail.text };
      partyText = asMail.body;
      const res = await readEnquiry(asMail, ectx);
      if (res.status === 'read') read = res.read;
      else if (force) read = (await readPlainRequest({ from: asMail.from, fromName: asMail.fromName, subject: asMail.subject, body: asMail.body }, { ...ectx, isInsideAddress: ctx.isInside })).enquiry;
      else if (res.status === 'failed') return person(needsPerson('processing_failed', res.reason));
      else return person(needsPerson('unreadable', res.status === 'not_enquiry' ? res.reason : undefined));
      mentioned = mentionedNotUsed(asMail.body, ctx.isInside);
      if (ic.customer && !ctx.isInside(ic.customer.address)) {
        names = deriveNames({ readName: read.customerName, senderName: ic.customer.name, email: ic.customer.address, body: asMail.body });
        if (names.source) companySource = names.source;
        customer = { name: names.companyFromText, email: ic.customer.address.toLowerCase(), contactName: names.contactName };
        emailSource = 'forward_header';   // the header inside a forward is the forwarder's copy: nobody checked that sender
      }
      else {
        hold = 'customer'; heldReason = 'No sender outside the company was found in the forward: pick the customer.';
        heldEmail = readContactEmail(asMail.body, ctx.isInside);
        if (heldEmail) emailSource = 'forward_no_header';
      }
    } else {
      partyText = ic.newText || mail.text;
      const pr = await readPlainRequest({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: ic.newText || mail.text }, { ...ectx, isInsideAddress: ctx.isInside });
      read = pr.enquiry;
      names = deriveNames({ readName: pr.customerName, senderName: pr.contactName, email: pr.contactEmail });
      if (pr.customerName) names = { ...names, companyFromText: pr.customerName };   // named by the colleague in the request itself
      companySource = 'request';
      customer = { name: names.companyFromText, email: pr.contactEmail, contactName: names.contactName };
      mentioned = pr.mentionedEmails;
      if (pr.contactEmail) emailSource = 'inside_request';
      if (pr.modelFailed && !pr.customerName && !read.mode) return person(needsPerson('processing_failed', 'The model call failed and the rules could not read the request.'));
    }
  } else {
    partyText = mail.text;
    let res = await readEnquiry({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: mail.text }, ectx);
    // No shipping words in the body: look at the attachments' file names and text layer too (PDF, Word, Excel). A scanned file waits for Round 8.
    let onlyUnreadableAttachment = false;
    // (also when a person pressed "Make an RFQ from it": the Possible RFQ was not read before, so THIS is its full read: the attachments and the pictures are read here, as they are for settled mail)
    let mergedBody: string | null = null;
    if (((res.status === 'not_enquiry' && res.by === 'rules') || (force && res.status !== 'read' && res.status !== 'failed')) && hooks.readAttachment) {
      const docs = mail.attachments.filter((a) => DOC_FILE.test(a.filename)).slice(0, 5);
      if (docs.length) {
        const parts: string[] = [];
        for (const a of docs) {
          const r = await hooks.readAttachment(a).catch(() => null);
          if (r && r.text.trim()) parts.push(`[${a.filename}]\n${r.text.slice(0, 20000)}`);
        }
        if (parts.length) {
          mergedBody = `${mail.text}\n\n${docs.map((a) => a.filename).join(' ')}\n${parts.join('\n\n')}`;
          const res2 = await readEnquiry({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: mergedBody }, ectx);
          if (res2.status !== 'not_enquiry') res = res2;
        } else onlyUnreadableAttachment = true;
      }
    }
    // No usable text, only a scan or a photo (the body is empty or says "see attached"): read the pictures. Only for the customer's own mail: the common mailbox or a contact we know.
    // The text rules decided first (this mail has no shipping words); a mail with text never spends an image read. Unreadable, over the daily cap or switched off: a labelled card.
    let imageWhy: string | null = null;
    if (hooks.readImages && ((res.status === 'not_enquiry' && res.by === 'rules') || res.status === 'unread') && mail.attachments.length && saysOnlySeeAttached(mail.text)) {
      const sender = mail.from.address.toLowerCase();
      const known = !!force || ctx.mailbox?.kind === 'common' || (await tx.query(`SELECT 1 FROM customer_contact WHERE lower(email) = $1 LIMIT 1`, [sender])).rowCount;
      if (known) {
        const ir = await hooks.readImages(tx, mail.attachments.map((a) => ({ id: a.filename, filename: a.filename, mime: a.mime, bytes: a.bytes })), { today: now }, { now });
        if (ir.kind === 'capped') imageWhy = 'Today’s limit for reading images has been reached, so this scan or photo was not read. Make an RFQ by hand.';   // the plain message; the company can still type it in
        else if (ir.kind === 'unreadable') imageWhy = `Its only content is a scan or a photo that could not be read (${ir.reason}). Make an RFQ by hand.`;
        else if (ir.kind === 'read') {
          if (ir.read.facts.originText || ir.read.facts.destText) imageRead = ir.read;
          else imageWhy = 'Its only content is a scan or a photo, and no route could be read from it. Make an RFQ by hand.';
        }
      }
    }
    if (imageRead) {
      const f: Facts = { fromModel: new Set(Object.keys(imageRead.facts)), assumptions: [], routeFound: false, ...imageRead.facts };
      read = assemble(f, imageRead.evidenceText, { from: mail.from.address, fromName: mail.from.name, subject: '', body: '' }, ectx, { readBy: 'model', confidence: 'unsure', modelFailed: false });
    } else if (force && res.status !== 'read') {
      // a person chose to make an RFQ from it: take what can be read (nothing guessed) and leave the rest blank
      read = (await readPlainRequest({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: mergedBody ?? mail.text }, { ...ectx, isInsideAddress: ctx.isInside })).enquiry;
    } else if (res.status === 'failed') return person(needsPerson('processing_failed', res.reason));
    else if (res.status === 'read') read = res.read;
    else {
      // The rules cannot decide (unread, or "might be an enquiry"). The classifier may turn the card into an RFQ (only when every value it read is in the mail)
      // or label it "probably not an RFQ"; it never marks noise, and a failed call changes nothing.
      // the model's own "not an enquiry" never drops mail: it stays a card (the classifier then labels it)
      const maybe = res.status === 'not_enquiry' ? (res.by === 'model' ? 'The model read it as not a request to move cargo, but a person should confirm.' : mightBeEnquiry({ from: mail.from.address, subject: mail.subject, body: mail.text }, resolver)) : null;
      if (res.status === 'not_enquiry' && !maybe) {
        // The mail has a sign (a known sender, invoice words, only an attachment) but nothing in it reads as a request: a Possible RFQ, labelled "probably not" so the list shows it quietly.
        // The old "noise" rows and the "common mailbox" cards are gone: mail with no sign was already filed as ordinary mail by the sort.
        if (imageWhy) return person({ ...needsPerson('unreadable', imageWhy), label: null });
        if (onlyUnreadableAttachment) return person({ ...needsPerson('unreadable'), label: null });
        return person({ ...needsPerson('other'), label: 'probably_not_rfq' });
      }
      if (imageWhy) return person({ ...needsPerson('unreadable', imageWhy), label: null });
      const cls = await classifyMail({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: mail.text }, ectx);
      if (cls.status === 'opinion' && cls.read) {
        read = cls.read;
        notes.push({ field: 'mail', text: 'The rules could not read this mail; the classifier read it as a new enquiry and every value it read is in the mail.' });
      } else {
        const base = res.status === 'unread' ? res.reason : maybe;
        const said = cls.status === 'opinion' && cls.kind !== 'unclear' ? ` The classifier reads it as ${KIND_WORDS[cls.kind]}.` : '';
        const n = needsPerson('unreadable', `${base ?? ''}${said}`.trim() || undefined);
        return person(cls.status === 'opinion' ? { ...n, label: cls.label, modelKind: cls.kind } : n);
      }
    }
    // the sender's display name is the CONTACT; the company comes from the signature, else the email domain, else (public webmail) the contact's own name
    names = deriveNames({ readName: read.customerName, senderName: mail.from.name, email: mail.from.address, body: newTextOf(mail.text) || mail.text });
    if (names.source) companySource = names.source;
    customer = { name: names.companyFromText, email: mail.from.address.toLowerCase(), contactName: names.contactName };
    emailSource = mail.senderCheck.verified ? 'verified_sender' : 'unverified_sender';
    mentioned = mentionedNotUsed(newTextOf(mail.text), ctx.isInside);
    allot = { status: 'none' };   // an outsider's allot line is ignored
  }

  // the customer: one clear match uses it; a new company with an email creates it; otherwise held until a person picks
  const candidates: CustomerCandidate[] = await loadCandidates(tx);
  const match = matchCustomer({ name: customer.name, contactName: customer.contactName, contactEmail: customer.email }, candidates);
  let customerId: string | null = null, contactId: string | null = null;
  let nameSource: NameSource | null = null;
  const makeCustomer = async (name: string, source: NameSource, email: string, contactName: string | null) => {
    const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, created_by, name_confirmed, name_source) VALUES (app_current_tenant(), $1, $2, $3, false, $4) RETURNING id`,
      [name, name.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim(), 'system:intake', source])).rows[0].id as string;
    contactId = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, created_by, source) VALUES (app_current_tenant(), $1, $2, $3, 'system:intake', 'mail') RETURNING id`, [id, contactName ?? email, email])).rows[0].id as string;
    await flagDuplicatesFor(tx, 'customer', id);
    await audit(tx, { actor: 'system:intake', action: 'customer.created', entity: 'customer', entityId: id, data: { name, from: 'mail', name_source: source, name_confirmed: false } });
    return id;
  };
  if (match.status === 'one') { customerId = match.customerId; contactId = match.contactId ?? null; }
  else if (match.status === 'new') { customerId = await makeCustomer(match.create.name, companySource, match.create.email, match.create.contactName ?? null); nameSource = companySource; }
  else if (match.reason === 'no_name' && names.fallback && customer.email) {
    // no company in the words of the mail: the email domain (or, for public webmail, the contact's own name), marked "name not confirmed"; sourcing is not held
    customerId = await makeCustomer(names.fallback.name, names.fallback.source, customer.email, names.contactName); nameSource = names.fallback.source;
  } else if (!hold) {
    hold = match.reason === 'no_name' ? 'customer' : 'contact';
    heldReason = match.reason === 'several' ? 'Several customers could match: pick the contact.' : match.reason === 'no_email' ? 'The mail names a company but no email address for the contact: pick the contact.' : 'The mail does not say which company this is: pick the customer.';
  }
  void nameSource;

  // lane and notes
  const r = read!;
  const placeOut = (p: ReadPlace) => ({ text: p.text || null, code: p.status === 'known' ? p.code : null });
  const o = placeOut(r.origin), d = placeOut(r.dest);
  for (const p of [r.origin, r.dest]) if (p.status === 'known' && p.assumed) notes.push({ field: 'place', text: p.assumed });
  const lane: NewLane = { mode: (r.mode ?? null) as Mode, originText: o.text, originLocode: o.code, destText: d.text, destLocode: d.code, equipment: camelEquipment(r.equipment as Record<string, unknown>) };
  const flags: Note[] = r.flags.map((f) => ({ kind: f.kind, text: f.text }));
  const secondLane: NewLane | null = r.secondLane ? { mode: r.secondLane.mode as Mode, originText: r.secondLane.origin.text, originLocode: placeOut(r.secondLane.origin).code, destText: r.secondLane.destination.text, destLocode: placeOut(r.secondLane.destination).code, equipment: camelEquipment(r.secondLane.equipment as Record<string, unknown>) } : null;
  const finalDest = secondLane ? secondLane.destLocode : d.code;
  if (r.possibleSecondLeg && !secondLane) flags.push({ kind: 'possible_second_leg', text: `The customer's words suggest a second leg: "${r.possibleSecondLeg.evidence}". Confirm and add a lane by hand if it is one.` });
  const partiesRead = readParties(partyText);
  for (const t of partiesRead.notes) notes.push({ field: 'parties', text: t });
  const assumptions: Note[] = [...r.assumptions.map(assumptionNote), ...notes];
  const questions: Note[] = r.questions.map((q) => ({ field: q.field, text: q.text, options: q.options.map((x) => x.label) }));
  if (!heldReason && r.blocks) heldReason = 'Rate requests are held until the route is clear.';

  // assignment: first match wins
  const country = async (c: string | null) => (c ? ((await tx.query(`SELECT trim(country) AS c FROM ref_unlocode WHERE code = $1`, [c])).rows[0]?.c as string | undefined) ?? null : null);
  const rules = (await tx.query(`SELECT position, enabled, mode, origin_country, dest_country, cargo_type, assignee_id FROM assignment_rule`)).rows
    .map((x) => ({ position: x.position, enabled: x.enabled, mode: x.mode, originCountry: x.origin_country?.trim() ?? null, destCountry: x.dest_country?.trim() ?? null, cargoType: x.cargo_type, assigneeId: x.assignee_id })) as AssignmentRule[];
  const accountOwnerId = customerId ? ((await tx.query(`SELECT account_owner_id FROM customer WHERE id = $1`, [customerId])).rows[0]?.account_owner_id as string | null) : null;
  const decided = decideAssignment({
    allot, ownMailboxUserId: ctx.mailbox?.kind === 'personal' ? ctx.mailbox.user_id : null, accountOwnerId, rules, mode: r.mode,
    originCountry: await country(o.code), destCountry: await country(finalDest), flags: { dangerousGoods: r.cargo.dangerousGoods, reefer: r.cargo.reefer, outOfGauge: r.cargo.outOfGauge },
    activeUserIds: new Set(ctx.users.filter((u) => u.status === 'active' && works(u)).map((u) => u.id)),
  });
  // a person who made the RFQ from a card takes it
  const assignment = force ? { assigneeId: force.userId, how: 'manual' as const, note: null } : decided;

  // duplicate guard: flagged, never merged; partners are held
  const bothLanes = secondLane ? [lane, secondLane] : [lane];
  const equipmentText = bothLanes.map((l) => equipmentKey(l.mode, l.equipment)).join(' / ');
  const cand: DupRfq = { customerId, customerEmail: customer.email, lanes: bothLanes.map((l) => ({ origin: { locode: l.originLocode, text: l.originText }, dest: { locode: l.destLocode, text: l.destText } })), readyDate: r.cargo.readyDate, equipment: equipmentText, customerRef: r.customerRef, goods: r.cargo.goods };
  const existing = await loadExisting(tx, customerId, customer.email, now);
  const dup = likelyDuplicate(cand, existing, now);
  if (dup?.id) {
    const ref = (await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [dup.id])).rows[0]?.reference as string | undefined;
    heldReason = `Possible duplicate of ${ref ?? 'an earlier RFQ'} (same customer and lane within 14 days): partner requests are held until a person decides.`;
  }

  const created = await createRfq(tx, {
    source, actor: 'system:intake', now,
    customerId, contactId, customerEmail: customer.email ?? heldEmail, customerEmailSource: emailSource, mentionedEmails: mentioned, customerNameRead: customer.name ?? names.fallback?.name ?? null, customerRef: r.customerRef, customerPickNeeded: hold,
    goods: r.cargo.goods, weightKg: r.cargo.weightKg, volumeCbm: r.cargo.volumeCbm, pieces: r.cargo.pieces, cargoFacts: r.cargoFacts, cargoChecks: r.cargoChecks, dangerousGoods: r.cargo.dangerousGoods, reefer: r.cargo.reefer, outOfGauge: r.cargo.outOfGauge,
    incoterm: r.cargo.incoterm, readyDate: r.cargo.readyDate, neededBy: r.cargo.neededBy, transshipmentPref: r.transshipment.pref, viaHubLocode: r.transshipment.viaHub?.status === 'known' ? r.transshipment.viaHub.code : null,
    lane, secondLane, flags, assumptions, openQuestions: questions, heldReason,
    requestedById: requester?.id ?? null, requestedByEmail: requester?.email ?? null, requestedByName: requester?.name ?? null,
    forwardedById: forwarder?.id ?? null, forwardedByEmail: forwarder?.email ?? null,
    assignment, sourceMailboxId: ctx.mailbox?.id ?? null, sourceLedgerId: ledgerId, threadMessageId: mail.messageId, threadSubject: mail.subject,
    unverifiedSender: standing === 'outside' && !mail.senderCheck.verified,
    possibleDuplicateOf: dup?.id ?? null,
    fieldSource: { how: r.readBy === 'rules' ? 'read_by_rules' : 'read_by_model', modelTask: r.readBy === 'rules' ? null : 'enquiry' },
  });
  if (partiesRead.parties.length) await storeMailParties(tx, created.id, partiesRead.parties, 'system:intake');   // the parties the mail named, by rules, name only
  if (imageRead) {   // everything read from the image is flagged: partner requests wait until a person confirms it
    await storeImageParties(tx, created.id, imageRead.parties, 'system:intake');
    await markImageRead(tx, created.id, imageRead.fields, 'system:intake', { mailText: mail.text });   // rule 7 (a): the mail's own text, while in hand
  }
  // the keys that tie later mail to this RFQ (hashes only)
  if (keys.messageId) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'message_id', $2) ON CONFLICT DO NOTHING`, [created.id, keys.messageId]);
  if (keys.thread) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'thread', $2) ON CONFLICT DO NOTHING`, [created.id, keys.thread]);
  await linkMail(tx, mail, created.id, source === 'inside_mail' ? 'inside' : 'customer', hooks.mood);
  await upsertQuestionsDraft(tx, created.id, 'system:intake', { mailText: partyText || mail.text });
  if (r.possibleSecondLeg && !secondLane) await raiseCustomerLegReview(tx, created.id, r.possibleSecondLeg.evidence);   // one review, once, only when Spot was not sure enough to make the lane (decision 7)
  if (assignment.assigneeId) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'rfq_new', $2, $3)`, [assignment.assigneeId, created.id, `${created.reference}: a new RFQ for you.`]);
  const reason = `made ${created.reference} (${force ? 'by a person from a card' : source === 'inside_mail' ? 'from a colleague' : imageRead ? 'from the customer, read from an image: a person confirms it before partners are asked' : 'from the customer'}; ${assignment.assigneeId ? `assigned: ${assignment.how}` : `unassigned${assignment.note ? ': ' + assignment.note : ''}`})`;
  await finish(tx, ledgerId, 'rfq', reason, created.id, 'new_enquiry');
  return { outcome: 'rfq', rfqId: created.id, reference: created.reference, reason };
}

async function loadCandidates(tx: Tx): Promise<CustomerCandidate[]> {
  const customers = (await tx.query(`SELECT id, name FROM customer`)).rows as Array<{ id: string; name: string }>;
  const contacts = (await tx.query(`SELECT id, customer_id, name, email FROM customer_contact`)).rows as Array<{ id: string; customer_id: string; name: string | null; email: string | null }>;
  return customers.map((c) => ({ id: c.id, name: c.name, contacts: contacts.filter((k) => k.customer_id === c.id).map((k) => ({ id: k.id, name: k.name, email: k.email })) }));
}

async function loadExisting(tx: Tx, customerId: string | null, email: string | null, now: Date): Promise<DupRfq[]> {
  const rows = (await tx.query(
    `SELECT r.id, r.customer_id, r.customer_email, r.status, r.created_at, to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, r.customer_ref, r.goods,
            (SELECT json_agg(json_build_object('o', json_build_object('locode', l.origin_locode, 'text', l.origin_text), 'd', json_build_object('locode', l.dest_locode, 'text', l.dest_text), 'mode', l.mode, 'eq', l.equipment) ORDER BY l.seq) FROM rfq_lane l WHERE l.rfq_id = r.id) AS lanes
     FROM rfq r WHERE r.status IN ('open', 'paused') AND r.created_at > $3::timestamptz - interval '15 days' AND (($1::uuid IS NOT NULL AND r.customer_id = $1) OR ($2::text IS NOT NULL AND r.customer_email = $2))`, [customerId, email, now])).rows;
  return rows.map((r) => ({
    id: r.id, customerId: r.customer_id, customerEmail: r.customer_email, status: r.status, createdAt: new Date(r.created_at), readyDate: (r.ready_date as string | null) ?? null,
    customerRef: r.customer_ref, goods: r.goods,
    equipment: ((r.lanes ?? []) as Array<{ mode: string | null; eq: Record<string, unknown> }>).map((l) => equipmentKey(l.mode, l.eq ?? {})).join(' / '),
    lanes: ((r.lanes ?? []) as Array<{ o: { locode: string | null; text: string | null }; d: { locode: string | null; text: string | null } }>).map((l) => ({ origin: { locode: l.o.locode, text: l.o.text }, dest: { locode: l.d.locode, text: l.d.text } })),
  }));
}


/**
 * "Make an RFQ from it" on a Possible RFQ. The caller fetched the mail again from its mailbox (never stored). The RFQ goes to the person who pressed the button; what could not be
 * read stays blank. The mark and the ledger row are updated, audited.
 */
export async function makeRfqFromCard(db: Db, tenantId: string, triageId: string, mail: InboundMail, userId: string, o: InboundOptions): Promise<{ rfqId: string; reference: string }> {
  return withTenant(db, tenantId, (tx) => rfqFromCard(tx, triageId, mail, userId, o));
}

/**
 * "Make an RFQ from it" on a mail that carries a live Possible RFQ mark but no stored record (the list works the sign out from the subject and the sender, nothing is stored for it).
 * One transaction: the record is made now, then used as any other. A mail that is already on an RFQ is refused, plainly.
 */
export async function makeRfqFromMail(db: Db, tenantId: string, mail: InboundMail, userId: string, o: InboundOptions): Promise<{ rfqId: string; reference: string }> {
  return withTenant(db, tenantId, async (tx) => {
    const ref = (await tx.query(`SELECT r.reference FROM rfq_mail_ref x JOIN rfq r ON r.id = x.rfq_id AND r.tenant_id = x.tenant_id WHERE x.mailbox_id = $1 AND x.provider_id = $2`, [mail.mailboxId, mail.providerId])).rows[0];
    if (ref) throw new Error(`That mail is already on ${ref.reference}.`);
    let card = (await tx.query(`SELECT id FROM triage_item WHERE mailbox_id = $1 AND provider_ref = $2 AND state = 'open' ORDER BY created_at LIMIT 1`, [mail.mailboxId, mail.providerId])).rows[0] as { id: string } | undefined;
    if (!card) {
      const ledgerId = (await tx.query(
        `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref) VALUES (app_current_tenant(), $1, $2, $3, $4)
         ON CONFLICT (tenant_id, mailbox_id, message_key) DO UPDATE SET provider_ref = EXCLUDED.provider_ref RETURNING id`, [mail.mailboxId, messageKey(mail), mail.receivedAt, mail.providerId])).rows[0].id as string;
      card = { id: await openTriage(tx, ledgerId, mail, needsPerson('other')) };
    }
    return rfqFromCard(tx, card.id, mail, userId, o);
  });
}

async function rfqFromCard(tx: Tx, triageId: string, mail: InboundMail, userId: string, o: InboundOptions): Promise<{ rfqId: string; reference: string }> {
  const card = (await tx.query(`SELECT id, ledger_id, mailbox_id, kind, signs FROM triage_item WHERE id = $1 AND state = 'open' FOR UPDATE`, [triageId])).rows[0];
  if (!card) throw new Error('That mark is already closed.');
  const ledgerId = card.ledger_id ?? (await tx.query(
    `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref) VALUES (app_current_tenant(), $1, $2, $3, $4)
     ON CONFLICT (tenant_id, mailbox_id, message_key) DO UPDATE SET provider_ref = EXCLUDED.provider_ref RETURNING id`, [mail.mailboxId, messageKey(mail), mail.receivedAt, mail.providerId])).rows[0].id;
  // the full read: the same attachment and image readers intake uses for settled mail (a Possible RFQ was NOT read before this moment)
  const out = await processInbound(tx, mail, ledgerId, o.reader, o.now ?? new Date(), { userId }, { readAttachment: o.readAttachment, readImages: o.readImages });
  if (out.outcome !== 'rfq') throw new Error('No RFQ could be made from that mail.');
  await tx.query(`UPDATE triage_item SET state = 'made_rfq', resolved_by = $2, resolved_at = now(), rfq_id = $3 WHERE id = $1`, [triageId, `user:${userId}`, out.rfqId]);
  await audit(tx, { actor: `user:${userId}`, action: 'triage.made_rfq', entity: 'triage_item', entityId: triageId, data: { rfqId: out.rfqId } });
  // review log R5: the system did not read this mail as an RFQ; the person made one of it. Sign codes only (decision 13): no sender, subject or text.
  await recordReview(tx, { kind: 'possible_make_rfq', actor: `user:${userId}`, field: 'make_rfq', rfqId: out.rfqId, ctx: card.mailbox_id ? { type: 'mailbox', id: card.mailbox_id as string } : null, systemAnswer: [card.kind as string, ...((card.signs as string[] | null) ?? [])], personAnswer: 'rfq', agreed: false });
  return { rfqId: out.rfqId, reference: out.reference };
}

/**
 * "Link this mail to an RFQ" (decision 41): a coordinator links a "Partner reply, not linked" to one of their own RFQs. THE CLICK IS WHAT PERMITS THE READ: the mail becomes RFQ mail (its keys and its mail ref
 * are written, the timeline says a person linked it) and the linked-mail hook (the partner reply reader) runs on it, in a savepoint, exactly as for any partner mail on an RFQ. Only a mail that is an open
 * "partner reply, not linked" mark can be linked; anything else is refused. Codes and identifiers are all that is written; no text is kept beyond what the reader keeps for a partner reply on an RFQ.
 */
export async function linkPartnerReply(db: Db, tenantId: string, mail: InboundMail, rfqId: string, userId: string, o: { onLinkedMail?: LinkedMailHook }): Promise<{ reference: string; reason: string }> {
  return withTenant(db, tenantId, async (tx) => {
    const card = (await tx.query(`SELECT id FROM triage_item WHERE mailbox_id = $1 AND provider_ref = $2 AND state = 'open' AND 'partner_reply_unlinked' = ANY(signs) FOR UPDATE`, [mail.mailboxId, mail.providerId])).rows[0];
    if (!card) throw new Error('not_a_partner_reply');
    const rfq = (await tx.query(`SELECT id, reference, assignee_id FROM rfq WHERE id = $1 AND status IN ('open', 'paused') AND assignee_id = $2`, [rfqId, userId])).rows[0] as { id: string; reference: string; assignee_id: string | null } | undefined;
    if (!rfq) throw new Error('not_your_rfq');
    const keys = linkKeys(mail);
    if (keys.messageId) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'message_id', $2) ON CONFLICT DO NOTHING`, [rfq.id, keys.messageId]);
    if (keys.thread) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'thread', $2) ON CONFLICT DO NOTHING`, [rfq.id, keys.thread]);
    await linkMail(tx, mail, rfq.id, 'partner', undefined);
    await addTimeline(tx, { rfqId: rfq.id, actor: `user:${userId}`, kind: 'mail.arrived', data: { role: 'partner', linked_by: 'person', unverified: !mail.senderCheck.verified } });
    let reason = `linked by a person to ${rfq.reference}`;
    if (o.onLinkedMail) {
      await tx.query('SAVEPOINT link_hook');
      try {
        const done = await o.onLinkedMail(tx, mail, rfq);
        await tx.query('RELEASE SAVEPOINT link_hook');
        if (done) reason = `${reason}; ${done.reason}`;
      } catch (err) {
        await tx.query('ROLLBACK TO SAVEPOINT link_hook');
        reason = `${reason}; it could not be read further: ${cut(err instanceof Error ? err.name : String(err), 60)}`;
      }
    }
    await tx.query(`UPDATE triage_item SET state = 'linked', resolved_by = $2, resolved_at = now(), rfq_id = $3 WHERE id = $1`, [card.id, `user:${userId}`, rfq.id]);
    await audit(tx, { actor: `user:${userId}`, action: 'triage.linked_partner_reply', entity: 'triage_item', entityId: card.id, data: { rfqId: rfq.id } });
    // review log R31 (ids and sign codes only; the person's answer is the RFQ they chose)
    const partner = mail.from.address ? (await tx.query(`SELECT id FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [mail.from.address.toLowerCase()])).rows[0] : null;
    await recordReview(tx, { kind: 'partner_reply_link', actor: `user:${userId}`, field: 'linked', rfqId: rfq.id, ctx: partner ? { type: 'partner', id: partner.id as string } : { type: 'mailbox', id: mail.mailboxId }, systemAnswer: null, personAnswer: rfq.id });
    return { reference: rfq.reference, reason };
  });
}

/** Who wrote a mail that belongs to an RFQ: a freight partner, someone inside the company (a colleague, or our own mail seen again), or the customer's side. */
/**
 * THE ONE PLACE a mail is tied to an RFQ (a new RFQ's first mail and every later mail): writes its `rfq_mail_ref` and, only for a CUSTOMER mail that came in, hands it to the mood hook (urgency and mood
 * from the customer's own words). Never for a partner, a colleague, a mail we sent, or mail that is on no RFQ. A mail already linked (read again) is not read again. The hook runs in a savepoint: a failure or
 * nothing from it changes nothing and never stops the intake.
 */
async function linkMail(tx: Tx, mail: InboundMail, rfqId: string, role: RefRole, mood: MoodHook | undefined, direction: 'in' | 'out' = 'in'): Promise<string | null> {
  const ref = await writeMailRef(tx, { rfqId, mailboxId: mail.mailboxId, providerId: mail.providerId, messageId: mail.messageId, threadId: mail.threadKey, role, direction, receivedAt: mail.receivedAt });
  if (!mood || !ref || role !== 'customer') return ref;
  await tx.query('SAVEPOINT mood_hook');
  try {
    const earlier = Number((await tx.query(`SELECT count(*)::int AS n FROM rfq_mail_ref WHERE rfq_id = $1 AND role = 'customer' AND direction = 'in' AND id <> $2`, [rfqId, ref])).rows[0]?.n ?? 0);
    await mood(tx, { rfqId, mailRef: ref, mailText: mail.text, earlierCustomerMails: earlier });
    await tx.query('RELEASE SAVEPOINT mood_hook');
  } catch {
    await tx.query('ROLLBACK TO SAVEPOINT mood_hook');
  }
  return ref;
}

async function senderRole(tx: Tx, mail: InboundMail, isInside: (a: string) => boolean): Promise<RefRole> {
  const addr = mail.from.address.toLowerCase();
  if (addr && (await tx.query(`SELECT 1 FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [addr])).rowCount) return 'partner';
  return addr && isInside(addr) ? 'inside' : 'customer';
}

/** Pieces as the lines a person types ("3 x 120 x 80 x 100 cm, 150 kg each"). */
export const pieceLines = (pieces: Array<{ qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg: number | null }>) =>
  pieces.map((p) => `${p.qty} x ${p.length_cm} x ${p.width_cm} x ${p.height_cm} cm${p.weight_kg ? `, ${p.weight_kg} kg each` : ''}`);

/** What the readers need about the company, for a read that is not a mailbox mail (the paste box). */
export async function readerContext(tx: Tx) {
  const c = await loadContext(tx, { mailboxId: '00000000-0000-0000-0000-000000000000' } as InboundMail);
  return { companyCountry: c.company.country, resolver: c.resolver, isInside: c.isInside, volumetricDivisor: c.volumetricDivisor };
}
