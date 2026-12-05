import { raiseCustomerLegReview } from './lanes.ts';
import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@spot/db';
import { addTimeline, AUTOMATION, audit, loadPortResolver, volumetricDivisor, type JsonReader } from '@spot/kernel';
import {
  classifyInside, classifyMail, isOfferOrBill, KIND_WORDS, insideStanding, likelyDuplicate, linkKeys, makeInsideCheck, matchCustomer, mightBeEnquiry, needsPerson, noiseReason, readEnquiry, readPlainRequest,
  readParties, refsInNewText, assemble, readContactEmail, mentionedNotUsed, newTextOf, type Facts, type ImageEnquiryRead, type ReadEnquiryImages, type AllotUser, type CustomerCandidate, type DupRfq, type EnquiryRead, type InboundMail, type ReadPlace, type TriageKind,
} from '../read/index.ts';
import { decideAssignment, type AllotResult, type AssignmentRule } from './assignment.ts';
import { upsertQuestionsDraft } from './drafts.ts';
import { createRfq, type CustomerEmailSource, type Mode, type NewLane, type Note, type NewRfq } from './rfq.ts';
import { deriveNames, type Derived, type NameSource } from './customer-name.ts';
import { storeMailParties } from './rfq-parties.ts';
import { markImageRead, saysOnlySeeAttached, storeImageParties } from './image-rfq.ts';

/**
 * Every mail ends as handled, RFQ, person or noise, with a stated reason; none is dropped (product spec, section 4 and 6).
 * The ledger row is written FIRST (outcome "received") in its own transaction, so a crash never leaves a mail with no trace; the mail is then
 * processed in a second transaction, and a failure there turns the row into a card for a person, with the error. The text of the mail is read in
 * memory and never stored: the ledger and the cards keep sender, subject, time and the outcome only.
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
export interface InboundOptions { reader: JsonReader | null; now?: Date; onLinkedMail?: LinkedMailHook; readAttachment?: AttachmentReader; readImages?: ReadEnquiryImages }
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
  // 1. the ledger row, first and on its own
  const ledgerId = await withTenant(db, tenantId, async (tx) => {
    const r = await tx.query(
      `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, from_addr, subject, received_at, provider_ref) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, mailbox_id, message_key) DO NOTHING RETURNING id`, [mail.mailboxId, key, cut(mail.from.address, 320).toLowerCase(), cut(mail.subject, 300), mail.receivedAt, mail.providerId]);
    if (r.rows[0]) return r.rows[0].id as string;
    // The same mail again. An earlier try that never finished (the database failed before even the card could be written, so the mailbox handed it over again) is
    // tried once more while it is young; after RETRY_MINUTES the stale-ledger sweep (sweep.ts) turns it into a card for a person instead. Nothing is dropped.
    const stuck = await tx.query(
      `SELECT id FROM inbound_ledger WHERE mailbox_id = $1 AND message_key = $2 AND outcome = 'received' AND created_at > now() - make_interval(mins => $3)`, [mail.mailboxId, key, RETRY_MINUTES]);
    return (stuck.rows[0]?.id as string | undefined) ?? null;
  });
  if (!ledgerId) return { outcome: 'duplicate_mail', reason: 'This mail was already taken in.' };
  // 2. processing; a failure is never silent. The ledger row is locked first, so the same mail handed over twice at the same moment is processed once.
  try {
    return await withTenant(db, tenantId, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM inbound_ledger WHERE id = $1 AND outcome = 'received' FOR UPDATE SKIP LOCKED`, [ledgerId])).rowCount) return { outcome: 'duplicate_mail' as const, reason: 'This mail was already taken in.' };
      return processInbound(tx, mail, ledgerId, o.reader, now, undefined, { onLinkedMail: o.onLinkedMail, readAttachment: o.readAttachment, readImages: o.readImages });
    });
  } catch (err) {
    const reason = `Processing failed: ${cut(err instanceof Error ? err.message : String(err), 200)}`;
    return withTenant(db, tenantId, async (tx) => {
      const triageId = await openTriage(tx, ledgerId, mail, needsPerson('processing_failed', reason.slice(0, 250)));
      await tx.query(`UPDATE inbound_ledger SET outcome = 'person', reason = $2, finished_at = now() WHERE id = $1`, [ledgerId, cut(reason, 400)]);
      return { outcome: 'person' as const, triageId, reason };
    });
  }
}

async function openTriage(tx: Tx, ledgerId: string, mail: InboundMail, n: { kind: TriageKind; reason: string; label?: 'probably_not_rfq' | null; modelKind?: string | null }): Promise<string> {
  const row = (await tx.query(
    `INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, provider_ref, kind, from_addr, from_name, subject, received_at, reason, label, model_kind)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [ledgerId, mail.mailboxId, mail.providerId, n.kind, cut(mail.from.address, 320).toLowerCase(), cut(mail.from.name, 200) || null, cut(mail.subject, 300), mail.receivedAt, n.reason, n.label ?? null, n.modelKind ?? null])).rows[0];
  return row.id as string;
}
const finish = (tx: Tx, ledgerId: string, outcome: 'handled' | 'rfq' | 'person' | 'noise', reason: string, rfqId: string | null = null, intent: string | null = null) =>
  tx.query(`UPDATE inbound_ledger SET outcome = $2, reason = $3, rfq_id = $4, intent = $5, finished_at = now() WHERE id = $1`, [ledgerId, outcome, cut(reason, 400), rfqId, intent]);

/** What the company is, as the readers need it. */
async function loadContext(tx: Tx, mail: InboundMail) {
  const company = (await tx.query(`SELECT trim(country) AS country FROM company`)).rows[0] as { country: string };
  const settings = (await tx.query(`SELECT common_mailbox_address FROM company_setting`)).rows[0] as { common_mailbox_address: string | null };
  const domains = (await tx.query(`SELECT domain FROM company_domain`)).rows.map((r) => r.domain as string);
  const users = (await tx.query(`SELECT id, email, display_name, handle, role, status FROM app_user`)).rows as Array<{ id: string; email: string; display_name: string; handle: string | null; role: string; status: string }>;
  const mailbox = (await tx.query(`SELECT id, kind, user_id, address FROM mailbox WHERE id = $1`, [mail.mailboxId])).rows[0] as MailboxRow | undefined;
  const allotUsers: AllotUser[] = users.map((u) => ({ id: u.id, email: u.email, name: u.display_name, handle: u.handle, active: u.status === 'active' }));
  const isInside = makeInsideCheck({ userEmails: users.filter((u) => u.status === 'active').map((u) => u.email), companyDomains: domains });
  const resolver = (await loadPortResolver(tx));
  const divisor = await volumetricDivisor(tx);
  return { company, settings, users, allotUsers, isInside, mailbox, resolver, volumetricDivisor: divisor };
}

/** `force`: a person pressed "make an RFQ from it" on a card. They decide, so the sender check, the noise rules and link-first are not applied, and what cannot be read stays blank. */
async function processInbound(tx: Tx, mail: InboundMail, ledgerId: string, reader: JsonReader | null, now: Date, force?: { userId: string }, hooks: { onLinkedMail?: LinkedMailHook; readAttachment?: AttachmentReader; readImages?: ReadEnquiryImages } = {}): Promise<InboundOutcome> {
  const onLinkedMail = hooks.onLinkedMail;
  // one mail at a time per company: two mailboxes holding the same mail must not both make an RFQ
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext(app_current_tenant()::text || ':inbound'))`);
  const ctx = await loadContext(tx, mail);
  const person = async (n: { kind: TriageKind; reason: string; label?: 'probably_not_rfq' | null; modelKind?: string | null }): Promise<InboundOutcome> => {
    const triageId = await openTriage(tx, ledgerId, mail, n);
    await finish(tx, ledgerId, 'person', n.reason);
    return { outcome: 'person', triageId, reason: n.reason };
  };

  // our own mail is never an enquiry
  if (!force && ctx.mailbox && mail.from.address.toLowerCase() === ctx.mailbox.address.toLowerCase()) { const reason = 'our own mail (sent from this mailbox)'; await finish(tx, ledgerId, 'noise', reason); return { outcome: 'noise', reason }; }
  const noise = force ? null : noiseReason({ from: mail.from.address, subject: mail.subject, body: mail.text });
  if (noise) { await finish(tx, ledgerId, 'noise', noise); return { outcome: 'noise', reason: noise }; }

  // LINK FIRST: a mail that belongs to an RFQ never makes a second one
  const keys = linkKeys(mail);
  const lookups = [...(keys.messageId ? [{ kind: 'message_id' as const, key: keys.messageId }] : []), ...keys.lookup];
  let linked: { id: string; reference: string; assignee_id: string | null } | null = null, how = '';
  for (const l of force ? [] : lookups) {
    const r = (await tx.query(`SELECT r.id, r.reference, r.assignee_id FROM rfq_mail_link k JOIN rfq r ON r.id = k.rfq_id AND r.tenant_id = k.tenant_id WHERE k.kind = $1 AND k.key_hash = $2`, [l.kind, l.key])).rows[0];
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
    await addTimeline(tx, { rfqId: linked.id, actor: AUTOMATION, kind: 'mail.arrived', data: { from: mail.from.address, subject: cut(mail.subject, 200), unverified: !mail.senderCheck.verified } });
    if (linked.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'mail_on_rfq', $2, $3)`, [linked.assignee_id, linked.id, `${linked.reference}: a new mail arrived on this RFQ.`]);
    let reason = `belongs to ${linked.reference} (${how}); nothing was changed on it`;
    let intent = 'linked';
    if (onLinkedMail) {
      await tx.query('SAVEPOINT linked_hook');
      try {
        const done = await onLinkedMail(tx, mail, linked);
        await tx.query('RELEASE SAVEPOINT linked_hook');
        if (done) { reason = `belongs to ${linked.reference} (${how}); ${done.reason}`; intent = done.intent; }
      } catch (err) {
        await tx.query('ROLLBACK TO SAVEPOINT linked_hook');
        reason = `belongs to ${linked.reference} (${how}); it could not be read further: ${cut(err instanceof Error ? err.message : String(err), 120)}`;
        if (linked.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'review_open', $2, $3)`, [linked.assignee_id, linked.id, `${linked.reference}: a mail on this RFQ could not be read; please look at it.`]);
      }
    }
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
        names = deriveNames({ readName: read.customerName, senderName: ic.customer.name, email: ic.customer.address });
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
    if (!force && res.status === 'not_enquiry' && res.by === 'rules' && hooks.readAttachment) {
      const docs = mail.attachments.filter((a) => DOC_FILE.test(a.filename)).slice(0, 5);
      if (docs.length) {
        const parts: string[] = [];
        for (const a of docs) {
          const r = await hooks.readAttachment(a).catch(() => null);
          if (r && r.text.trim()) parts.push(`[${a.filename}]\n${r.text.slice(0, 20000)}`);
        }
        if (parts.length) {
          const res2 = await readEnquiry({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: `${mail.text}\n\n${docs.map((a) => a.filename).join(' ')}\n${parts.join('\n\n')}` }, ectx);
          if (res2.status !== 'not_enquiry') res = res2;
        } else onlyUnreadableAttachment = true;
      }
    }
    // No usable text, only a scan or a photo (the body is empty or says "see attached"): read the pictures. Only for the customer's own mail: the common mailbox or a contact we know.
    // The text rules decided first (this mail has no shipping words); a mail with text never spends an image read. Unreadable, over the daily cap or switched off: a labelled card.
    let imageWhy: string | null = null;
    if (!force && hooks.readImages && ((res.status === 'not_enquiry' && res.by === 'rules') || res.status === 'unread') && mail.attachments.length && saysOnlySeeAttached(mail.text)) {
      const sender = mail.from.address.toLowerCase();
      const known = ctx.mailbox?.kind === 'common' || (await tx.query(`SELECT 1 FROM customer_contact WHERE lower(email) = $1 LIMIT 1`, [sender])).rowCount;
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
      read = (await readPlainRequest({ from: mail.from.address, fromName: mail.from.name, subject: mail.subject, body: mail.text }, { ...ectx, isInsideAddress: ctx.isInside })).enquiry;
    } else if (res.status === 'failed') return person(needsPerson('processing_failed', res.reason));
    else if (res.status === 'read') read = res.read;
    else {
      // The rules cannot decide (unread, or "might be an enquiry"). The classifier may turn the card into an RFQ (only when every value it read is in the mail)
      // or label it "probably not an RFQ"; it never marks noise, and a failed call changes nothing.
      // the model's own "not an enquiry" never drops mail: it stays a card (the classifier then labels it)
      const maybe = res.status === 'not_enquiry' ? (res.by === 'model' ? 'The model read it as not a request to move cargo, but a person should confirm.' : mightBeEnquiry({ from: mail.from.address, subject: mail.subject, body: mail.text }, resolver)) : null;
      if (res.status === 'not_enquiry' && !maybe) {
        // What is left is mail with no shipping words. Where it came from decides: a person to the common mailbox, an unreadable attachment, or someone we know gets a card; the rest is noise.
        const sender = mail.from.address.toLowerCase();
        const offer = isOfferOrBill(`${mail.subject}\n${mail.text.slice(0, 4000)}`);
        if (!offer) {
          if (imageWhy) return person({ ...needsPerson('unreadable', imageWhy), label: null });
          if (onlyUnreadableAttachment) return person({ ...needsPerson('unreadable', 'Its only content is an attachment Spot could not read (a scanned file, which a later version reads).'), label: null });
          if (ctx.mailbox?.kind === 'common') return person({ ...needsPerson('other', 'An outside person wrote to the common mailbox and it does not read as an enquiry.'), label: 'probably_not_rfq' });
          if (ctx.mailbox?.kind === 'personal') {
            const customer = (await tx.query(`SELECT 1 FROM customer_contact WHERE lower(email) = $1 LIMIT 1`, [sender])).rowCount;
            const partner = (await tx.query(`SELECT 1 FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [sender])).rowCount;
            if (customer || partner) return person({ ...needsPerson('other', `It is from ${customer ? 'a customer contact' : 'a freight partner'} we know and does not read as an enquiry.`), label: 'probably_not_rfq' });
          }
        }
        const reason = `not an enquiry (${res.reason})`; await finish(tx, ledgerId, 'noise', reason); return { outcome: 'noise', reason };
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
    names = deriveNames({ readName: read.customerName, senderName: mail.from.name, email: mail.from.address });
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
    contactId = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [id, contactName ?? email, email])).rows[0].id as string;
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
  if (r.possibleSecondLeg) flags.push({ kind: 'possible_second_leg', text: `The customer's words suggest a second leg: "${r.possibleSecondLeg.evidence}". Confirm and add a lane by hand if it is one.` });
  const partiesRead = readParties(partyText);
  for (const t of partiesRead.notes) notes.push({ field: 'parties', text: t });
  const assumptions: Note[] = [...r.assumptions.map((a) => ({ field: a.field, text: a.text })), ...notes];
  const questions: Note[] = r.questions.map((q) => ({ field: q.field, text: q.text, options: q.options.map((x) => x.label) }));
  if (!heldReason && r.blocks) heldReason = 'Rate requests are held until the route is clear.';

  // assignment: first match wins
  const country = async (c: string | null) => (c ? ((await tx.query(`SELECT trim(country) AS c FROM ref_unlocode WHERE code = $1`, [c])).rows[0]?.c as string | undefined) ?? null : null);
  const rules = (await tx.query(`SELECT position, enabled, mode, origin_country, dest_country, cargo_type, assignee_id FROM assignment_rule`)).rows
    .map((x) => ({ position: x.position, enabled: x.enabled, mode: x.mode, originCountry: x.origin_country?.trim() ?? null, destCountry: x.dest_country?.trim() ?? null, cargoType: x.cargo_type, assigneeId: x.assignee_id })) as AssignmentRule[];
  const accountOwnerId = customerId ? ((await tx.query(`SELECT account_owner_id FROM customer WHERE id = $1`, [customerId])).rows[0]?.account_owner_id as string | null) : null;
  const decided = decideAssignment({
    allot, ownMailboxUserId: ctx.mailbox?.kind === 'personal' ? ctx.mailbox.user_id : null, accountOwnerId, rules, mode: r.mode,
    originCountry: await country(o.code), destCountry: await country(d.code), flags: { dangerousGoods: r.cargo.dangerousGoods, reefer: r.cargo.reefer, outOfGauge: r.cargo.outOfGauge },
    activeUserIds: new Set(ctx.users.filter((u) => u.status === 'active').map((u) => u.id)),
  });
  // a person who made the RFQ from a card takes it
  const assignment = force ? { assigneeId: force.userId, how: 'manual' as const, note: null } : decided;

  // duplicate guard: flagged, never merged; partners are held
  const equipmentText = equipmentKey(r.mode, lane.equipment);
  const cand: DupRfq = { customerId, customerEmail: customer.email, lanes: [{ origin: { locode: o.code, text: o.text }, dest: { locode: d.code, text: d.text } }], readyDate: r.cargo.readyDate, equipment: equipmentText, customerRef: r.customerRef, goods: r.cargo.goods };
  const existing = await loadExisting(tx, customerId, customer.email, now);
  const dup = likelyDuplicate(cand, existing, now);
  if (dup?.id) {
    const ref = (await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [dup.id])).rows[0]?.reference as string | undefined;
    heldReason = `Possible duplicate of ${ref ?? 'an earlier RFQ'} (same customer and lane within 14 days): partner requests are held until a person decides.`;
  }

  const created = await createRfq(tx, {
    source, actor: 'system:intake', now,
    customerId, contactId, customerEmail: customer.email ?? heldEmail, customerEmailSource: emailSource, mentionedEmails: mentioned, customerNameRead: customer.name ?? names.fallback?.name ?? null, customerRef: r.customerRef, customerPickNeeded: hold,
    goods: r.cargo.goods, weightKg: r.cargo.weightKg, volumeCbm: r.cargo.volumeCbm, pieces: r.cargo.pieces, dangerousGoods: r.cargo.dangerousGoods, reefer: r.cargo.reefer, outOfGauge: r.cargo.outOfGauge,
    incoterm: r.cargo.incoterm, readyDate: r.cargo.readyDate, neededBy: r.cargo.neededBy, transshipmentPref: r.transshipment.pref, viaHubLocode: r.transshipment.viaHub?.status === 'known' ? r.transshipment.viaHub.code : null,
    lane, flags, assumptions, openQuestions: questions, heldReason,
    requestedById: requester?.id ?? null, requestedByEmail: requester?.email ?? null, requestedByName: requester?.name ?? null,
    forwardedById: forwarder?.id ?? null, forwardedByEmail: forwarder?.email ?? null,
    assignment, sourceMailboxId: ctx.mailbox?.id ?? null, sourceLedgerId: ledgerId, threadMessageId: mail.messageId, threadSubject: mail.subject,
    unverifiedSender: standing === 'outside' && !mail.senderCheck.verified,
    possibleDuplicateOf: dup?.id ?? null,
  });
  if (partiesRead.parties.length) await storeMailParties(tx, created.id, partiesRead.parties, 'system:intake');   // the parties the mail named, by rules, name only
  if (imageRead) {   // everything read from the image is flagged: partner requests wait until a person confirms it
    await storeImageParties(tx, created.id, imageRead.parties, 'system:intake');
    await markImageRead(tx, created.id, imageRead.fields, 'system:intake');
  }
  // the keys that tie later mail to this RFQ (hashes only)
  if (keys.messageId) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'message_id', $2) ON CONFLICT DO NOTHING`, [created.id, keys.messageId]);
  if (keys.thread) await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash) VALUES (app_current_tenant(), $1, 'thread', $2) ON CONFLICT DO NOTHING`, [created.id, keys.thread]);
  await upsertQuestionsDraft(tx, created.id, 'system:intake');
  if (r.possibleSecondLeg) await raiseCustomerLegReview(tx, created.id, r.possibleSecondLeg.evidence);   // one review, once; the lane is never made by the reader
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
 * "Make an RFQ from it" on a card under Mail that needs a person. The caller fetched the mail again from its mailbox (never stored). The RFQ goes to the person who
 * pressed the button; what could not be read stays blank. The card and the ledger row are updated, audited.
 */
export async function makeRfqFromCard(db: Db, tenantId: string, triageId: string, mail: InboundMail, userId: string, o: InboundOptions): Promise<{ rfqId: string; reference: string }> {
  return withTenant(db, tenantId, (tx) => rfqFromCard(tx, triageId, mail, userId, o));
}

async function rfqFromCard(tx: Tx, triageId: string, mail: InboundMail, userId: string, o: InboundOptions): Promise<{ rfqId: string; reference: string }> {
  const card = (await tx.query(`SELECT id, ledger_id, mailbox_id FROM triage_item WHERE id = $1 AND state = 'open' FOR UPDATE`, [triageId])).rows[0];
  if (!card) throw new Error('That card is already closed.');
  const ledgerId = card.ledger_id ?? (await tx.query(
    `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, from_addr, subject, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, mailbox_id, message_key) DO UPDATE SET from_addr = EXCLUDED.from_addr RETURNING id`, [mail.mailboxId, messageKey(mail), cut(mail.from.address, 320).toLowerCase(), cut(mail.subject, 300), mail.receivedAt])).rows[0].id;
  const out = await processInbound(tx, mail, ledgerId, o.reader, o.now ?? new Date(), { userId });
  if (out.outcome !== 'rfq') throw new Error('No RFQ could be made from that mail.');
  await tx.query(`UPDATE triage_item SET state = 'made_rfq', resolved_by = $2, resolved_at = now(), rfq_id = $3 WHERE id = $1`, [triageId, `user:${userId}`, out.rfqId]);
  await audit(tx, { actor: `user:${userId}`, action: 'triage.made_rfq', entity: 'triage_item', entityId: triageId, data: { rfqId: out.rfqId } });
  await noteColleagueMailbox(tx, card.mailbox_id ?? mail.mailboxId, out.rfqId, out.reference, userId, triageId);
  return { rfqId: out.rfqId, reference: out.reference };
}

export const MADE_FROM_COLLEAGUE_MAILBOX = 'rfq.made_from_colleague_mailbox';

/**
 * The Owner made an RFQ from mail in a colleague's own mailbox (product owner, 5 Dec 2026: kept). It is audited, written on the RFQ's timeline, and the mailbox's person is alerted
 * once: the alert is written only if that person has none of this kind for this RFQ (a card is made into an RFQ once; the check keeps it once even if it ran again).
 */
async function noteColleagueMailbox(tx: Tx, mailboxId: string | null, rfqId: string, reference: string, userId: string, triageId: string): Promise<void> {
  if (!mailboxId) return;
  const mb = (await tx.query(
    `SELECT m.kind, m.user_id, o.display_name AS owner_name, (SELECT display_name FROM app_user WHERE id = $2) AS maker_name
     FROM mailbox m JOIN app_user o ON o.id = m.user_id AND o.tenant_id = m.tenant_id WHERE m.id = $1`, [mailboxId, userId])).rows[0];
  if (!mb || mb.kind !== 'personal' || mb.user_id === userId) return;
  const data = { mailboxId, mailboxOwnerId: mb.user_id, mailboxOwnerName: mb.owner_name, triageId };
  await audit(tx, { actor: `user:${userId}`, action: 'rfq.made_from_colleague_mailbox', entity: 'rfq', entityId: rfqId, data });
  await addTimeline(tx, { rfqId, actor: `user:${userId}`, kind: MADE_FROM_COLLEAGUE_MAILBOX, data: { mailboxOwnerId: mb.user_id, mailboxOwnerName: mb.owner_name } });
  await tx.query(
    `INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) SELECT app_current_tenant(), $1, 'mail_made_rfq_by_other', $2, $3
     WHERE NOT EXISTS (SELECT 1 FROM alert WHERE user_id = $1 AND kind = 'mail_made_rfq_by_other' AND rfq_id = $2)`,
    [mb.user_id, rfqId, `${reference}: ${mb.maker_name ?? 'the Owner'} made an RFQ from a mail in your mailbox.`.slice(0, 300)]);
}


/**
 * "Not read as RFQs": a person makes an RFQ from mail the intake called noise (within 14 days). The mail is fetched again by the caller (never stored). A card is opened for it
 * (so the usual path and audit apply) and the RFQ is made from it as from any card.
 * ONE transaction: a failure leaves no card behind. A card of a personal mailbox is seen by the Owner too, and the noise row is that person's alone.
 */
export async function makeRfqFromNoise(db: Db, tenantId: string, ledgerId: string, mail: InboundMail, userId: string, o: InboundOptions): Promise<{ rfqId: string; reference: string }> {
  return withTenant(db, tenantId, async (tx) => {
    const row = (await tx.query(`SELECT id FROM inbound_ledger WHERE id = $1 AND outcome = 'noise' AND created_at > now() - interval '14 days' FOR UPDATE`, [ledgerId])).rows[0];
    if (!row) throw new Error('That mail is not in the "Not read as RFQs" list any more.');
    const triageId = await openTriage(tx, ledgerId, mail, { ...needsPerson('other', 'Made into an RFQ by a person from the "Not read as RFQs" list.'), label: null });
    return rfqFromCard(tx, triageId, mail, userId, o);
  });
}

/** Pieces as the lines a person types ("3 x 120 x 80 x 100 cm, 150 kg each"). */
export const pieceLines = (pieces: Array<{ qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg: number | null }>) =>
  pieces.map((p) => `${p.qty} x ${p.length_cm} x ${p.width_cm} x ${p.height_cm} cm${p.weight_kg ? `, ${p.weight_kg} kg each` : ''}`);

/** What the readers need about the company, for a read that is not a mailbox mail (the paste box). */
export async function readerContext(tx: Tx) {
  const c = await loadContext(tx, { mailboxId: '00000000-0000-0000-0000-000000000000' } as InboundMail);
  return { companyCountry: c.company.country, resolver: c.resolver, isInside: c.isInside, volumetricDivisor: c.volumetricDivisor };
}
