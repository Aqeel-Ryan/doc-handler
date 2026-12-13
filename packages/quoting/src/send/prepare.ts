import type { Tx } from '@spot/db';
import { sanctionsGuard, type HitView } from '@spot/sanctions/service';
import { assertNoCustomer, assertNoCustomerBooking, SourcingError } from '@spot/sourcing/service';
import { addTimeline, audit, bookingBlocked, closeRevision, footerSnapshot, HANDOVER_OUTSIDE, recordReview, stampFooter, type FooterDraftKind } from '@spot/kernel';
import { ADDRESS_NOT_CONFIRMED, ColleagueError, isCustomerKind, mustBeInside, unconfirmedCustomerRecipient } from '@spot/intake/service';
import { attachmentShaFor, messageHash } from './hash.ts';
import { addSignatureForSend } from './signature.ts';
import { isPartnerKind } from '../quotation/templates.ts';
import { stuckAfterMs } from './stuck.ts';
import { draftApproval, ensureApprovals, reconcileApprovals } from '../approval/index.ts';
import { rememberQuotedMargin } from '../margin/suggest.ts';
import { CUSTOMER_TEMPLATES, draftCheck, isCustomerTemplate, recordOutgoing, sendTarget, templateWords, waHourlyCheck, type SendRefusal } from '@spot/intake/whatsapp';

/**
 * Everything that must be true before a draft goes out, in the order the person would meet it, ending in the CLAIM (an atomic UPDATE draft -> sending). Runs in ONE transaction that the
 * Send route commits BEFORE it talks to a mail server; it never throws for a "no": it returns the reason, so what it wrote (the signature, the screening) is kept.
 * It sends nothing and cannot: the single send call is in apps/api/src/modules/send/send.controller.ts.
 */
export interface CurrentText { to: string[]; cc: string[]; subject: string; body: string; hash: string }
export type Prepared =
  | { kind: 'claimed'; message: ClaimedMessage; mailbox: MailboxToUse | null; warnings: string[]; notScreened: string | null; attachment: { key: string; sha256: string; filename: string } | null; hash: string; whatsapp: ClaimedWhatsApp | null }
  | { kind: 'not_found' }
  | { kind: 'refused'; status: number; code: string; message: string; params?: Record<string, unknown> }
  | { kind: 'changed'; current: CurrentText }
  | { kind: 'footer_changed'; current: CurrentText }
  | { kind: 'signature_changed'; current: CurrentText }
  | { kind: 'sanctions_blocked'; reason: string; hits: HitView[]; noReviewer: boolean };
/** The footer snapshot stored with the draft (migration 0043): what the Send route builds the HTML part and the cid logo from. */
export interface ClaimedFooter { text: string; html: string; logo: { key: string; sha256: string; type: string } | null }
export interface ClaimedMessage { id: string; rfqId: string; kind: string; to: string[]; cc: string[]; subject: string; body: string; language: string; inReplyTo: string | null; references: string[]; reference: string; footer: ClaimedFooter | null; channel: 'email' | 'whatsapp' }
export interface MailboxToUse { id: string; provider: 'google' | 'microsoft' | 'imap'; address: string; row: Record<string, any> }
/**
 * Round 4.3 (decisions 67 to 69): a draft whose channel is 'whatsapp' goes to the RFQ's OWN customer number (the number its chat came from: Meta verified it, as a verified mail sender is). Inside the 24-hour
 * window it goes as a session message (the quotation: the PDF with "Accept" and "Ask a question"); outside it ONLY as its approved template, word for word, with a recorded opt-in, and never after STOP.
 */
export interface ClaimedWhatsApp { partyId: string; as: 'free' | 'template'; template: string | null; params: string[] }
const WA_REFUSAL: Record<SendRefusal, string> = {
  line_off: 'The WhatsApp customer line is switched off. Nothing was sent.',
  window_closed: 'The customer last wrote more than 24 hours ago. Only an approved template can be sent now.',
  stopped: 'The customer asked to stop WhatsApp messages. Nothing can be sent to them until they write again.',
  no_opt_in: 'The 24-hour window is closed and no opt-in is recorded for this number, so the template cannot be sent. Record the customer’s opt-in first, or wait for them to write.',
  template_not_approved: 'The 24-hour window is closed and this message’s template is not approved by Meta yet, so it cannot be sent.',
  template_held: 'The 24-hour window is closed and Meta re-classified, paused or rated this template low, so it is not sent until the Admin looks at it.',
  templates_off: 'Templates are switched off on this line until the Admin looks at it. Nothing was sent.',
};

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const refuse = (status: number, code: string, message: string, params?: Record<string, unknown>): Prepared => ({ kind: 'refused', status, code, message, params });

export async function prepareSend(tx: Tx, a: { rfqId: string; messageId: string; userId: string; contentHash: string; now?: Date }): Promise<Prepared> {
  const now = a.now ?? new Date();
  const m = (await tx.query(`SELECT m.*, r.wa_party_id FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id WHERE m.id = $1 AND m.rfq_id = $2 FOR UPDATE OF m`, [a.messageId, a.rfqId])).rows[0];
  if (!m) return { kind: 'not_found' };
  if (m.status === 'sending') return refuse(409, 'already_sending', 'This message is already being sent.');
  if (m.status === 'sent') return refuse(409, 'already_sent', 'This message was already sent.');
  if (m.status !== 'draft') return refuse(409, 'not_a_draft', m.status === 'failed' ? 'This message failed to send. Open it again to decide whether to retry.' : 'This message is not a draft, so it cannot be sent.');
  const attachmentSha = await attachmentShaFor(tx, m.id);
  const stored = messageHash({ ...m, to_addrs: m.to_addrs, cc_addrs: m.cc_addrs, subject: m.subject, body: m.body, attachment_sha256: attachmentSha });
  const wa = m.channel === 'whatsapp';
  const current = (): CurrentText => ({ to: m.to_addrs, cc: m.cc_addrs, subject: m.subject, body: wa ? m.wa_body : m.body, hash: stored });
  if (a.contentHash !== stored) return { kind: 'changed', current: current() };
  // The footer is the SENDER'S OWN and is stored with the draft. When the sender's footer is not the one the draft carries (they changed it, or another person made the draft), nothing is sent until they
  // have read the draft again (POST .../footer/refresh puts the CURRENT footer on it and gives a new hash).
  // no email footer goes on WhatsApp (REVIEW-LATER 4.2): the footer check is for mail only
  if (!wa && await footerChanged(tx, m, a.userId)) return { kind: 'footer_changed', current: current() };

  const to: string[] = m.to_addrs, cc: string[] = m.cc_addrs;
  const bad = [...to, ...cc].find((x) => !EMAIL.test(x));
  if (!wa && (!to.length || bad)) return refuse(422, 'bad_recipient', bad ? `“${bad}” is not an email address.` : 'Add an address to send this to.');
  const rfq = (await tx.query(`SELECT reference, requested_by_email, forwarded_by_email, wa_party_id FROM rfq WHERE id = $1`, [a.rfqId])).rows[0];
  const partner = isPartnerKind(m.kind);
  // only a message to the customer goes on WhatsApp: a partner, a colleague or a hand-over never does
  if (wa && (partner || !isCustomerKind(m.kind))) return refuse(422, 'not_on_whatsapp', 'Only a message to the customer can go on WhatsApp.');
  // K5: the customer line sends only its own three templates, each with the one draft kind it belongs to (the quotation's carries the PDF: K6, its absence is refused below as no_pdf)
  if (wa && (!isCustomerTemplate(m.wa_template as string | null) || CUSTOMER_TEMPLATES[m.wa_template as keyof typeof CUSTOMER_TEMPLATES].kind !== m.kind)) return refuse(422, 'not_a_customer_template', 'This message has no customer template of its own, so it cannot go on WhatsApp.');
  if (m.kind === 'colleague_question') {
    // decision 48: a question to a colleague goes ONLY inside the company (a registered user, or an address on a company domain). It is checked again here, whatever edited the draft. It MAY name the customer: the
    // partner rule below is for partner kinds only.
    try { await mustBeInside(tx, [...to, ...cc]); } catch (e) {
      if (e instanceof ColleagueError) return refuse(422, 'outside_recipient', e.message, e.params);
      throw e;
    }
  }
  if (m.kind === 'handover') {
    // decision 66: a hand-over document goes ONLY inside the company (the "Ask a colleague" check, decision 48), checked again here whatever edited the draft; and only for an RFQ that is still won
    try { await mustBeInside(tx, [...to, ...cc]); } catch (e) {
      if (e instanceof ColleagueError) return refuse(422, 'outside_recipient', e.code === 'outside_address' ? HANDOVER_OUTSIDE : e.message, e.params);
      throw e;
    }
    const st = (await tx.query(`SELECT status FROM rfq WHERE id = $1`, [a.rfqId])).rows[0]?.status;
    if (st !== 'won') return refuse(409, 'not_won', 'This RFQ is no longer won, so its hand-over document is not sent. Make it again if the RFQ is won again.');
  }
  if (partner) {
    // The partner-facing rule runs again at send: text edited anywhere (the database too) that names the customer is refused.
    // the booking confirmation is the one partner message that shows the shipper and consignee (decision 16): the lines Spot rendered from the parties are taken out first, nothing else is
    const footerText = [m.footer_text ?? '', m.footer_html ? htmlToPlain(m.footer_html) : ''];
    try {
      if (m.kind === 'partner_booking') await assertNoCustomerBooking(tx, a.rfqId, { subject: m.subject, body: m.body, footer: footerText }, [...to, ...cc]);
      else await assertNoCustomer(tx, a.rfqId, [m.subject, m.body, ...footerText], [...to, ...cc]);
    } catch (e) {
      if (e instanceof SourcingError) return refuse(422, 'customer_in_partner_message', e.message);
      throw e;
    }
    if (m.kind === 'partner_protection') {
      // the protection document that goes is the CURRENT one: when the Owner replaced it after the draft was made, nothing is sent until the person has refreshed the draft and read it again
      const f = (await tx.query(`SELECT f.company_document_id, d.replaced_at FROM message_file f JOIN company_document d ON d.tenant_id = f.tenant_id AND d.id = f.company_document_id WHERE f.message_id = $1`, [m.id])).rows[0];
      if (!f) return refuse(409, 'no_document', 'This message has no protection document attached. Make the draft again.');
      const fn = (await tx.query(`SELECT filename FROM message_file WHERE message_id = $1`, [m.id])).rows[0]?.filename as string | undefined;
      try { if (fn) await assertNoCustomer(tx, a.rfqId, [fn]); } catch (e) {
        if (e instanceof SourcingError) return refuse(422, 'customer_in_partner_message', 'The file name of the protection document names the customer. Ask the Owner to rename the document.');
        throw e;
      }
      if (f.replaced_at) return refuse(409, 'document_replaced', 'The Owner replaced the protection document after this draft was made. Bring the draft to the current document, read it, then send.');
    }
    if (m.kind === 'partner_booking') {
      // the booking confirmation is sent only when its leg's protection step is over, the partner's reply (if any) was read and the shipper and consignee are named and checked by a person
      const leg = (await tx.query(`SELECT * FROM booking_leg WHERE confirmation_message_id = $1`, [m.id])).rows[0];
      const why = leg ? await bookingBlocked(tx, leg) : 'This booking confirmation does not belong to a booking step of a won RFQ.';
      if (why) return refuse(409, 'booking_blocked', why);
    }
  } else if (m.recipient_basis === 'customer' && !wa) {
    const inside = [rfq.requested_by_email, rfq.forwarded_by_email].filter(Boolean).map((x: string) => x.toLowerCase());
    const hit = to.find((x) => inside.includes(x.toLowerCase()));
    if (hit) return refuse(422, 'inside_recipient', `${hit} is the person inside the company who passed this RFQ on, not the customer. Address it to the customer, or choose “send to the requester” on the RFQ.`);
  }
  // (a forward the user writes himself is plain mail, to anyone: decision 42. An `rfq_forward` draft is no longer made from the inbox.)
  if (!wa && (isCustomerKind(m.kind) || m.kind === 'rfq_forward')) {
    // "address not confirmed": a customer address that did not come from a verified sender is not written to until a person confirms it (one click on the RFQ page)
    const hit = await unconfirmedCustomerRecipient(tx, a.rfqId, [...to, ...cc]);
    if (hit) {
      await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.blocked', data: { kind: m.kind, why: 'address_not_confirmed' } });
      return refuse(409, 'address_not_confirmed', ADDRESS_NOT_CONFIRMED, { address: hit });
    }
  }
  if (m.kind === 'quotation') {
    const q = (await tx.query(`SELECT status, to_char(valid_until, 'YYYY-MM-DD') AS valid_until FROM customer_quote WHERE message_id = $1 ORDER BY version DESC LIMIT 1`, [m.id])).rows[0];
    if (!q || q.status !== 'draft') return refuse(409, 'quotation_not_current', 'This quotation was replaced or withdrawn. Open the current one.');
    if (q.valid_until < now.toISOString().slice(0, 10)) return refuse(409, 'quotation_expired', 'This quotation is past its validity date. Make a new one.');
    // A manager's approval, evaluated HERE, at send, whatever changed the quotation and however it got here (docs/plans/ROLES.md 7.3): every kind the terms need must have an approved row with the hash the terms
    // have now. Requests that no longer fit the manager or the terms are cancelled and the missing ones asked first (what is written stays: this function returns the reason, it never throws for a no).
    const cur = (await tx.query(`SELECT id FROM customer_quote WHERE message_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [m.id])).rows[0];
    // a REVISED quotation (an earlier version is the sent one) rests on the comparison of the changed request: a draft whose option was set aside by a later change or comparison is not sent (decision 53)
    const stale = (await tx.query(
      `SELECT 1 FROM customer_quote q JOIN quote_option o ON o.id = q.option_id AND o.tenant_id = q.tenant_id
        WHERE q.id = $1 AND o.status <> 'current' AND EXISTS (SELECT 1 FROM customer_quote e WHERE e.rfq_id = q.rfq_id AND e.tenant_id = q.tenant_id AND e.status = 'sent' AND e.version < q.version)`, [cur.id])).rowCount;
    if (stale) return refuse(409, 'quotation_not_current', 'The request or the prices changed after this new version was made. Make the new version again.');
    await reconcileApprovals(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, now });
    await ensureApprovals(tx, { quoteId: cur.id, actor: `user:${a.userId}`, now });
    const ap = await draftApproval(tx, m.id);
    if (ap?.blocked) {
      await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.blocked', data: { kind: m.kind, why: 'waiting_for_approval' } });
      return refuse(409, 'waiting_for_approval', ap.code === 'approval_declined' ? 'The manager declined this quotation as it is. Change the terms, or ask again with a note.' : ap.waitingFor ? 'Waiting for approval by {name}.' : 'Waiting for approval.', { name: ap.waitingFor, waitingFor: ap.waitingFor, code: ap.code, needs: ap.needs });
    }
  }

  // the email signature is for mail; on WhatsApp the person sends exactly the words shown
  const sig = wa ? { changed: false as const } : await addSignatureForSend(tx, m.id, a.userId);
  if (sig.changed) return { kind: 'signature_changed', current: { to, cc, subject: m.subject, body: sig.body, hash: sig.hash } };

  const guard = await sanctionsGuard(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, now });
  if (!guard.ok) {
    await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.blocked', data: { kind: m.kind, why: 'sanctions' } });
    return { kind: 'sanctions_blocked', reason: guard.reason, hits: guard.hits, noReviewer: guard.noReviewer };
  }

  let mailbox: MailboxToUse | null = null;
  let whatsapp: ClaimedWhatsApp | null = null;
  if (wa) {
    // the number is the RFQ's own customer number, from its chat (a quotation never goes to a number a person typed); the window, the opt-in, the STOP and the template's approval are checked HERE, at send
    if (!rfq.wa_party_id) return refuse(409, 'no_whatsapp_number', 'This RFQ has no customer number on WhatsApp. Send it by email.');
    const target = await sendTarget(tx, rfq.wa_party_id);
    if (!target) return refuse(409, 'no_whatsapp_number', 'This RFQ has no customer number on WhatsApp. Send it by email.');
    const check = await draftCheck(tx, target, m.wa_template ?? null, now);
    if (!check.ok) {
      await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.blocked', data: { kind: m.kind, why: `whatsapp_${check.code}` } });
      return refuse(409, `whatsapp_${check.code}`, WA_REFUSAL[check.code]);
    }
    let params: string[] = [];
    if (check.as === 'template') {
      // outside the window the approved template goes as Meta approved it: its words cannot be changed
      const words = await templateWords(tx, m);
      if (!words || words.text !== m.wa_body) return refuse(409, 'whatsapp_template_words', 'The 24-hour window is closed, so only the approved template can be sent, word for word. Put its words back, or wait for the customer to write.');
      params = words.params;
    }
    // the same hourly limit as mail (the owner's ruling, 8 Dec 2026): the company's send_hourly_cap, counted per person on the line (waHourlyCheck says why)
    const hour = await waHourlyCheck(tx, a.userId, now);
    if (!hour.ok) return refuse(429, 'hourly_cap', 'You already sent {cap} WhatsApp messages in the last hour. Try again later.', { cap: hour.cap });
    whatsapp = { partyId: target.partyId, as: check.as, template: check.as === 'template' ? m.wa_template : null, params };
  } else {
    const picked = await pickMailbox(tx, a.userId, m.mailbox_id);
    if ('refusal' in picked) return refuse(409, picked.refusal.code, picked.refusal.message);
    mailbox = picked;
    const cap = Number((await tx.query(`SELECT send_hourly_cap FROM company_setting`)).rows[0]?.send_hourly_cap ?? 30);
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [mailbox.id]);
    const used = Number((await tx.query(
      `SELECT count(*) AS n FROM rfq_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND coalesce(sent_at, claimed_at) > $2::timestamptz - interval '60 minutes'`, [mailbox.id, now])).rows[0].n);
    if (used >= cap) return refuse(429, 'hourly_cap', `This mailbox already sent ${cap} messages in the last hour. Try again later.`, { cap });
  }

  let attachment: { key: string; sha256: string; filename: string } | null = null;
  if (m.kind === 'quotation') {
    const q = (await tx.query(`SELECT pdf_key, pdf_sha256, version FROM customer_quote WHERE message_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [m.id])).rows[0];
    if (!q?.pdf_key || !q.pdf_sha256) return refuse(409, 'no_pdf', 'The quotation has no PDF. Make the draft again.');
    attachment = { key: q.pdf_key, sha256: String(q.pdf_sha256).trim(), filename: `Quotation-${rfq.reference}-v${q.version}.pdf` };
  }
  if (m.kind === 'partner_protection') {
    const f = (await tx.query(`SELECT d.object_key, d.filename, d.sha256 FROM message_file f JOIN company_document d ON d.tenant_id = f.tenant_id AND d.id = f.company_document_id WHERE f.message_id = $1`, [m.id])).rows[0];
    if (!f) return refuse(409, 'no_document', 'This message has no protection document attached. Make the draft again.');
    attachment = { key: f.object_key, sha256: String(f.sha256).trim(), filename: String(f.filename).replace(/[^A-Za-z0-9._ -]+/g, '_').slice(0, 120) || 'Partner-protection-document.pdf' };
  }
  if (m.kind === 'handover') {
    // the hand-over PDF made with the draft (decision 66): the exact bytes the person read (the Send route checks the sha256 again before attaching)
    const f = (await tx.query(`SELECT object_key, filename, sha256 FROM message_file WHERE message_id = $1 AND object_key IS NOT NULL`, [m.id])).rows[0];
    if (!f) return refuse(409, 'no_document', 'This message has no hand-over document attached. Make the draft again.');
    attachment = { key: f.object_key, sha256: String(f.sha256).trim(), filename: String(f.filename).replace(/[^A-Za-z0-9._ -]+/g, '_').slice(0, 120) || 'Handover.pdf' };
  }
  const claimed = await tx.query(
    `UPDATE rfq_message SET status = 'sending', claimed_at = $3, claimed_by = $2, mailbox_id = $4, error = NULL, updated_at = now() WHERE id = $1 AND status = 'draft' RETURNING id`, [m.id, a.userId, now, mailbox?.id ?? null]);
  if (!claimed.rowCount) return refuse(409, 'already_sending', 'This message is already being sent.');
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.send_claimed', entity: 'rfq_message', entityId: m.id, data: { kind: m.kind, ...(mailbox ? { mailbox: mailbox.id } : { channel: 'whatsapp', as: whatsapp!.as }) } });
  return {
    kind: 'claimed', hash: stored, attachment, warnings: guard.warnings, notScreened: guard.notScreened, mailbox, whatsapp,
    message: { id: m.id, rfqId: a.rfqId, kind: m.kind, to, cc, subject: m.subject, body: wa ? m.wa_body : m.body, language: m.language, inReplyTo: m.in_reply_to, references: m.references_ids ?? [], reference: rfq.reference, footer: wa ? null : footerOf(m), channel: wa ? 'whatsapp' : 'email' },
  };
}

/**
 * The mailbox a message goes from: the draft's own when it is the sender's personal mailbox, else the sender's own personal mailbox. A COMMON mailbox is read-only and never sends.
 * The mailbox must be connected, allowed to send and not paused.
 */
export async function pickMailbox(tx: Tx, userId: string, draftMailboxId: string | null): Promise<MailboxToUse | { refusal: { code: string; message: string } }> {
  const own = (await tx.query(`SELECT * FROM mailbox WHERE user_id = $1 AND kind = 'personal' AND status <> 'disconnected' ORDER BY (id = $2) DESC, connected_at LIMIT 5`, [userId, draftMailboxId])).rows;
  if (!own.length) {
    const common = draftMailboxId ? (await tx.query(`SELECT 1 FROM mailbox WHERE id = $1 AND kind = 'common'`, [draftMailboxId])).rowCount : 0;
    return { refusal: { code: common ? 'common_mailbox_read_only' : 'no_mailbox', message: common
      ? 'The company’s common mailbox is read-only and never sends. Connect your own mailbox and allow sending, then send from it.'
      : 'You have no mailbox connected. Connect your own mailbox and allow sending, then send from it.' } };
  }
  const usable = own.find((x) => x.send_allowed && !x.send_paused && x.status === 'connected');
  if (!usable) {
    const first = own[0]!;
    if (first.status === 'reconnect_needed') return { refusal: { code: 'reconnect_needed', message: 'Your mailbox needs to be reconnected before it can send.' } };
    return { refusal: { code: 'send_not_allowed', message: first.send_paused ? 'Sending from your mailbox is paused.' : 'Your mailbox has not been allowed to send. Allow sending on the Mailboxes page, then send.' } };
  }
  return { id: usable.id, provider: usable.provider, address: usable.address, row: usable };
}

/**
 * The quotation draft of a mail that went out becomes SENT (the one place both "the server accepted it" and "the person confirmed it went" end up). When an EARLIER version is still the sent one (decision 53: this is the revised
 * quotation), that version is marked replaced by this one in the same step: status 'superseded', replaced_by_version, replaced_at; it stays on record and can still be opened. The revision is over.
 */
async function markQuotationSent(tx: Tx, a: { rfqId: string; messageId: string; actor: string; now: Date }): Promise<void> {
  const q = (await tx.query(`SELECT id, version, margin_pct FROM customer_quote WHERE message_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1 FOR UPDATE`, [a.messageId])).rows[0] as { id: string; version: number; margin_pct: string } | undefined;
  if (!q) return;
  const earlier = (await tx.query(
    `UPDATE customer_quote SET status = 'superseded', replaced_by_version = $2, replaced_at = $3 WHERE rfq_id = $1 AND status = 'sent' AND version < $2 RETURNING id, version`, [a.rfqId, q.version, a.now])).rows as Array<{ id: string; version: number }>;
  await tx.query(`UPDATE customer_quote SET status = 'sent', sent_at = $2 WHERE id = $1`, [q.id, a.now]);
  // decision 77: the margin actually quoted is remembered for this coordinator, this customer and this lane (only here, when the quotation is SENT: never from a draft or a declined approval)
  await rememberQuotedMargin(tx, { rfqId: a.rfqId, userId: a.actor.replace(/^user:/, ''), marginPct: Number(q.margin_pct) });
  await tx.query(`UPDATE rfq SET stage = 'awaiting', updated_at = now() WHERE id = $1 AND stage IN ('quote', 'compare', 'sourcing', 'awaiting')`, [a.rfqId]);
  await closeRevision(tx, a.rfqId);
  for (const e of earlier) {
    await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'quotation.replaced', data: { version: e.version, replaced_by_version: q.version } });
    await audit(tx, { actor: a.actor, action: 'quotation.replaced', entity: 'customer_quote', entityId: e.id, data: { version: e.version, replaced_by_version: q.version, by: q.id } });
  }
}

/** The mail server accepted it. */
export async function recordSent(tx: Tx, a: { messageId: string; rfqId: string; userId: string; kind: string; to: string[]; hash: string; providerMessageId: string | null; rfcMessageId: string; rfcMessageIdHash: string; mailboxId?: string | null; now?: Date }): Promise<void> {
  const now = a.now ?? new Date();
  await tx.query(
    `UPDATE rfq_message SET status = 'sent', sent_at = $2, provider_message_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5, content_hash = $6, approved_by = $7, error = NULL, updated_at = now() WHERE id = $1`,
    [a.messageId, now, a.providerMessageId, a.rfcMessageId, a.rfcMessageIdHash, a.hash, a.userId]);
  // the customer's (or partner's) reply to this mail links back to the RFQ by this key
  await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash, role) VALUES (app_current_tenant(), $1, 'message_id', $2, 'sent') ON CONFLICT (tenant_id, kind, key_hash) DO NOTHING`, [a.rfqId, a.rfcMessageIdHash]);
  if (a.kind === 'quotation') {
    await markQuotationSent(tx, { rfqId: a.rfqId, messageId: a.messageId, actor: `user:${a.userId}`, now });
  }
  // the sent mail joins the RFQ's bunch: identifiers only (the provider's id when it gave one we can fetch with, else the Message-ID header), never a subject, a recipient or text
  const box = a.mailboxId ? (await tx.query(`SELECT provider FROM mailbox WHERE id = $1`, [a.mailboxId])).rows[0] : null;
  if (box && (a.providerMessageId || a.rfcMessageId)) {
    const fetchable = box.provider !== 'imap' && !!a.providerMessageId && !a.providerMessageId.startsWith('<') && !a.providerMessageId.startsWith('fake-') && !a.providerMessageId.startsWith('sample:');
    await tx.query(
      `INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, message_id_header, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, 'sent', 'out', $5) ON CONFLICT DO NOTHING`,
      [a.rfqId, a.mailboxId, fetchable ? a.providerMessageId : null, a.rfcMessageId.slice(0, 300), now]);
  }
  await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.sent', data: { kind: a.kind, recipients: a.to.length } });
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.sent', entity: 'rfq_message', entityId: a.messageId, data: { kind: a.kind, rfc_message_id_hash: a.rfcMessageIdHash } });
  // review log R24: the person read the draft the PRODUCT prepared and pressed Send (every rfq_message is product-prepared; mail the user writes himself never passes here: decision 42). Logged only.
  await recordReview(tx, { kind: 'send', actor: `user:${a.userId}`, field: a.kind, rfqId: a.rfqId, systemAnswer: null, personAnswer: 'sent' });
}

/**
 * Meta took the WhatsApp message (round 4.3): the draft is SENT, the quotation sent exactly as an email one is (markQuotationSent: the same state change, once), and the chat gets the outgoing message as the person
 * read it (sealed words, the hash, the template's name, who pressed Send). Replies to it join the RFQ by its message id (the chat sorter's reply context).
 */
export async function recordSentWhatsApp(tx: Tx, a: { messageId: string; rfqId: string; userId: string; kind: string; hash: string; wamid: string; partyId: string; text: string; as: 'free' | 'template'; template: string | null; now?: Date }): Promise<void> {
  const now = a.now ?? new Date();
  await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2, provider_message_id = $3, content_hash = $4, approved_by = $5, error = NULL, updated_at = now() WHERE id = $1`, [a.messageId, now, a.wamid.slice(0, 300), a.hash, a.userId]);
  if (a.kind === 'quotation') await markQuotationSent(tx, { rfqId: a.rfqId, messageId: a.messageId, actor: `user:${a.userId}`, now });
  await recordOutgoing(tx, { partyId: a.partyId, wamid: a.wamid, kind: a.as === 'template' ? 'template' : a.kind === 'quotation' ? 'interactive' : 'text', text: a.text, userId: a.userId, template: a.template, contentHash: a.hash, rfqId: a.rfqId, rfqMessageId: a.messageId, now });
  await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.sent', data: { kind: a.kind, channel: 'whatsapp', as: a.as, ...(a.template ? { template: a.template } : {}) } });
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.sent', entity: 'rfq_message', entityId: a.messageId, data: { kind: a.kind, channel: 'whatsapp', hash: a.hash } });
  await recordReview(tx, { kind: 'send', actor: `user:${a.userId}`, field: a.kind, rfqId: a.rfqId, systemAnswer: null, personAnswer: 'sent' });
}

/** It did not go: status 'failed' with a short reason (never the mail text), the claim released. A person decides whether to try again (reopenFailed). */
export async function recordFailed(tx: Tx, a: { messageId: string; rfqId: string; userId: string; kind: string; error: string }): Promise<void> {
  await tx.query(`UPDATE rfq_message SET status = 'failed', error = $2, claimed_at = NULL, claimed_by = NULL, updated_at = now() WHERE id = $1 AND status = 'sending'`, [a.messageId, a.error.slice(0, 200)]);
  await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.failed', data: { kind: a.kind } });
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.failed', entity: 'rfq_message', entityId: a.messageId, data: { kind: a.kind, error: a.error.slice(0, 200) } });
}

/** A person decided to try a failed message again: it is a draft once more (it may have reached the recipient, so they are told). */
export async function reopenFailed(tx: Tx, a: { messageId: string; rfqId: string; userId: string }): Promise<boolean> {
  const r = await tx.query(`UPDATE rfq_message SET status = 'draft', error = NULL, updated_at = now() WHERE id = $1 AND rfq_id = $2 AND status = 'failed' RETURNING kind`, [a.messageId, a.rfqId]);
  if (!r.rowCount) return false;
  await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.reopened', data: { kind: r.rows[0].kind } });
  return true;
}

/**
 * A message stuck in 'sending' (see stuck.ts): a PERSON says what happened. Both routes refuse before the wait is over, and refuse anything that is not 'sending'.
 * Nothing is sent or retried here: "it went" only records, "it did not go" only makes a draft again (the hash and every send check apply at the next Send).
 */
export type Released = { kind: 'ok'; kind_of_message: string } | { kind: 'not_found' } | { kind: 'not_sending' } | { kind: 'too_early'; waitSeconds: number };
async function lockStuck(tx: Tx, a: { messageId: string; rfqId: string; now: Date; afterMs?: number }): Promise<{ row: Record<string, any> } | Released> {
  const m = (await tx.query(`SELECT m.*, r.wa_party_id FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id WHERE m.id = $1 AND m.rfq_id = $2 FOR UPDATE OF m`, [a.messageId, a.rfqId])).rows[0];
  if (!m) return { kind: 'not_found' };
  if (m.status !== 'sending' || !m.claimed_at) return { kind: 'not_sending' };
  const wait = stuckAfterMs(a.afterMs);
  const left = new Date(m.claimed_at).getTime() + wait - a.now.getTime();
  if (left > 0) return { kind: 'too_early', waitSeconds: Math.ceil(left / 1000) };
  return { row: m };
}

/** "It went": the person checked their Sent folder. Recorded as sent now (sent_at), the quotation as sent, the timeline says sent, and the audit says a person confirmed it. */
export async function markSentByPerson(tx: Tx, a: { messageId: string; rfqId: string; userId: string; now?: Date; afterMs?: number }): Promise<Released> {
  const now = a.now ?? new Date();
  const l = await lockStuck(tx, { ...a, now });
  if (!('row' in l)) return l;
  const m = l.row;
  const hash = messageHash({ ...m, to_addrs: m.to_addrs, cc_addrs: m.cc_addrs, subject: m.subject, body: m.body, attachment_sha256: await attachmentShaFor(tx, m.id) });
  await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2, content_hash = $3, approved_by = coalesce(claimed_by, $4), error = NULL, updated_at = now() WHERE id = $1`, [m.id, now, hash, a.userId]);
  if (m.kind === 'quotation') {
    await markQuotationSent(tx, { rfqId: a.rfqId, messageId: m.id, actor: `user:${a.userId}`, now });
  }
  await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.sent', data: { kind: m.kind, recipients: (m.to_addrs as string[]).length, confirmed_by_person: true } });
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.marked_sent', entity: 'rfq_message', entityId: m.id, data: { kind: m.kind, claimed_by: m.claimed_by ?? null } });
  return { kind: 'ok', kind_of_message: m.kind };
}

/** "It did not go": a draft again, the claim cleared, the text untouched. The person presses Send as always (hash, signature, sanctions and mailbox checks apply again). */
export async function releaseToDraft(tx: Tx, a: { messageId: string; rfqId: string; userId: string; now?: Date; afterMs?: number }): Promise<Released> {
  const now = a.now ?? new Date();
  const l = await lockStuck(tx, { ...a, now });
  if (!('row' in l)) return l;
  const m = l.row;
  await tx.query(`UPDATE rfq_message SET status = 'draft', claimed_at = NULL, claimed_by = NULL, error = NULL, updated_at = now() WHERE id = $1 AND status = 'sending'`, [m.id]);
  await addTimeline(tx, { rfqId: a.rfqId, actor: `user:${a.userId}`, kind: 'message.reopened', data: { kind: m.kind, from: 'sending' } });
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.released_to_draft', entity: 'rfq_message', entityId: m.id, data: { kind: m.kind, claimed_by: m.claimed_by ?? null } });
  return { kind: 'ok', kind_of_message: m.kind };
}

/** The footer stored with a draft, or null. */
export function footerOf(m: Record<string, any>): ClaimedFooter | null {
  if (m.footer_version == null) return null;
  return { text: String(m.footer_text ?? ''), html: String(m.footer_html ?? ''), logo: m.footer_logo_key ? { key: m.footer_logo_key, sha256: String(m.footer_logo_sha256 ?? '').trim(), type: String(m.footer_logo_type ?? 'image/png') } : null };
}

export const htmlToPlain = (h: string) => h.replace(/<[^>]*>/g, ' ');

/** The kind the footer code knows a message by. */
export const footerKindOf = (kind: string): FooterDraftKind => `rfq.${kind}` as FooterDraftKind;

/**
 * Has the SENDER's footer changed since this draft took its snapshot? True when the draft's footer is not the sender's CURRENT footer for this kind of message: another person's footer, an older version,
 * a footer added after the draft was made, or a footer removed. No footer on either side is "not changed".
 */
export async function footerChanged(tx: Tx, m: Record<string, any>, userId: string): Promise<boolean> {
  const cur = await footerSnapshot(footerKindOf(m.kind), userId, { tx });
  if (!cur) return m.footer_version != null;
  return m.footer_version == null || m.footer_user_id !== userId || m.footer_version !== cur.version;
}

export type Refreshed = { kind: 'ok' } | { kind: 'not_found' } | { kind: 'not_draft'; status: string } | { kind: 'customer_in_footer'; message: string };

/**
 * "Read it again" after a footer change: puts the sender's CURRENT footer on the draft (or takes it off when they have none now), records when (footer_read_at) and returns. The draft's words are not touched;
 * the hash changes (it covers the footer), so the next Send click must carry the hash of what the person now reads. A partner message is checked for the customer's name first: the footer is part of the
 * partner text, so the same rule applies to it (the refresh is refused and the draft left as it was).
 */
export async function refreshFooter(tx: Tx, a: { rfqId: string; messageId: string; userId: string }): Promise<Refreshed> {
  const m = (await tx.query(`SELECT m.*, r.wa_party_id FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id WHERE m.id = $1 AND m.rfq_id = $2 FOR UPDATE OF m`, [a.messageId, a.rfqId])).rows[0];
  if (!m) return { kind: 'not_found' };
  if (m.status !== 'draft') return { kind: 'not_draft', status: m.status };
  const snap = await footerSnapshot(footerKindOf(m.kind), a.userId, { tx });
  if (snap && isPartnerKind(m.kind)) {
    try {
      // the booking confirmation keeps its one narrow exception (the party names of its own block); the footer itself is checked plainly
      if (m.kind === 'partner_booking') await assertNoCustomerBooking(tx, a.rfqId, { subject: m.subject, body: m.body, footer: [snap.text, htmlToPlain(snap.html)] }, [...m.to_addrs, ...m.cc_addrs]);
      else await assertNoCustomer(tx, a.rfqId, [m.subject, m.body, snap.text, htmlToPlain(snap.html)], [...m.to_addrs, ...m.cc_addrs]);
    } catch (e) {
      if (e instanceof SourcingError) return { kind: 'customer_in_footer', message: e.message };
      throw e;
    }
  }
  await tx.query(`UPDATE rfq_message SET footer_user_id = NULL, footer_version = NULL, footer_text = NULL, footer_html = NULL, footer_logo_key = NULL, footer_logo_type = NULL, footer_logo_sha256 = NULL WHERE id = $1`, [m.id]);
  if (snap) await stampFooter(tx, m.id, footerKindOf(m.kind), a.userId);
  await tx.query(`UPDATE rfq_message SET footer_read_at = now(), updated_at = now() WHERE id = $1`, [m.id]);
  await audit(tx, { actor: `user:${a.userId}`, action: 'message.footer_refreshed', entity: 'rfq_message', entityId: m.id, data: { kind: m.kind, version: snap?.version ?? null } });
  return { kind: 'ok' };
}
