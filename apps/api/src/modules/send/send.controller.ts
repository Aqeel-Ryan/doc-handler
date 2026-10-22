import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { z } from 'zod';
import { can, isCustomerRecipient, isParticipant } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { assertMayMessage, OutboundBlocked } from '@marsa/kernel';
import { buildRfc822, contentHash, decryptTokens, Gmail, googleConfig, hashMessageId, normaliseAddress, ReconnectNeeded, SEND_SCOPE, encryptTokens } from '@marsa/mail';
import { queries, sandboxOn, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse } from '../../common/http.ts';
import { Need, recordDenial, requireCan } from '../../common/permission.guard.ts';
import { visibleFinding } from '../../common/visibility.ts';
import * as outbound from './outbound.ts';

/**
 * Sending. THE ONLY CODE PATH THAT SENDS: POST /messages/:id/send, by a signed-in person, for one message
 * they prepared and saw. Nothing schedules a send; reminders only create drafts. apps/api/test/no-auto-send.unit.test.ts
 * proves no other file reaches Gmail's send.
 *
 *   prepare  → the server records exactly what will be sent and its content hash, the Sandbox redirection,
 *              and which recipients have never appeared on this shipment.
 *   send     → the person presents that hash (an edit means a new prepare), ticks new recipients,
 *              and the server sends once (idempotency key; double clicks and retries cannot send twice),
 *              within the hourly cap, unless sending is paused. Every send is recorded.
 * Sandbox (default ON; only the Owner switches it off, with a typed confirmation, in Settings) delivers to the
 * Owner's own address with "[SANDBOX]" in the subject.
 */

const Prepare = z.object({
  finding_id: z.string().uuid(),
  to: z.array(z.string().max(200)).min(1).max(20),
  cc: z.array(z.string().max(200)).max(20).default([]),
  subject: z.string().trim().min(1).max(300),
  body: z.string().min(1).max(20_000),
  idempotency_key: z.string().uuid(),
}).strict();
const Send = z.object({ content_hash: z.string().length(64), acknowledge_new_recipients: z.boolean().optional() }).strict();
const PREPARED_MINUTES = 30;

@Controller()
export class SendController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private person(req: AuthedRequest) {
    // Only a person can send. Service logins never can.
    if (!req.session) throw new ForbiddenException('Only a person can send a message.');
    return req.session;
  }

  /** Checks shared by prepare and send: who, which shipment, whether this message may go at all. */
  private async gate(req: AuthedRequest, findingId: string) {
    const f = await visibleFinding(this.deps, req, findingId);
    const onShipment = await withTenant(this.deps.db, req.tenantId, (tx) => isParticipant(tx, f.shipment_id, req.session?.userId));
    await requireCan(this.deps, req, 'message.approve_send', { isParticipant: onShipment, recipientIsCustomer: isCustomerRecipient(f.direction, f.owner_party_role) });
    try {
      assertMayMessage({ finding: { mode: f.mode as 'live', state: f.state }, shipment: { is_retrospective: f.is_retrospective }, recipientIsClient: true, humanApproved: true, tenantAutonomyGranted: false });
    } catch (e) {
      if (e instanceof OutboundBlocked) throw new ConflictException(`This message cannot be sent: ${e.reason}.`);
      throw e;
    }
    return f;
  }

  private async mailbox(req: AuthedRequest) {
    const u = this.person(req);
    const mb = await withTenant(this.deps.db, req.tenantId, (tx) => outbound.sendingMailbox(tx, u.userId));
    if (!mb || mb.status !== 'connected') throw new ConflictException('Connect your mailbox first (Account → Your email).');
    if (!mb.send_allowed || !(mb.scopes as string[]).includes(SEND_SCOPE)) throw new ConflictException('Allow MARSA to send from your mailbox first (Account → Your email).');
    if (mb.send_paused) throw new ConflictException('Sending is paused for this mailbox.');
    return mb;
  }

  /** What the compose screen starts from: the draft MARSA wrote, the suggested recipient, the sending mailbox. */
  @Need('message.draft')
  @Get('findings/:id/compose')
  async compose(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const f = await visibleFinding(this.deps, req, id);
    const file = await queries.shipmentFile(this.deps.db, req.tenantId, f.shipment_id, this.deps.rules);
    const finding = file?.findings.find((x) => x.id === id);
    if (!file || !finding) throw new NotFoundException();
    const status = await withTenant(this.deps.db, req.tenantId, async (tx) => ({
      sandbox: await sandboxOn(tx), owner: await outbound.ownerAddress(tx),
      mailbox: req.session ? await outbound.composeMailbox(tx, req.session.userId) : null,
    }));
    return {
      finding_id: id, shipment_id: f.shipment_id, reference: file.shipment.reference, title: finding.title,
      to: finding.owner_contact.email ? [finding.owner_contact.email] : [], to_name: finding.draft.to,
      subject: `${file.shipment.reference}: ${finding.title}`, body: finding.draft.text,
      sandbox: status.sandbox, sandbox_to: status.owner, mailbox: status.mailbox,
      can_send: can(req.principal, 'message.approve_send', { isParticipant: true, recipientIsCustomer: true }),
    };
  }

  @Need('message.approve_send')
  @Post('messages/prepare')
  @HttpCode(200)
  async prepare(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.person(req);
    const b = parse(Prepare, body);
    const f = await this.gate(req, b.finding_id);
    const mb = await this.mailbox(req);
    const to = b.to.map(normaliseAddress);
    const cc = b.cc.map(normaliseAddress);
    if (to.some((a) => !a) || cc.some((a) => !a)) throw new BadRequestException('One of the addresses is not an email address.');
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (await outbound.idempotencyKeyUsed(tx, b.idempotency_key)) throw new ConflictException('This confirmation was already used. Start again from the message.');
      const sandbox = await sandboxOn(tx);
      const owner = await outbound.ownerAddress(tx);
      if (sandbox && !owner) throw new ConflictException('Sandbox needs an Owner address to deliver to.');
      const known = await outbound.knownAddresses(tx, f.shipment_id);
      const newRecipients = [...to, ...cc].filter((a) => !known.has(a!)) as string[];
      const view = {
        from: mb.address as string, to: to as string[], cc: cc as string[], subject: b.subject, body: b.body, attachments: [] as string[], sandbox,
        delivered_to: sandbox ? [owner!] : (to as string[]), delivered_subject: sandbox ? `[SANDBOX] ${b.subject}` : b.subject,
      };
      const hash = contentHash(view);
      const id = await outbound.recordPrepared(tx, {
        shipmentId: f.shipment_id, findingId: f.id, mailboxId: mb.id, createdBy: `user:${u.userId}`, idempotencyKey: b.idempotency_key,
        from: view.from, to: view.to, cc: view.cc, subject: view.subject, body: view.body, contentHash: hash, newRecipients, sandbox,
        deliveredTo: view.delivered_to, deliveredSubject: view.delivered_subject,
      });
      return { id, content_hash: hash, ...view, delivered_cc: sandbox ? [] : view.cc, new_recipients: newRecipients };
    }));
  }

  /** A person pressed "Send now". Sends exactly what they confirmed, once. */
  @Need('message.approve_send')
  @Post('messages/:id/send')
  @HttpCode(200)
  async send(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const u = this.person(req);
    const b = parse(Send, body);
    const row = await withTenant(this.deps.db, req.tenantId, (tx) => outbound.outboundById(tx, id));
    if (!row || row.created_by !== `user:${u.userId}`) throw new NotFoundException();
    if (row.status === 'sent' || row.status === 'sending') return { id, status: row.status, sent_at: row.sent_at, sandbox: row.sandbox, delivered_to: row.delivered_to };
    if (row.status !== 'prepared') throw new ConflictException('This message could not be sent. Start again from the message.');
    if (Date.now() - new Date(row.prepared_at).getTime() > PREPARED_MINUTES * 60_000) throw new ConflictException('This confirmation is too old. Review the message again.');
    const recomputed = contentHash({ from: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, subject: row.subject, body: row.body, attachments: [], sandbox: row.sandbox, delivered_to: row.delivered_to, delivered_subject: row.delivered_subject });
    if (b.content_hash !== row.content_hash || recomputed !== row.content_hash) {
      await recordDenial(this.deps, req, 'message.approve_send', { reason: 'content_hash_mismatch', outbound: id });
      throw new ConflictException('The message changed after you reviewed it. Review it again before sending.');
    }
    if (row.new_recipients.length && !b.acknowledge_new_recipients) {
      throw new ConflictException(`Tick the box to confirm the new recipient${row.new_recipients.length > 1 ? 's' : ''}: ${row.new_recipients.join(', ')}.`);
    }
    // Fresh checks right before sending (state may have changed since prepare).
    await this.gate(req, row.finding_id);
    const mb = await this.mailbox(req);
    const sandboxNow = await withTenant(this.deps.db, req.tenantId, sandboxOn);
    if (sandboxNow !== row.sandbox) throw new ConflictException('Sandbox mode changed. Review the message again.');
    const cfg = googleConfig();
    if (!cfg) throw new ConflictException('Google is not set up yet.');

    const claimed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.claimForSending(tx, id, mb.id, mb.hourly_send_cap)));
    if (claimed === 'cap') throw new HttpException(`This mailbox already sent ${mb.hourly_send_cap} messages in the last hour. Try again later.`, 429);
    if (claimed === 'taken') {
      const now = await withTenant(this.deps.db, req.tenantId, (tx) => outbound.outboundStatus(tx, id));
      return { id, status: now.status, sent_at: now.sent_at, sandbox: row.sandbox, delivered_to: row.delivered_to };
    }

    const mime = buildRfc822({ from: row.from_addr, to: row.delivered_to, cc: row.sandbox ? [] : row.cc_addrs, subject: row.delivered_subject, body: row.body });
    try {
      const gmail = new Gmail(cfg, decryptTokens(mb.token_ciphertext), async (t) => {
        await withTenant(this.deps.db, req.tenantId, (tx) => outbound.saveMailboxTokens(tx, mb.id, encryptTokens(t)));
      });
      const sent = await gmail.sendRaw(mime.bytes);
      const rfcId = (await gmail.messageIdHeader(sent.id).catch(() => null)) ?? mime.messageId;
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markSent(
        tx, row, { id: sent.id, threadId: sent.threadId, rfcId, rfcIdHash: hashMessageId(rfcId) }, req.actor)));
      return { id, status: 'sent', sandbox: row.sandbox, delivered_to: row.delivered_to, provider_message_id: sent.id };
    } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markFailed(tx, id, e instanceof ReconnectNeeded ? 'reconnect needed' : 'send failed')));
      if (e instanceof ReconnectNeeded) {
        await withTenant(this.deps.db, req.tenantId, (tx) => outbound.markReconnectNeeded(tx, mb.id));
        throw new ConflictException('Google asked you to sign in again. Reconnect your mailbox, then send.');
      }
      throw new HttpException('The message was not sent: Google did not accept it. Nothing was sent twice.', 502);
    }
  }

  /** Messages sent through MARSA on a shipment (timeline and Waiting on others use the same rows). */
  @Need('shipment.view')
  @Get('shipments/:id/messages')
  list(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.deps.db, req.tenantId, (tx) => outbound.sentMessages(tx, id));
  }
}
