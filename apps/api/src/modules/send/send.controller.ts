import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { can, isCustomerRecipient, isParticipant, mayDoFileWork } from '@marsa/access';
import { withoutViewer, withTenant, type Tx } from '@marsa/db';
import { ApprovalError, ApprovalGate, assertMayMessage, audit, OutboundBlocked, pgApprovalStore, type ApprovalGrant, type ApprovalKind } from '@marsa/kernel';
import { buildRfc822, renderEmailHtml, contentHash, decryptTokens, Gmail, googleConfig, hashMessageId, MailProblem, MICROSOFT_SEND_SCOPE, microsoftConfig, normaliseAddress, ReconnectNeeded, SEND_SCOPE, encryptTokens, type ImapMailboxRow } from '@marsa/mail';
import { ImapSender, OutlookSender } from '@marsa/mail/send';
import { queries, type Deps } from '@marsa/module-consistency';
import { sanctions, claimJobMessage, signForSend, signSupplierRequestForSend, claimSupplierRequest, claimWhatsAppMessage, markJobMessageFailed, markSupplierRequestFailed, markSupplierRequestSent, markJobMessageSent, markWhatsAppSent, WorkflowError, type ThreadPlan } from '@marsa/module-workflow';
import { customerSendingOn, CUSTOMER_SENDING_OFF, customerWindow, planCustomerMessage, sendToCustomer, waTemplate, whatsAppFromEnv } from '@marsa/channels';
import { channelTransport } from '../whatsapp/whatsapp.controller.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse, workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial, requireCan } from '../../common/permission.guard.ts';
import { visibleFinding, visibleShipment } from '../../common/visibility.ts';
import * as outbound from './outbound.ts';
import { planCustomerSend, type SendMailbox } from './thread-send.ts';
import type { AttachmentRef } from './outbound.ts';
import { Core, InModule } from '../../common/module.guard.ts';

/**
 * Sending. THE ONLY CODE PATH THAT SENDS: POST /messages/:id/send, by a signed-in person, for one message
 * they prepared and saw. Nothing schedules a send; reminders only create drafts. apps/api/test/no-auto-send.unit.test.ts
 * proves no other file reaches Gmail's send.
 *
 *   prepare  → the server records exactly what will be sent and its content hash,
 *              and which recipients have never appeared on this shipment.
 *   send     → the person presents that hash (an edit means a new prepare), ticks new recipients,
 *              and the server sends once (idempotency key; double clicks and retries cannot send twice),
 *              within the hourly cap, unless sending is paused. Every send is recorded.
 * Google mailboxes send through Gmail; IMAP mailboxes (Zoho and others) through their SMTP server, then
 * save a copy in their Sent folder if that setting is on. Everything before delivery is the same.
 */

const Prepare = z.object({
  finding_id: z.string().uuid(),
  /** A request that names several problems: the others, on the same shipment (they all show as waiting on the reply). */
  also_finding_ids: z.array(z.string().uuid()).max(20).default([]),
  mailbox_id: z.string().uuid().optional(),
  to: z.array(z.string().max(200)).min(1).max(20),
  cc: z.array(z.string().max(200)).max(20).default([]),
  bcc: z.array(z.string().max(200)).max(20).default([]),
  subject: z.string().trim().min(1).max(300),
  body: z.string().min(1).max(20_000),
  attachment_ids: z.array(z.string().uuid()).max(10).default([]),
  idempotency_key: z.string().uuid(),
}).strict();
const SaveDraft = z.object({
  mailbox_id: z.string().uuid().nullable().optional(),
  to: z.array(z.string().max(200)).max(20).default([]),
  cc: z.array(z.string().max(200)).max(20).default([]),
  bcc: z.array(z.string().max(200)).max(20).default([]),
  subject: z.string().max(300).default(''),
  body: z.string().max(20_000).default(''),
  attachment_ids: z.array(z.string().uuid()).max(10).default([]),
}).strict();
const CopyBody = z.object({ text: z.string().min(1).max(20_000) }).strict();
/** Raw size of all attachments on one message. Mail servers commonly refuse more than 25 MB once encoded (about a third bigger). */
export const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;
const MB = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const Send = z.object({ content_hash: z.string().length(64), acknowledge_new_recipients: z.boolean().optional() }).strict();
const PREPARED_MINUTES = 30;
const SendJob = z.object({ content_hash: z.string().length(64), mailbox_id: z.string().uuid().optional(), start_new_thread: z.boolean().optional() }).strict();

/** The current file of each chosen document, on this shipment only. Refuses anything else and anything over the size limit. */
async function attachmentRefs(tx: Tx, shipmentId: string, ids: string[]): Promise<AttachmentRef[]> {
  if (!ids.length) return [];
  const rows = await outbound.currentFiles(tx, shipmentId, ids);
  if (rows.length !== new Set(ids).size) throw new BadRequestException('An attachment is not a document of this shipment.');
  const total = rows.reduce((n, r) => n + r.size_bytes, 0);
  if (total > MAX_ATTACHMENT_BYTES) throw new BadRequestException(`The attachments are ${MB(total)} in total; the limit is ${MB(MAX_ATTACHMENT_BYTES)}. Remove one.`);
  return ids.map((id) => rows.find((r) => r.document_id === id)!);
}
const attachmentKey = (a: AttachmentRef) => `${a.document_id}:${a.version_id}:${a.sha256}`;
/** An Arabic or two-language email goes out as text AND HTML, both made from the one approved text (packages/mail/src/html.ts). English stays plain text. */
const htmlFor = (m: { body: string; language?: string | null }) => (m.language === 'ar' || m.language === 'both' ? renderEmailHtml(m.body, m.language) : undefined);
const MIME_BY_EXT: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', tif: 'image/tiff', tiff: 'image/tiff', msg: 'application/vnd.ms-outlook', eml: 'message/rfc822' };
const mimeOf = (name: string) => MIME_BY_EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
@Core()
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
    // Chasing a shipper or consignee about a document problem is the shipment file's work (Operations, Customs).
    if (!mayDoFileWork(req.principal)) {
      await recordDenial(this.deps, req, 'message.approve_send', { reason: 'not_file_department' });
      throw new ForbiddenException('Document follow-up is done by Operations and Customs.');
    }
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

  /** The person pressing Send is the approval: record it against the exact content, spend it, and hand the adapter its grant. */
  private async grant(req: AuthedRequest, kind: ApprovalKind, subjectType: string, subjectId: string, contentHash: string): Promise<ApprovalGrant> {
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) =>
        new ApprovalGate(pgApprovalStore(tx), this.deps.now, undefined, sanctions.sanctionsGuard(tx)).approveAndConsume({ kind, subjectType, subjectId, contentHash, actor: req.actor })));
    } catch (e) {
      if (e instanceof ApprovalError) throw new ConflictException(`Nothing was sent: ${e.message}.`);
      throw e;
    }
  }

  private async mailbox(req: AuthedRequest, mailboxId?: string | null) {
    const u = this.person(req);
    const mb = await withTenant(this.deps.db, req.tenantId, (tx) => outbound.sendingMailbox(tx, u.userId, mailboxId));
    if (!mb || mb.status !== 'connected') throw new ConflictException('Connect your mailbox first (Account → Your email).');
    // Google: the separate Google consent (send scope). IMAP: MARSA's own "Allow MARSA to send" consent.
    const allowed = mb.provider === 'imap' ? mb.send_allowed : mb.send_allowed && (mb.scopes as string[]).includes(mb.provider === 'microsoft' ? MICROSOFT_SEND_SCOPE : SEND_SCOPE);
    if (!allowed) throw new ConflictException('Allow MARSA to send from your mailbox first (Account → Your email).');
    if (mb.send_paused) throw new ConflictException('Sending is paused for this mailbox.');
    return mb;
  }

  /** What the compose form starts from: the draft MARSA wrote (or the person's saved one), the person's mailboxes, this shipment's documents. */
  @Need('message.draft')
  @Get('findings/:id/compose')
  async compose(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const f = await visibleFinding(this.deps, req, id);
    const file = await queries.shipmentFile(this.deps.db, req.tenantId, f.shipment_id, this.deps.rules);
    const finding = file?.findings.find((x) => x.id === id);
    if (!file || !finding) throw new NotFoundException();
    const status = await withTenant(this.deps.db, req.tenantId, async (tx) => ({
      mailboxes: req.session ? await outbound.composeMailboxes(tx, req.session.userId) : [],
      saved: req.session ? await outbound.savedDraft(tx, id, req.session.userId) : null,
      documents: await outbound.shipmentDocuments(tx, f.shipment_id),
    }));
    const sendable = (m: { status: string; send_allowed: boolean; send_paused: boolean }) => m.status === 'connected' && m.send_allowed && !m.send_paused;
    const saved = status.saved;
    return {
      finding_id: id, shipment_id: f.shipment_id, reference: file.shipment.reference, title: finding.title,
      to: saved ? saved.to_addrs : finding.owner_contact.email ? [finding.owner_contact.email] : [], to_name: finding.draft.to,
      cc: saved?.cc_addrs ?? [], bcc: saved?.bcc_addrs ?? [],
      subject: saved ? saved.subject : `${file.shipment.reference}: ${finding.title}`, body: saved ? saved.body : finding.draft.text,
      attachment_ids: saved?.attachment_ids ?? [], saved: !!saved, saved_at: saved?.updated_at ?? null, mailbox_id: saved?.mailbox_id ?? null,
      mailboxes: status.mailboxes.map((m) => ({ id: m.id, address: m.address, provider: m.provider, status: m.status, can_send: sendable(m) })),
      // kept for the earlier single-mailbox shape
      mailbox: status.mailboxes[0] ? { address: status.mailboxes[0].address, status: status.mailboxes[0].status, send_allowed: status.mailboxes[0].send_allowed, send_paused: status.mailboxes[0].send_paused } : null,
      documents: status.documents, max_attachment_bytes: MAX_ATTACHMENT_BYTES,
      can_send: can(req.principal, 'message.approve_send', { isParticipant: true, recipientIsCustomer: true }),
    };
  }

  /** Save keeps the draft (one per person and problem). Addresses are only normalised here; they are checked when the message is prepared. */
  @Need('message.draft')
  @Post('findings/:id/message-draft')
  @HttpCode(200)
  async saveDraft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const u = this.person(req);
    const b = parse(SaveDraft, body);
    const f = await visibleFinding(this.deps, req, id);
    const addr = (list: string[]) => list.map((a) => normaliseAddress(a) ?? a.trim().toLowerCase()).filter(Boolean);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const files = await attachmentRefs(tx, f.shipment_id, b.attachment_ids);
      if (b.mailbox_id && !(await outbound.ownMailboxId(tx, b.mailbox_id, u.userId))) throw new BadRequestException('That mailbox is not yours.');
      const savedAt = await outbound.saveDraft(tx, id, u.userId, {
        mailboxId: b.mailbox_id ?? null, to: addr(b.to), cc: addr(b.cc), bcc: addr(b.bcc), subject: b.subject, body: b.body, attachmentIds: files.map((x) => x.document_id),
      });
      return { ok: true, saved_at: savedAt };
    });
  }

  /** The signed-in person's saved drafts on a shipment's problems, so the shipment page shows what they saved. */
  @Need('message.draft')
  @Get('shipments/:id/message-drafts')
  async savedDrafts(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const u = this.person(req);
    await visibleShipment(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, (tx) => outbound.shipmentDrafts(tx, id, u.userId));
  }

  /** "Copy": the person copied the message to send it themselves. Recorded on the problem; it then waits on others. */
  @Need('message.draft')
  @Post('findings/:id/draft/copy')
  @HttpCode(200)
  async copied(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.person(req);
    const b = parse(CopyBody, body);
    await visibleFinding(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await outbound.findingOpen(tx, id))) throw new NotFoundException('Not found.');
      await audit(tx, { actor: req.actor, action: 'draft.copied', entity: 'finding', entityId: id, data: { text: b.text } });
      return { ok: true };
    });
  }

  @Need('message.approve_send')
  @Post('messages/prepare')
  @HttpCode(200)
  async prepare(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.person(req);
    const b = parse(Prepare, body);
    const f = await this.gate(req, b.finding_id);
    const mb = await this.mailbox(req, b.mailbox_id);
    const to = b.to.map(normaliseAddress);
    const cc = b.cc.map(normaliseAddress);
    const bcc = b.bcc.map(normaliseAddress);
    if ([...to, ...cc, ...bcc].some((a) => !a)) throw new BadRequestException('One of the addresses is not an email address.');
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (await outbound.idempotencyKeyUsed(tx, b.idempotency_key)) throw new ConflictException('This confirmation was already used. Start again from the message.');
      const known = await outbound.knownAddresses(tx, f.shipment_id);
      const newRecipients = [...to, ...cc, ...bcc].filter((a) => !known.has(a!)) as string[];
      const files = await attachmentRefs(tx, f.shipment_id, b.attachment_ids);
      const also = b.also_finding_ids.filter((x) => x !== f.id);
      if (also.length && !(await outbound.allOpenOnShipment(tx, also, f.shipment_id))) {
        throw new ConflictException('One of the problems in this request is not open on this shipment any more.');
      }
      const view = {
        from: mb.address as string, to: to as string[], cc: cc as string[], bcc: bcc as string[], subject: b.subject, body: b.body,
        attachments: files.map(attachmentKey),
        delivered_to: to as string[], delivered_subject: b.subject,
      };
      const hash = contentHash(view);
      const id = await outbound.recordPrepared(tx, {
        shipmentId: f.shipment_id, findingId: f.id, mailboxId: mb.id, createdBy: `user:${u.userId}`, idempotencyKey: b.idempotency_key,
        from: view.from, to: view.to, cc: view.cc, bcc: view.bcc, attachments: files, subject: view.subject, body: view.body, contentHash: hash, newRecipients,
        deliveredTo: view.delivered_to, deliveredSubject: view.delivered_subject, alsoFindingIds: also,
      });
      return {
        id, content_hash: hash, ...view, attachments: files.map((a) => ({ document_id: a.document_id, filename: a.filename, size_bytes: a.size_bytes })),
        delivered_cc: view.cc, new_recipients: newRecipients,
      };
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
    if (row.status === 'sent' || row.status === 'sending') return { id, status: row.status, sent_at: row.sent_at, delivered_to: row.delivered_to };
    if (row.status !== 'prepared') throw new ConflictException('This message could not be sent. Start again from the message.');
    if (Date.now() - new Date(row.prepared_at).getTime() > PREPARED_MINUTES * 60_000) throw new ConflictException('This confirmation is too old. Review the message again.');
    const files = (row.attachments ?? []) as AttachmentRef[];
    const recomputed = contentHash({ from: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, bcc: row.bcc_addrs, subject: row.subject, body: row.body, attachments: files.map(attachmentKey), delivered_to: row.delivered_to, delivered_subject: row.delivered_subject });
    if (b.content_hash !== row.content_hash || recomputed !== row.content_hash) {
      await recordDenial(this.deps, req, 'message.approve_send', { reason: 'content_hash_mismatch', outbound: id });
      throw new ConflictException('The message changed after you reviewed it. Review it again before sending.');
    }
    if (row.new_recipients.length && !b.acknowledge_new_recipients) {
      throw new ConflictException(`Tick the box to confirm the new recipient${row.new_recipients.length > 1 ? 's' : ''}: ${row.new_recipients.join(', ')}.`);
    }
    // Fresh checks right before sending (state may have changed since prepare).
    await this.gate(req, row.finding_id);
    const mb = await this.mailbox(req, row.mailbox_id);
    const cfg = mb.provider === 'imap' || mb.provider === 'microsoft' ? null : googleConfig();
    const msCfg = mb.provider === 'microsoft' ? microsoftConfig() : null;
    if (mb.provider === 'google' && !cfg) throw new ConflictException('Google is not set up yet.');
    if (mb.provider === 'microsoft' && !msCfg) throw new ConflictException('Microsoft is not set up yet.');

    // The files exactly as they were when the person confirmed: the same stored version, byte for byte (checked by hash).
    const attached: Array<{ filename: string; contentType: string; bytes: Uint8Array }> = [];
    for (const a of files) {
      const v = await withTenant(this.deps.db, req.tenantId, (tx) => outbound.storedVersion(tx, a.version_id));
      if (!v || v.content_sha256 !== a.sha256) throw new ConflictException(`${a.filename} changed after you reviewed it. Review the message again.`);
      const bytes = await this.deps.store.get(v.object_key, v.object_version_id);
      if (createHash('sha256').update(bytes).digest('hex') !== a.sha256) throw new ConflictException(`${a.filename} could not be read exactly as reviewed. Nothing was sent.`);
      attached.push({ filename: a.filename, contentType: mimeOf(a.filename), bytes });
    }

    const claimed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.claimForSending(tx, id, mb.id, mb.hourly_send_cap)));
    if (claimed === 'cap') throw new HttpException(`This mailbox already sent ${mb.hourly_send_cap} messages in the last hour. Try again later.`, 429);
    if (claimed === 'taken') {
      const now = await withTenant(this.deps.db, req.tenantId, (tx) => outbound.outboundStatus(tx, id));
      return { id, status: now.status, sent_at: now.sent_at, delivered_to: row.delivered_to };
    }

    let grant: ApprovalGrant;
    try { grant = await this.grant(req, 'email', 'outbound_message', id, row.content_hash); } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markFailed(tx, id, 'not approved')));
      throw e;
    }
    if (mb.provider === 'imap') return this.sendImap(req, row, mb as ImapMailboxRow, attached, grant);
    if (mb.provider === 'microsoft') {
      const mime = buildRfc822({ from: row.from_addr, to: row.delivered_to, cc: row.cc_addrs, bcc: row.bcc_addrs, bccHeader: true, subject: row.delivered_subject, body: row.body, attachments: attached });
      try {
        const sent = await this.outlookSend(req, mb, msCfg!, mime.bytes, grant);
        const rfcId = sent.internetMessageId ?? mime.messageId;
        await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markSent(
          tx, row, { providerMessageId: sent.id, threadId: sent.conversationId, rfcId, rfcIdHash: hashMessageId(rfcId) }, req.actor,
          { provider: 'microsoft', provider_message_id: sent.id, thread_id: sent.conversationId })));
        return { id, status: 'sent', delivered_to: row.delivered_to, provider_message_id: sent.id };
      } catch (e) {
        await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markFailed(tx, id, e instanceof ReconnectNeeded ? 'reconnect needed' : 'send failed')));
        if (e instanceof ReconnectNeeded) {
          await withTenant(this.deps.db, req.tenantId, (tx) => outbound.markReconnectNeeded(tx, mb.id, e instanceof Error ? e.message.slice(0, 300) : undefined));
          throw new ConflictException('Microsoft asked you to sign in again. Reconnect your mailbox, then send.');
        }
        throw new HttpException('The message was not sent: Microsoft did not accept it. Nothing was sent twice.', 502);
      }
    }
    const mime = buildRfc822({ from: row.from_addr, to: row.delivered_to, cc: row.cc_addrs, bcc: row.bcc_addrs, bccHeader: true, subject: row.delivered_subject, body: row.body, attachments: attached });
    try {
      const gmail = new Gmail(cfg!, decryptTokens(mb.token_ciphertext), async (t) => {
        await withTenant(this.deps.db, req.tenantId, (tx) => outbound.saveMailboxTokens(tx, mb.id, encryptTokens(t)));
      });
      const sent = await gmail.sendRaw(grant, mime.bytes);
      const rfcId = (await gmail.messageIdHeader(sent.id).catch(() => null)) ?? mime.messageId;
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markSent(
        tx, row, { providerMessageId: sent.id, threadId: sent.threadId, rfcId, rfcIdHash: hashMessageId(rfcId) }, req.actor,
        { provider_message_id: sent.id, thread_id: sent.threadId })));
      return { id, status: 'sent', delivered_to: row.delivered_to, provider_message_id: sent.id };
    } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markFailed(tx, id, e instanceof ReconnectNeeded ? 'reconnect needed' : 'send failed')));
      if (e instanceof ReconnectNeeded) {
        await withTenant(this.deps.db, req.tenantId, (tx) => outbound.markReconnectNeeded(tx, mb.id, e instanceof Error ? e.message.slice(0, 300) : undefined));
        throw new ConflictException('Google asked you to sign in again. Reconnect your mailbox, then send.');
      }
      throw new HttpException('The message was not sent: Google did not accept it. Nothing was sent twice.', 502);
    }
  }

  /**
   * IMAP delivery, after every check above passed and the row was claimed (prepared → sending). Our own
   * Message-ID; From is the mailbox address; a follow-up on the same finding answers the conversation
   * (In-Reply-To / References: earlier sends and the replies to them, in the order MARSA saw them; a
   * reply's own Date header comes from the sender's clock). Then a copy in Sent, if on.
   */
  private async sendImap(req: AuthedRequest, row: Record<string, any>, mb: ImapMailboxRow, attached: Array<{ filename: string; contentType: string; bytes: Uint8Array }>, grant: ApprovalGrant) {
    const id = row.id as string;
    const chain = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.conversationChain(tx, row.finding_id, mb.id, id)));
    const references = chain.slice(-20);
    const inReplyTo = references.at(-1) ?? null;
    const mime = buildRfc822({ from: mb.address, to: row.delivered_to, cc: row.cc_addrs, subject: row.delivered_subject, body: row.body, inReplyTo, references, attachments: attached });
    const sender = new ImapSender(mb);
    try {
      // Blind copies go in the envelope only, never in the headers.
      await sender.sendRaw(grant, mime.bytes, { from: mb.address, to: [...row.delivered_to, ...row.cc_addrs, ...row.bcc_addrs] });
    } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markFailed(tx, id, e instanceof MailProblem && e.kind === 'auth' ? 'reconnect needed' : 'send failed')));
      if (e instanceof MailProblem && e.kind === 'auth') {
        await withTenant(this.deps.db, req.tenantId, (tx) => outbound.markReconnectNeeded(tx, mb.id, e.message));
        throw new ConflictException('Your mail server did not accept the app password. Check it on your Account page, then send.');
      }
      throw new HttpException('The message was not sent: your mail server did not accept it. Nothing was sent twice.', 502);
    }
    const sentCopy = await sender.saveSentCopy(mime.bytes);
    await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => outbound.markSent(
      tx, row as Parameters<typeof outbound.markSent>[1],
      { providerMessageId: mime.messageId, rfcId: mime.messageId, rfcIdHash: hashMessageId(mime.messageId), sentCopy, inReplyTo }, req.actor,
      { provider: 'imap', message_id: mime.messageId, sent_copy: sentCopy, in_reply_to: inReplyTo })));
    return { id, status: 'sent', delivered_to: row.delivered_to, provider_message_id: mime.messageId, sent_copy: sentCopy };
  }

  /** Outlook delivery (Graph). The refreshed tokens are saved on the mailbox. Called only from the two send routes, after a person pressed Send. */
  private async outlookSend(req: AuthedRequest, mb: { id: string; token_ciphertext: string }, cfg: NonNullable<ReturnType<typeof microsoftConfig>>, bytes: Uint8Array, grant: ApprovalGrant) {
    const sender = new OutlookSender(cfg, decryptTokens(mb.token_ciphertext), async (t) => {
      await withTenant(this.deps.db, req.tenantId, (tx) => outbound.saveMailboxTokens(tx, mb.id, encryptTokens(t)));
    });
    return sender.sendRaw(grant, bytes);
  }

  /**
   * A person approved a Sales draft (rate request, quotation or booking confirmation) with one click: send exactly what is stored.
   * Same rules as every other send: a person only, their own mailbox with sending allowed, the hourly cap, the
   * content hash of what they read, and a claim so a double click cannot send twice. Only the Sales department (or an Owner / Manager).
   */
  @Need('message.approve_send')
  @Post('job-messages/:id/send')
  @HttpCode(200)
  async sendJobMessage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const u = this.person(req);
    const actor = workflowActor(req);
    const b = parse(SendJob, body);
    // The sender's own signature goes on every email they send. It is never added behind their back: it is written onto the draft and they are asked to read it again.
    if (await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => signForSend(tx, actor, id, b.content_hash)))) throw new ConflictException('Your signature was added at the end of this message. Read it again, then send.');
    let mb = await this.mailbox(req, b.mailbox_id);
    const saveTokens = (mailboxId: string) => async (t: Parameters<typeof encryptTokens>[0]) => { await withTenant(this.deps.db, req.tenantId, (tx) => outbound.saveMailboxTokens(tx, mailboxId, encryptTokens(t))); };
    // How this message is threaded, decided BEFORE anything is claimed: a message to the customer replies inside the job's conversation, from a mailbox that holds it.
    const row = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT job_id, partner_id, coalesce(channel, 'email') AS channel FROM job_message WHERE id = $1`, [id])).rows[0]));
    type SendPlan = Extract<ThreadPlan, { mode: 'new' | 'reply_all' | 'reply_headers' }>;
    let plan = { mode: 'new', subject: null, inReplyTo: null, references: [], threadId: null, graphMessageId: null, note: null } as SendPlan;
    if (row && !row.partner_id && row.channel === 'email') {
      const planned = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => planCustomerSend(tx, {
        jobId: row.job_id, userId: u.userId, mb: mb as SendMailbox, startNew: b.start_new_thread === true, saveTokens: saveTokens(mb.id),
        loadMailbox: async (mailboxId) => (await outbound.sendingMailbox(tx, u.userId, mailboxId)) as SendMailbox | undefined,
      })));
      if (planned.plan.mode === 'blocked') throw new ConflictException(planned.plan.reason);
      plan = planned.plan as SendPlan;
      mb = planned.mb as typeof mb;
    }
    const cfg = mb.provider === 'imap' || mb.provider === 'microsoft' ? null : googleConfig();
    const msCfg = mb.provider === 'microsoft' ? microsoftConfig() : null;
    if (mb.provider === 'google' && !cfg) throw new ConflictException('Google is not set up yet.');
    if (mb.provider === 'microsoft' && !msCfg) throw new ConflictException('Microsoft is not set up yet.');
    let claimed;
    try {
      claimed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => claimJobMessage(tx, actor, id, {
        contentHash: b.content_hash, mailboxId: mb.id, hourlyCap: mb.hourly_send_cap,
      })));
    } catch (e) {
      if (e instanceof WorkflowError && e.code === 'forbidden') await recordDenial(this.deps, req, 'message.approve_send', { job_message: id });
      workflowHttpError(e);
    }
    let grant: ApprovalGrant;
    try { grant = await this.grant(req, 'job_message', 'job_message', id, b.content_hash); } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markJobMessageFailed(tx, id, 'not approved')));
      throw e;
    }
    const cc = claimed.cc_addrs;
    const threaded = plan.mode === 'reply_all' || plan.mode === 'reply_headers';
    const threadInfo = (provider: string) => ({ mode: plan.mode as 'reply_all' | 'reply_headers' | 'new', note: plan.note, restart: b.start_new_thread === true, subject: claimed.delivered_subject, from: mb.address, holder: { mailboxId: mb.id, userId: mb.user_id as string, provider } });
    const done = (sent: { providerMessageId: string; threadId?: string | null; rfcId: string; rfcIdHash: string }) => withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markJobMessageSent(tx, actor, claimed, { ...sent, thread: claimed.partner_id ? undefined : threadInfo(mb.provider) })));
    const fail = (why: string) => withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markJobMessageFailed(tx, id, why)));
    // The headers that make a reply a reply, for every provider that sends our own MIME (and Gmail also needs its thread id).
    const replyTo = threaded ? { inReplyTo: plan.inReplyTo, references: plan.references } : { inReplyTo: null, references: [] as string[] };
    try {
      if (mb.provider === 'imap') {
        const mime = buildRfc822({ from: mb.address, to: claimed.delivered_to, cc, subject: claimed.delivered_subject, body: claimed.body, html: htmlFor(claimed), ...replyTo });
        const sender = new ImapSender(mb as ImapMailboxRow);
        await sender.sendRaw(grant, mime.bytes, { from: mb.address, to: [...claimed.delivered_to, ...cc] });
        const sentCopy = await sender.saveSentCopy(mime.bytes);
        await done({ providerMessageId: mime.messageId, rfcId: mime.messageId, rfcIdHash: hashMessageId(mime.messageId) });
        return { id, status: 'sent', delivered_to: claimed.delivered_to, sent_copy: sentCopy, thread_mode: plan.mode };
      }
      if (mb.provider === 'microsoft') {
        // A reply inside a conversation is Outlook's own reply-all on the latest message (so the thread, References and quoted history are Outlook's); a first message is our MIME.
        if (plan.mode === 'reply_all') {
          const sender = new OutlookSender(msCfg!, decryptTokens(mb.token_ciphertext), saveTokens(mb.id));
          const sent = await sender.replyAll(grant, plan.graphMessageId!, { comment: claimed.body, html: htmlFor(claimed), to: claimed.delivered_to, cc, conversationId: plan.graphConversationId ?? null, exclude: plan.references });
          const rfcId = sent.internetMessageId ?? `<unresolved-${sent.id}@outlook.local>`;
          await done({ providerMessageId: sent.id, threadId: sent.conversationId, rfcId, rfcIdHash: hashMessageId(rfcId) });
          return { id, status: 'sent', delivered_to: claimed.delivered_to, thread_mode: plan.mode };
        }
        const mime = buildRfc822({ from: mb.address, to: claimed.delivered_to, cc, subject: claimed.delivered_subject, body: claimed.body, html: htmlFor(claimed), ...replyTo });
        const sent = await this.outlookSend(req, mb, msCfg!, mime.bytes, grant);
        const rfcId = sent.internetMessageId ?? mime.messageId;
        await done({ providerMessageId: sent.id, threadId: sent.conversationId, rfcId, rfcIdHash: hashMessageId(rfcId) });
        return { id, status: 'sent', delivered_to: claimed.delivered_to, thread_mode: plan.mode };
      }
      const mime = buildRfc822({ from: mb.address, to: claimed.delivered_to, cc, subject: claimed.delivered_subject, body: claimed.body, html: htmlFor(claimed), ...replyTo });
      const gmail = new Gmail(cfg!, decryptTokens(mb.token_ciphertext), saveTokens(mb.id));
      const sent = await gmail.sendRaw(grant, mime.bytes, threaded ? plan.threadId : null);
      const rfcId = (await gmail.messageIdHeader(sent.id).catch(() => null)) ?? mime.messageId;
      await done({ providerMessageId: sent.id, threadId: sent.threadId, rfcId, rfcIdHash: hashMessageId(rfcId) });
      return { id, status: 'sent', delivered_to: claimed.delivered_to, thread_mode: plan.mode };
    } catch (e) {
      const auth = e instanceof ReconnectNeeded || (e instanceof MailProblem && e.kind === 'auth');
      await fail(auth ? 'reconnect needed' : 'send failed');
      if (auth) {
        await withTenant(this.deps.db, req.tenantId, (tx) => (e instanceof MailProblem ? outbound.markReconnectNeeded(tx, mb.id, e.message) : outbound.markReconnectNeeded(tx, mb.id, e instanceof Error ? e.message.slice(0, 300) : undefined)));
        throw new ConflictException('Your mail provider asked you to sign in again. Reconnect your mailbox, then send.');
      }
      throw new HttpException('The message was not sent: your mail provider did not accept it. Nothing was sent twice.', 502);
    }
  }

  /**
   * A person approved the request MARSA drafted to a SUPPLIER whose invoice matches no job: send exactly what is stored. The same rules as every other send: a person only, their own mailbox with
   * sending allowed, the hourly cap, the hash of what they read, one claim so a double click cannot send twice, the ApprovalGate grant. The recipients are the supplier's saved contacts, never an
   * address taken from a mail. A second request about the same invoice continues the first one's thread, and the supplier's reply finds the invoice by that thread.
   */
  @Need('message.approve_send')
  @InModule('accounts')
  @Post('invoices/purchase/:id/request/send')
  @HttpCode(200)
  async sendSupplierRequest(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.person(req);
    const actor = workflowActor(req);
    const b = parse(SendJob, body);
    if (await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => signSupplierRequestForSend(tx, actor, id, b.content_hash)))) throw new ConflictException('Your signature was added at the end of this message. Read it again, then send.');
    const mb = await this.mailbox(req, b.mailbox_id);
    const saveTokens = (mailboxId: string) => async (t: Parameters<typeof encryptTokens>[0]) => { await withTenant(this.deps.db, req.tenantId, (tx) => outbound.saveMailboxTokens(tx, mailboxId, encryptTokens(t))); };
    const cfg = mb.provider === 'imap' || mb.provider === 'microsoft' ? null : googleConfig();
    const msCfg = mb.provider === 'microsoft' ? microsoftConfig() : null;
    if (mb.provider === 'google' && !cfg) throw new ConflictException('Google is not set up yet.');
    if (mb.provider === 'microsoft' && !msCfg) throw new ConflictException('Microsoft is not set up yet.');
    let claimed;
    try {
      claimed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => claimSupplierRequest(tx, actor, id, { contentHash: b.content_hash, mailboxId: mb.id, hourlyCap: mb.hourly_send_cap })));
    } catch (e) {
      if (e instanceof WorkflowError && e.code === 'forbidden') await recordDenial(this.deps, req, 'message.approve_send', { supplier_request: id });
      workflowHttpError(e);
    }
    let grant: ApprovalGrant;
    try { grant = await this.grant(req, 'email', 'supplier_request', claimed.id, b.content_hash); } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markSupplierRequestFailed(tx, claimed.id, 'not approved')));
      throw e;
    }
    const done = (sent: { providerMessageId: string; threadId?: string | null; rfcId: string; rfcIdHash: string }) => withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markSupplierRequestSent(tx, actor, claimed, sent)));
    const fail = (why: string) => withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markSupplierRequestFailed(tx, claimed.id, why)));
    const mime = () => buildRfc822({ from: mb.address, to: claimed.delivered_to, cc: [], subject: claimed.delivered_subject, body: claimed.body, inReplyTo: claimed.thread.inReplyTo, references: claimed.thread.references });
    try {
      if (mb.provider === 'imap') {
        const m = mime();
        const sender = new ImapSender(mb as ImapMailboxRow);
        await sender.sendRaw(grant, m.bytes, { from: mb.address, to: claimed.delivered_to });
        const sentCopy = await sender.saveSentCopy(m.bytes);
        await done({ providerMessageId: m.messageId, rfcId: m.messageId, rfcIdHash: hashMessageId(m.messageId) });
        return { id: claimed.id, status: 'sent', delivered_to: claimed.delivered_to, sent_copy: sentCopy };
      }
      if (mb.provider === 'microsoft') {
        const m = mime();
        const sent = await this.outlookSend(req, mb, msCfg!, m.bytes, grant);
        const rfcId = sent.internetMessageId ?? m.messageId;
        await done({ providerMessageId: sent.id, threadId: sent.conversationId, rfcId, rfcIdHash: hashMessageId(rfcId) });
        return { id: claimed.id, status: 'sent', delivered_to: claimed.delivered_to };
      }
      const m = mime();
      const gmail = new Gmail(cfg!, decryptTokens(mb.token_ciphertext), saveTokens(mb.id));
      const sent = await gmail.sendRaw(grant, m.bytes, claimed.thread.threadId);
      const rfcId = (await gmail.messageIdHeader(sent.id).catch(() => null)) ?? m.messageId;
      await done({ providerMessageId: sent.id, threadId: sent.threadId, rfcId, rfcIdHash: hashMessageId(rfcId) });
      return { id: claimed.id, status: 'sent', delivered_to: claimed.delivered_to };
    } catch (e) {
      const auth = e instanceof ReconnectNeeded || (e instanceof MailProblem && e.kind === 'auth');
      await fail(auth ? 'reconnect needed' : 'send failed');
      if (auth) {
        await withTenant(this.deps.db, req.tenantId, (tx) => (e instanceof MailProblem ? outbound.markReconnectNeeded(tx, mb.id, e.message) : outbound.markReconnectNeeded(tx, mb.id, e instanceof Error ? e.message.slice(0, 300) : undefined)));
        throw new ConflictException('Your mail provider asked you to sign in again. Reconnect your mailbox, then send.');
      }
      throw new HttpException('The request was not sent: your mail provider did not accept it. Nothing was sent twice.', 502);
    }
  }

  /**
   * A person approved a WhatsApp status update to a CUSTOMER. Rules, in this order, and nothing is spent until they all pass:
   *   1. a person, with the right to send;  2. sending to customers is switched on (WA_CUSTOMER_SENDING=on, after Meta business verification);
   *   3. the hash of the text they read still matches;  4. the 24-hour rule: free text only inside the window,
   *   else only the approved template, else the message is NOT sent;  6. the ApprovalGate grant for exactly this text (kind customer_notification), required by the adapter.
   * Telegram is never a customer channel (the adapter refuses it whatever the grant).
   */
  @Need('message.approve_send')
  @Post('job-messages/:id/send-whatsapp')
  @HttpCode(200)
  async sendWhatsApp(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.person(req);
    const actor = workflowActor(req);
    const b = parse(z.object({ content_hash: z.string().length(64) }).strict(), body);
    if (!customerSendingOn()) throw new ConflictException(CUSTOMER_SENDING_OFF);
    const adapter = whatsAppFromEnv(process.env, channelTransport.current, () => undefined);
    if (!adapter) throw new ConflictException('WhatsApp is not set up yet (see the setup steps in the end checklist).');
    let claimed;
    try {
      claimed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => claimWhatsAppMessage(tx, actor, id, { contentHash: b.content_hash })));
    } catch (e) {
      if (e instanceof WorkflowError && e.code === 'forbidden') await recordDenial(this.deps, req, 'message.approve_send', { job_message: id });
      workflowHttpError(e);
    }
    const fail = (why: string) => withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markJobMessageFailed(tx, id, why)));
    const plan = planCustomerMessage({ lastInboundAt: await customerWindow(this.deps.db, claimed.to_whatsapp), now: this.deps.now(), template: waTemplate() });
    if (plan.mode === 'blocked') { await fail('outside the 24-hour window and no template'); throw new ConflictException(`Nothing was sent: ${plan.reason}`); }
    let grant: ApprovalGrant;
    try { grant = await this.grant(req, 'customer_notification', 'job_message', id, b.content_hash); } catch (e) { await fail('not approved'); throw e; }
    const d = await sendToCustomer(adapter, claimed.to_whatsapp, claimed.body, plan, grant);
    if (!d.sent) { await fail('send failed'); throw new HttpException('The message was not sent: WhatsApp did not accept it. Nothing was sent twice.', 502); }
    await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => markWhatsAppSent(tx, actor, claimed, { providerMessageId: d.providerMessageId, template: d.template })));
    return { id, status: 'sent', channel: 'whatsapp', template: d.template, window_open: plan.mode === 'text' };
  }

  /** Messages sent through MARSA on a shipment (timeline and Waiting on others use the same rows). */
  @Need('shipment.view')
  @Get('shipments/:id/messages')
  list(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.deps.db, req.tenantId, (tx) => outbound.sentMessages(tx, id));
  }
}
