import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { buildRfc822, hashMessageId, MailProblem, ReconnectNeeded, renderEmailHtml } from '@spot/mail';
import { draftView, prepareSend, recordFailed, recordSent, reopenFailed, type ClaimedMessage, type MailboxToUse } from '@spot/quoting/send';
import { sha256Hex } from './bytes.ts';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { runOnRfq, UUID, visibleRfq, mustEdit } from '../quotation/rfq-access.ts';
import { DoorUnavailable, openDoor, storeFor } from './doors.ts';

/**
 * THE Send route: the only place in the product that puts a mail on the wire, and only inside a signed-in person's request, for a draft they read.
 * (apps/api/test/no-auto-send.unit.test.ts: no other file may call `.sendRaw(`, import the send door, or build a mail transport.)
 *
 *   1. the RFQ is visible (404) and editable by the person (403), and they may send (rfq.send);
 *   2. one transaction (prepareSend in @spot/quoting/send): the message is a draft of this RFQ; the hash is the one they read (409 changed_read_again); their signature is added at send
 *      and, if that changes the text, nothing is sent (409 signature_changed_show_again); the sanctions guard (409 sanctions_blocked); a partner message never names the customer (422);
 *      the mailbox is theirs and may send (a common mailbox never does); the hourly cap (429); then the CLAIM, an atomic UPDATE draft -> sending (a second click gets 409 already_sending);
 *   3. the mail is built (our own Message-ID, the PDF attached) and handed to the mailbox's door;
 *   4. a second transaction records the outcome: sent (with the ids replies link back by), or failed with a short reason and the claim released.
 */
const GRANT_KIND = 'email';
const MIME_PDF = 'application/pdf';

@Controller('rfqs/:id/messages/:mid')
export class SendController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** One message as the person reads it: text, hash to send, the PDF, and the sanctions lines. */
  @Get()
  async view(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string) {
    if (!UUID.test(mid)) throw notFound();
    const v = await runOnRfq(this.deps, req, id, false, (tx) => draftView(tx, id, mid, this.deps.now()));
    if (!v) throw notFound();
    return v;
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
      case 'changed': throw new Coded(409, 'changed_read_again', 'The message changed after you opened it. Read it again before sending.', { current: prepared.current });
      case 'signature_changed': throw new Coded(409, 'signature_changed_show_again', 'Your signature was added to the message. Read it again, then send.', { current: prepared.current });
      case 'sanctions_blocked': throw new Coded(409, 'sanctions_blocked', prepared.reason, { hits: prepared.hits });
      case 'claimed': break;
    }
    const { message, mailbox, attachment } = prepared;

    // 3: build the mail and hand it to the door.
    let sent: { providerMessageId: string | null; rfcId: string };
    try {
      let attached: Array<{ filename: string; contentType: string; bytes: Uint8Array }> = [];
      if (attachment) {
        const store = storeFor(this.deps);
        if (!store) throw new SendFailed('The quotation PDF could not be read (no file storage).');
        const bytes = await store.get(attachment.key);
        if (sha256Hex(bytes) !== attachment.sha256) throw new SendFailed('The quotation PDF is not the one you read. Nothing was sent.');
        attached = [{ filename: attachment.filename, contentType: MIME_PDF, bytes }];
      }
      sent = await this.deliver(req, message, mailbox, attached);
    } catch (e) {
      const known = e instanceof SendFailed || e instanceof DoorUnavailable;
      const reconnect = e instanceof ReconnectNeeded || (e instanceof MailProblem && e.kind === 'auth');
      const refused = e instanceof MailProblem && !reconnect;
      const reason = known ? e.message : reconnect ? 'The mailbox needs to be reconnected.' : refused ? 'The mail server did not accept the message.' : 'The mail was not sent.';   // short, never the mail text
      await withTenant(this.deps.db, req.tenantId, (tx) => recordFailed(tx, { messageId: mid, rfqId: id, userId, kind: message.kind, error: reason }));
      if (reconnect) await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = 'auth' WHERE id = $1`, [mailbox.id]));
      if (reconnect) throw new Coded(409, 'reconnect_needed', 'Your mailbox needs to be reconnected. Reconnect it, open the message again, then send.');
      throw new Coded(502, 'send_failed', known ? e.message : refused ? 'The mail server did not accept the message. Open it again to decide whether to retry.' : FAIL_GENERIC);
    }

    // 4: record.
    await withTenant(this.deps.db, req.tenantId, (tx) => recordSent(tx, {
      messageId: mid, rfqId: id, userId, kind: message.kind, to: message.to, hash: prepared.hash, providerMessageId: sent.providerMessageId, rfcMessageId: sent.rfcId, rfcMessageIdHash: hashMessageId(sent.rfcId), now: this.deps.now(),
    }));
    return { id: mid, status: 'sent', sentAt: this.deps.now(), to: message.to, warnings: prepared.warnings, notScreened: prepared.notScreened };
  }

  /** The one place a door is used. */
  private async deliver(req: AuthedRequest, m: ClaimedMessage, mb: MailboxToUse, attachments: Array<{ filename: string; contentType: string; bytes: Uint8Array }>): Promise<{ providerMessageId: string | null; rfcId: string }> {
    const door = openDoor(this.deps.db, req.tenantId, mb.row);
    const html = m.language === 'ar' || m.language === 'both' ? renderEmailHtml(m.body, m.language) : undefined;
    const mime = buildRfc822({ from: mb.address, to: m.to, cc: m.cc, subject: m.subject, body: m.body, html, inReplyTo: m.inReplyTo, references: m.references, attachments });
    const grant = { kind: GRANT_KIND, approvalId: `send:${m.id}` };
    const envelope = { from: mb.address, to: [...m.to, ...m.cc] };
    switch (door.kind) {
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
