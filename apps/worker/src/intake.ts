// Intake passes. The worker READS mail and writes drafts, cards, alerts and timeline entries. It never sends: it cannot reach the send door
// (apps/api/test/no-auto-send.unit.test.ts proves it).
import { withoutTenant, withTenant, type Db } from '@spot/db';
import { readAccessState } from '@spot/access';
import { pollMailbox, type HeadSkip, type MailItem, type PollOptions } from '@spot/mail';
import { isAutomatic } from '@spot/intake/sort';
import type { JsonReader, SealedObjectStore } from '@spot/kernel';
import { alertUnclaimedAll, alertUnhandledMailAll, handleInbound, remindApprovalsAll, sweepAll, toInbound } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';
import { readPartnerReply, totalFor } from '@spot/sourcing/quote';
import { chaseTick, partnerForSender, recordPartnerReply } from '@spot/sourcing/service';
import { makeReadEnquiryImages, makeReadImages, readAttachmentText } from '@spot/vision';
import type { MalwareScanner } from '@spot/storage';
import type { InboundOptions, InboundOutcome, LinkedMailHook } from '@spot/intake/service';
import type { InboundMail } from '@spot/intake';
import { combineLinkedMail, customerReplyHook } from './customer-reply.ts';
import { moodHook } from './mood.ts';

/** The mailboxes that are connected, switched on for reading and not paused, company by company. */
export async function readableMailboxes(db: Db, now = new Date()): Promise<Array<{ tenantId: string; mailboxId: string }>> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  const out: Array<{ tenantId: string; mailboxId: string }> = [];
  for (const t of tenants) {
    // Decision 74: a company whose access has ended (or is suspended, or has not started) has NO mailbox read, from the first pass of the end date. The mail itself stays in the company's own mailbox; nothing is touched.
    const ids = await withTenant(db, t, async (tx) => (await readAccessState(tx, now)) !== 'active' ? [] : (await tx.query(`SELECT id FROM mailbox WHERE status = 'connected' AND sync_state = 'active' AND NOT paused`)).rows.map((r) => r.id as string));
    for (const mailboxId of ids) out.push({ tenantId: t, mailboxId });
  }
  return out;
}

export { readAttachmentText };

/** `imageReader`: what reads a partner's scanned or photographed rate (default: `reader`). Only the browser-test stack sets it, to the fake (fake-vision.ts). */
/** `moodReader`: what reads a customer's mood (default: `reader`). Only the browser-test stack sets it, to the fake (mood.ts). */
export interface PollAllOptions { reader: JsonReader | null; poll?: PollOptions; now?: Date; files?: { store: SealedObjectStore; scanner: MalwareScanner } | null; imageReader?: JsonReader | null; moodReader?: JsonReader | null }

/**
 * A mail that belongs to an RFQ and comes from a freight partner we know, with the sender verified, is stored as that partner's reply and its quote read.
 * A sender that could not be verified is never read as a quote (a stranger could otherwise set a price). No file store: the text is kept and the files are not.
 */
export function partnerReplyHook(o: Pick<PollAllOptions, 'reader' | 'files' | 'now' | 'imageReader'>): LinkedMailHook {
  return async (tx, mail: InboundMail, rfq) => {
    const p = await partnerForSender(tx, mail.from.address);
    if (!p || !p.active) return null;
    if (!mail.senderCheck.verified) return { reason: `it is from partner ${p.name} but the sender could not be verified, so it was not read as a quote`, intent: 'partner_reply_unverified' };
    const res = await recordPartnerReply(tx, {
      rfqId: rfq.id, partnerId: p.id, from: mail.from.address, subject: mail.subject, body: mail.text, messageId: mail.messageId ?? `${mail.mailboxId}:${mail.providerId}`, receivedAt: mail.receivedAt,
      attachments: o.files ? mail.attachments : [],
    }, { readReply: readPartnerReply, totalFor, store: o.files?.store as never, scanner: o.files?.scanner as never, reader: o.reader, readImages: makeReadImages(o.imageReader ?? o.reader), now: o.now });
    const lost = !o.files && mail.attachments.length ? ` (${mail.attachments.length} attachment(s) not kept: no file storage)` : '';
    return { reason: `a reply from partner ${p.name}: ${res.duplicate ? 'already held' : res.outcome}${lost}`, intent: 'partner_reply' };
  };
}

/** One pass of reminders: draft a chase for each partner request that has waited too long (drafts only; a person sends). Company by company. */
export async function chaseAll(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) {
    try { const r = await withTenant(db, t, async (tx) => (await readAccessState(tx, now)) === 'active' ? chaseTick(tx, now) : { reminded: 0, exhausted: 0 }); n += r.reminded + r.exhausted; } catch (e) { console.error(`[worker] chase for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}

/**
 * Gmail: the sorter's first look from the headers alone (G2). A mail the sorter's own first rule calls automatic (a list header, an auto-replied header, a no-reply sender, newsletter words in the subject) is
 * ordinary whatever it holds, so the full mail (60 units) is never fetched, only its headers (20). Sent mail is never skipped here: it may be linked to an RFQ. The rule is `isAutomatic`, the sorter's own.
 */
export const headSkip: HeadSkip = (h) => !h.sent && isAutomatic({ from: h.from, subject: h.subject, listUnsubscribe: h.listUnsubscribe, listId: h.listId, precedenceBulk: h.precedenceBulk, autoSubmitted: h.autoSubmitted, autoGenerated: h.autoGenerated });

/** One pass over every readable mailbox. A failure in one mailbox never stops the others. Returns how many mails were handed to the intake. */
export async function pollAll(db: Db, o: PollAllOptions): Promise<number> {
  let delivered = 0;
  for (const { tenantId, mailboxId } of await readableMailboxes(db, o.now ?? new Date())) {
    try {
      // handleInbound catches its own failures and turns them into a card for a person; only a database outage reaches here, and then the mail is read again.
      const res = await pollMailbox(db, mailboxId, async (item) => { await deliverItem(db, tenantId, item, o); }, { headSkip, ...(o.poll ?? {}) });
      delivered += res.delivered;
    } catch (e) {
      console.error(`[worker] mailbox ${mailboxId}: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }
  return delivered;
}

/** What the intake is given for every mail: the partner's reply and the customer's answer hooks, the attachment text reader, the enquiry image reader and the mood hook (customer mail on an RFQ only: packages/intake/src/service/inbound.ts linkMail). */
export function inboundOptions(o: PollAllOptions): InboundOptions {
  return { reader: o.reader, now: o.now, onLinkedMail: combineLinkedMail(partnerReplyHook(o), customerReplyHook({ reader: o.reader, now: o.now })), readAttachment: readAttachmentText, readImages: makeReadEnquiryImages(o.reader), mood: moodHook(o.moodReader ?? o.reader) };
}

/** One mail a mailbox read handed over, through the intake, exactly as a poll does it (the browser tests' inbox, e2e-inbox.ts, calls this too). */
export async function deliverItem(db: Db, tenantId: string, item: MailItem, o: PollAllOptions): Promise<InboundOutcome> {
  const mail = await toInbound(item);
  return runWithUsage({ tenantId }, () => handleInbound(db, tenantId, mail, inboundOptions(o)));
}

export { alertUnclaimedAll, alertUnhandledMailAll, remindApprovalsAll, sweepAll, toInbound };
