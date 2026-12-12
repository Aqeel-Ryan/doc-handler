import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { assertNoPlaceholder, isSampleTenant, SAMPLE_NOT_SENT, SAMPLE_NO_WHATSAPP } from '@spot/kernel';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { buildRfc822, fetchLogo, FooterUnavailable, hashMessageId, LOGO_CID, MailProblem, ReconnectNeeded, renderEmailHtml } from '@spot/mail';
import { draftView, markSentByPerson, prepareSend, refreshFooter, recordFailed, recordSent, recordSentWhatsApp, releaseToDraft, reopenFailed, type Released, type ClaimedMessage, type ClaimedWhatsApp, type MailboxToUse } from '@spot/quoting/send';
import { lineAccess, quoteButtonId, QUOTE_BUTTONS, sendTarget, type WaOutgoing } from '@spot/intake/whatsapp';
import { onMessageSent } from '@spot/outcome/service';
import { sha256Hex } from './bytes.ts';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { runOnRfq, UUID, visibleRfq, mustEdit } from '../quotation/rfq-access.ts';
import { DoorUnavailable, openDoor, storeFor } from './doors.ts';
import { waDoor } from './wa-door.ts';

/**
 * THE Send route: the only place in the product that puts a mail on the wire, and only inside a signed-in person's request, for a draft they read.
 * (apps/api/test/no-auto-send.unit.test.ts: no other file may call `.sendRaw(`, import the send door, or build a mail transport.)
 *
 *   1. the RFQ is visible (404) and editable by the person (403), and they may send (rfq.send);
 *   2. one transaction (prepareSend in @spot/quoting/send): the message is a draft of this RFQ; the hash is the one they read (409 changed_read_again); their signature is added at send
 *      and, if that changes the text, nothing is sent (409 signature_changed_show_again); the sanctions guard (409 sanctions_blocked); a partner message never names the customer (422);
 *      a quotation, the customer questions or a customer reminder never goes to a customer address that is not confirmed (409 address_not_confirmed: it did not come from a verified sender);
 *      the mailbox is theirs and may send (a common mailbox never does); the hourly cap (429); then the CLAIM, an atomic UPDATE draft -> sending (a second click gets 409 already_sending);
 *   3. the mail is built (our own Message-ID, the PDF attached) and handed to the mailbox's door;
 *   4. a second transaction records the outcome: sent (with the ids replies link back by), or failed with a short reason and the claim released.
 * ROUND 4.3: the channel is a FIELD of the draft, not another route (decisions 67 to 69). A draft whose channel is 'whatsapp' passes the same checks and the same claim (prepareSend adds the WhatsApp ones: the RFQ's
 * own customer number, the 24-hour window, the template's approval, the recorded opt-in, STOP), then goes through the WhatsApp door instead of a mailbox: the quotation as the same PDF with "Accept" and
 * "Ask a question" (the button ids name the quotation, its version and the hash of what the person read).
 */
const GRANT_KIND = 'email';
/** What a sample company's "sent" mail records as the provider's id: it says plainly that nothing left (round 7.5). */
export const SAMPLE_SENT_ID = 'sample:not-sent';
const MIME_PDF = 'application/pdf';

@Controller('rfqs/:id/messages/:mid')
export class SendController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** One message as the person reads it: text, hash to send, the PDF, and the sanctions lines. */
  @Get()
  async view(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    if (!UUID.test(mid)) throw notFound();
    const v = await runOnRfq(this.deps, req, id, false, (tx) => draftView(tx, id, mid, this.deps.now(), req.session.id));
    if (!v) throw notFound();
    if ((v.kind === 'colleague_question' || v.kind === 'handover') && req.session.role === 'manager') throw notFound();   // a question to a colleague, or a hand-over mail, is mail: a Manager reads the RFQ, never its mail
    // the footer's logo, for the page to show under the words (read from the private store; never a public address). Without a logo, or when the store is down, the words are still shown.
    let logoDataUrl: string | null = null;
    if (v.footer?.logo) {
      const store = storeFor(this.deps);
      if (store) logoDataUrl = await fetchLogo(store, v.footer.logo).then((b) => `data:${v.footer!.logo!.type};base64,${Buffer.from(b).toString('base64')}`).catch(() => null);
    }
    return { ...v, footer: v.footer ? { ...v.footer, logoDataUrl } : null };
  }

  /**
   * "Read it again" after the footer changed (or was made by someone else): puts the CURRENT footer of the person pressing it on the draft, records that they re-read it, and gives the draft back with its new
   * hash. Their words are untouched. Only the sender of this RFQ may do it (the same rules as Send), and only for a draft. A partner message is refused when the footer names the customer (422).
   */
  @Post('footer/refresh') @HttpCode(200)
  async refresh(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    if (!UUID.test(mid)) throw notFound();
    const r = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to send for.');
      if (!can(req.session, 'rfq.send')) throw forbidden('You cannot send mail.');
      return refreshFooter(tx, { rfqId: id, messageId: mid, userId: req.session.id });
    });
    if (r.kind === 'not_found') throw notFound();
    if (r.kind === 'not_draft') throw new Coded(409, 'not_a_draft', 'This message is not a draft, so its footer cannot be changed.');
    if (r.kind === 'customer_in_footer') throw new Coded(422, 'customer_in_partner_message', r.message);
    return this.view(req, id, mid);
  }

  /** A person decided to try a failed message again: it is a draft once more. It may have reached the recipient, so nothing is sent until they press Send. */
  @Post('reopen') @HttpCode(200)
  async reopen(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    if (!UUID.test(mid)) throw notFound();
    const ok = await runOnRfq(this.deps, req, id, true, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM rfq_message WHERE id = $1 AND rfq_id = $2`, [mid, id])).rowCount) throw notFound();   // another RFQ's message is not there
      return reopenFailed(tx, { messageId: mid, rfqId: id, userId: req.session.id });
    });
    if (!ok) throw new Coded(409, 'not_failed', 'Only a message that failed to send can be opened again.');
    return { ok: true };
  }

  /**
   * A message stuck in 'sending' for longer than the wait (packages/quoting/src/send/stuck.ts): the person checked their Sent folder and says it went. Recorded as sent; nothing is sent.
   * Only someone who may send for this RFQ (same visibility and edit rules as Send). Before the wait is over: 409 too_early.
   */
  @Post('mark-sent') @HttpCode(200)
  async markSent(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    return this.decide(req, id, mid, async (tx) => {
      const r = await markSentByPerson(tx, { messageId: mid, rfqId: id, userId: req.session.id, now: this.deps.now() });
      if (r.kind === 'ok') await onMessageSent(tx, { messageId: mid, rfqId: id, userId: req.session.id, kind: r.kind_of_message, now: this.deps.now() });   // a booking confirmation the person says went confirms its leg
      return r;
    }, 'sent');
  }

  /** The same, but it did not go: a draft again with its text and the claim cleared. The person presses Send (every send check applies again). Nothing is retried. */
  @Post('release') @HttpCode(200)
  async release(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    return this.decide(req, id, mid, (tx) => releaseToDraft(tx, { messageId: mid, rfqId: id, userId: req.session.id, now: this.deps.now() }), 'draft');
  }

  private async decide(req: AuthedRequest, id: string, mid: string, act: (tx: import('@spot/db').Tx) => Promise<Released>, status: 'sent' | 'draft') {
    if (!UUID.test(mid)) throw notFound();
    const r = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to send for.');
      if (!can(req.session, 'rfq.send')) throw forbidden('You cannot send mail.');
      return act(tx);
    });
    switch (r.kind) {
      case 'not_found': throw notFound();
      case 'not_sending': throw new Coded(409, 'not_sending', 'This message is not waiting on a send, so there is nothing to decide.');
      case 'too_early': throw new Coded(409, 'too_early', 'The send may still be finishing. Wait a few minutes before you decide.', { waitSeconds: r.waitSeconds });
      case 'ok': return { id: mid, status };
    }
  }

  @Post('send') @HttpCode(200) @ViaAqeel('send')
  async send(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string, @Body() body: unknown) {
    if (!UUID.test(mid)) throw notFound();
    const b = parse(z.object({ content_hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(), body, 'Send needs the hash of the message you read.');
    const userId = req.session.id;

    // 1 + 2: checks and the claim, committed before any mail server is touched.
    const prepared = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to send for.');
      if (!can(req.session, 'rfq.send')) throw forbidden('You cannot send mail.');
      return prepareSend(tx, { rfqId: id, messageId: mid, userId, contentHash: b.content_hash, now: this.deps.now() });
    });
    switch (prepared.kind) {
      case 'not_found': throw notFound();
      case 'refused': throw new Coded(prepared.status, prepared.code, prepared.message, prepared.params ?? {});
      case 'footer_changed': throw new Coded(409, 'footer_changed', 'Your footer changed after this draft was made. Read the draft again, then send.', { current: prepared.current });
      case 'changed': throw new Coded(409, 'changed_read_again', 'The message changed after you opened it. Read it again before sending.', { current: prepared.current });
      case 'signature_changed': throw new Coded(409, 'signature_changed_show_again', 'Your signature was added to the message. Read it again, then send.', { current: prepared.current });
      case 'sanctions_blocked': throw new Coded(409, 'sanctions_blocked', prepared.reason, { hits: prepared.hits, noReviewer: prepared.noReviewer });
      case 'claimed': break;
    }
    const { message, mailbox, attachment } = prepared;
    if (prepared.whatsapp) return this.sendWhatsApp(req, id, mid, prepared.hash, message, attachment, prepared.whatsapp, { warnings: prepared.warnings, notScreened: prepared.notScreened });
    if (!mailbox) throw new Coded(409, 'no_mailbox', 'You have no mailbox connected. Connect your own mailbox and allow sending, then send from it.');

    // 3: build the mail and hand it to the door.
    let sent: { providerMessageId: string | null; rfcId: string };
    let handedOver = false;   // from here on the mail server may have taken the mail, even if we hear an error
    try {
      let attached: Array<{ filename: string; contentType: string; bytes: Uint8Array; contentId?: string }> = [];
      if (attachment) {
        const store = storeFor(this.deps);
        if (!store) throw new SendFailed('The quotation PDF could not be read (no file storage).');
        const bytes = await store.get(attachment.key).catch(() => { throw new SendFailed(PDF_UNREADABLE); });
        if (sha256Hex(bytes) !== attachment.sha256) throw new SendFailed('The quotation PDF is not the one you read. Nothing was sent.');
        attached = [{ filename: attachment.filename, contentType: MIME_PDF, bytes }];
      }
      // the footer's logo, from the private store, inside the mail as a cid picture (never a link). Storage down: nothing is sent and the draft stays as it is (failed, to be opened again).
      if (message.footer?.logo) {
        const store = storeFor(this.deps);
        if (!store) throw new SendFailed(LOGO_UNREADABLE);
        const bytes = await fetchLogo(store, message.footer.logo).catch((e) => { if (e instanceof FooterUnavailable) throw new SendFailed(LOGO_UNREADABLE); throw e; });
        attached = [...attached, { filename: message.footer.logo.type === 'image/png' ? 'logo.png' : 'logo.jpg', contentType: message.footer.logo.type, bytes, contentId: LOGO_CID }];
      }
      sent = await this.deliver(req, message, mailbox, attached, () => { handedOver = true; });
    } catch (e) {
      const known = e instanceof SendFailed || e instanceof DoorUnavailable;
      const reconnect = e instanceof ReconnectNeeded || (e instanceof MailProblem && e.kind === 'auth');
      // Refused before the mail was taken (a certificate, TLS or policy problem): it did not go. Anything else once the mail was handed over (a timeout, a dropped
      // connection, an unknown error) may have reached the recipient: the person is told so, and checks their Sent folder before trying again.
      const refused = e instanceof MailProblem && !reconnect && e.kind !== 'unreachable' && e.kind !== 'protocol';
      const unsure = !known && !reconnect && !refused && handedOver;
      const reason = known ? e.message : reconnect ? 'The mailbox needs to be reconnected.' : refused ? 'The mail server did not accept the message.' : unsure ? REASON_UNSURE : 'The mail was not sent.';   // short, never the mail text
      await withTenant(this.deps.db, req.tenantId, (tx) => recordFailed(tx, { messageId: mid, rfqId: id, userId, kind: message.kind, error: reason }));
      if (reconnect) await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = 'auth' WHERE id = $1`, [mailbox.id]));
      if (reconnect) throw new Coded(409, 'reconnect_needed', 'Your mailbox needs to be reconnected. Reconnect it, open the message again, then send.');
      if (unsure) throw new Coded(502, 'send_unsure', FAIL_UNSURE);
      throw new Coded(502, 'send_failed', known ? e.message : refused ? 'The mail server did not accept the message. Open it again to decide whether to retry.' : FAIL_GENERIC);
    }

    // 4: record. The mail server took the mail. If this write fails, the message stays claimed ('sending'): it can never be sent a second time from Spot,
    // and the person is told plainly that it went (FAILURE-BEHAVIOUR.md).
    try {
      await withTenant(this.deps.db, req.tenantId, async (tx) => {
        await recordSent(tx, {
          messageId: mid, rfqId: id, userId, kind: message.kind, to: message.to, hash: prepared.hash, providerMessageId: sent.providerMessageId, rfcMessageId: sent.rfcId, rfcMessageIdHash: hashMessageId(sent.rfcId), mailboxId: mailbox.id, now: this.deps.now(),
        });
        await onMessageSent(tx, { messageId: mid, rfqId: id, userId, kind: message.kind, now: this.deps.now() });   // the same transaction: a booking confirmation that went out confirms its leg
      });
    } catch (e) {
      console.error(`[send] message ${mid} was sent (provider id ${sent.providerMessageId ?? 'none'}) but could not be recorded: ${e instanceof Error ? e.message : 'failed'}`);
      throw new Coded(500, 'sent_not_recorded', SENT_NOT_RECORDED);
    }
    return { id: mid, status: 'sent', sentAt: this.deps.now(), to: message.to, warnings: prepared.warnings, notScreened: prepared.notScreened, ...(sent.providerMessageId === SAMPLE_SENT_ID ? { sample: true, note: SAMPLE_NOT_SENT } : {}) };
  }

  /** The WhatsApp half of the one Send route (the checks and the claim are already done and committed). Nothing here decides who may send what: prepareSend did. */
  private async sendWhatsApp(req: AuthedRequest, id: string, mid: string, hash: string, message: ClaimedMessage, attachment: { key: string; sha256: string; filename: string } | null, wa: ClaimedWhatsApp, extra: { warnings: string[]; notScreened: string | null }) {
    const userId = req.session.id;
    let wamid: string;
    try {
      if (await isSampleTenant(this.deps.db, req.tenantId)) throw new SendFailed(SAMPLE_NO_WHATSAPP);   // round 7.5: nothing leaves a sample company, whatever the line says
      const target = await withTenant(this.deps.db, req.tenantId, (tx) => sendTarget(tx, wa.partyId));
      const access = target ? lineAccess(target) : null;
      if (!target || !access) throw new SendFailed('The WhatsApp line cannot send right now (it is not connected on this server). Nothing was sent.');
      let document: { bytes: Uint8Array; filename: string; mime: 'application/pdf' } | null = null;
      if (attachment) {
        const store = storeFor(this.deps);
        if (!store) throw new SendFailed('The quotation PDF could not be read (no file storage).');
        const bytes = await store.get(attachment.key).catch(() => { throw new SendFailed(PDF_UNREADABLE); });
        if (sha256Hex(bytes) !== attachment.sha256) throw new SendFailed('The quotation PDF is not the one you read. Nothing was sent.');
        document = { bytes, filename: attachment.filename, mime: MIME_PDF };
      }
      assertNoPlaceholder('the WhatsApp door', [message.body]);   // name shield (decision 28): a placeholder never leaves
      const quote = message.kind === 'quotation' ? await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT id, version FROM customer_quote WHERE message_id = $1 ORDER BY version DESC LIMIT 1`, [mid])).rows[0] as { id: string; version: number } | undefined) : undefined;
      const buttonIds = quote ? QUOTE_BUTTONS.map((b) => quoteButtonId(quote.id, quote.version, hash, b.which)) : [];
      const out: WaOutgoing = wa.as === 'template'
        ? { kind: 'template', to: target.number, name: wa.template!, language: 'en', params: wa.params, document, buttonPayloads: buttonIds }
        : quote ? { kind: 'buttons', to: target.number, text: message.body, document, buttons: QUOTE_BUTTONS.map((b, i) => ({ id: buttonIds[i]!, title: b.title })) }
          : { kind: 'text', to: target.number, text: message.body };
      wamid = (await waDoor(this.deps).send(access, out)).wamid;
    } catch (e) {
      const reason = e instanceof SendFailed ? e.message : 'WhatsApp did not take the message.';
      await withTenant(this.deps.db, req.tenantId, (tx) => recordFailed(tx, { messageId: mid, rfqId: id, userId, kind: message.kind, error: reason }));
      throw new Coded(502, 'send_failed', e instanceof SendFailed ? e.message : 'WhatsApp did not take the message. Nothing was recorded as sent: open it again to decide whether to retry.');
    }
    try {
      await withTenant(this.deps.db, req.tenantId, async (tx) => {
        await recordSentWhatsApp(tx, { messageId: mid, rfqId: id, userId, kind: message.kind, hash, wamid, partyId: wa.partyId, text: message.body, as: wa.as, template: wa.template, now: this.deps.now() });
        await onMessageSent(tx, { messageId: mid, rfqId: id, userId, kind: message.kind, now: this.deps.now() });
      });
    } catch (e) {
      console.error(`[send] WhatsApp message ${mid} was sent but could not be recorded: ${e instanceof Error ? e.message : 'failed'}`);
      throw new Coded(500, 'sent_not_recorded', SENT_NOT_RECORDED);
    }
    return { id: mid, status: 'sent', sentAt: this.deps.now(), to: [], channel: 'whatsapp', as: wa.as, warnings: extra.warnings, notScreened: extra.notScreened };
  }

  /** The one place a door is used. */
  private async deliver(req: AuthedRequest, m: ClaimedMessage, mb: MailboxToUse, attachments: Array<{ filename: string; contentType: string; bytes: Uint8Array; contentId?: string }>, handingOver: () => void): Promise<{ providerMessageId: string | null; rfcId: string }> {
    assertNoPlaceholder('the send door', [m.subject, m.body, m.footer?.text]);   // name shield (decision 28): a placeholder never leaves in a mail
    const door = openDoor(this.deps.db, req.tenantId, mb.row);
    // Every mail goes as multipart/alternative: the plain text the person read, and the HTML made from the SAME words (renderEmailHtml: nothing added). The content hash covers the text, so it covers both.
    let html = renderEmailHtml(m.body, m.language === 'ar' || m.language === 'both' ? m.language : 'en');
    let text = m.body;
    // the sender's own footer, stored with the draft and covered by the hash the person read: after the words, in both parts ('-- ' then its lines in the text part)
    if (m.footer) {
      const f = m.footer.html;
      html = html.replace('</body>', () => `${f}</body>`);
      text = `${m.body.replace(/\s+$/, '')}\n\n-- \n${m.footer.text}`;
    }
    const mime = buildRfc822({ from: mb.address, to: m.to, cc: m.cc, subject: m.subject, body: text, html, inReplyTo: m.inReplyTo, references: m.references, attachments });
    const grant = { kind: GRANT_KIND, approvalId: `send:${m.id}` };
    const envelope = { from: mb.address, to: [...m.to, ...m.cc] };
    handingOver();
    switch (door.kind) {
      case 'sample': return { providerMessageId: SAMPLE_SENT_ID, rfcId: mime.messageId };   // the checks above ran on the real draft; nothing is handed to anything
      case 'fake': { const r = await door.sender.sendRaw(grant, mime.bytes, envelope); return { providerMessageId: r.id, rfcId: mime.messageId }; }
      case 'imap': {
        await door.sender.sendRaw(grant, mime.bytes, envelope);
        await door.sender.saveSentCopy(mime.bytes);
        return { providerMessageId: mime.messageId, rfcId: mime.messageId };
      }
      case 'microsoft': { const r = await door.sender.sendRaw(grant, mime.bytes); return { providerMessageId: r.id, rfcId: r.internetMessageId ?? mime.messageId }; }
      case 'google': { const r = await door.sender.sendRaw(grant, mime.bytes); return { providerMessageId: r.id, rfcId: mime.messageId }; }
    }
  }
}

class SendFailed extends Error {}
const FAIL_GENERIC = 'The mail was not sent. Nothing was recorded as sent: open it again to decide whether to retry.';
const LOGO_UNREADABLE = 'Your footer\u2019s logo could not be read from file storage. Nothing was sent. Try again in a few minutes.';
const PDF_UNREADABLE = 'The quotation PDF could not be read from file storage. Nothing was sent. Try again in a few minutes.';
const REASON_UNSURE = 'The mail server did not answer properly: the mail may have gone. Check your Sent folder before trying again.';
const FAIL_UNSURE = 'The mail server did not answer properly, so the mail may have gone. Check your Sent folder before you open it again and send.';
const SENT_NOT_RECORDED = 'The mail was sent, but Spot could not record it. Do not send it again: check your Sent folder. The message stays locked so it cannot go twice.';
