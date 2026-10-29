import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { can, isCustomerRecipient } from '@marsa/access';
import { withoutViewer, withTenant, type Tx } from '@marsa/db';
import { assertMayMessage, audit, OutboundBlocked } from '@marsa/kernel';
import { buildRfc822, contentHash, decryptTokens, Gmail, googleConfig, hashMessageId, MailProblem, normaliseAddress, ReconnectNeeded, SEND_SCOPE, encryptTokens, type ImapMailboxRow } from '@marsa/mail';
import { ImapSender } from '@marsa/mail/send';
import { queries, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.ts';
import { Need, recordDenial, requireCan } from './permissions.ts';
import { isParticipant, visibleFinding, visibleShipment } from './visibility.ts';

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
 * Sandbox (default ON; only the Owner switches it off, with a typed confirmation) delivers to the
 * Owner's own address with "[SANDBOX]" in the subject.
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
const LIVE_PHRASE = 'SEND TO CUSTOMERS';
const Sandbox = z.object({ sandbox: z.boolean(), confirm: z.string().optional() }).strict();
const PREPARED_MINUTES = 30;

const parse = <T extends z.ZodTypeAny>(s: T, b: unknown): z.infer<T> => {
  const r = s.safeParse(b ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};

async function sandboxOn(tx: Tx): Promise<boolean> {
  return (await tx.query(`SELECT sandbox_mode FROM company_setting LIMIT 1`)).rows[0]?.sandbox_mode ?? true;
}

async function ownerAddress(tx: Tx): Promise<string | null> {
  return (await tx.query(`SELECT email FROM app_user WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.email ?? null;
}

/** Every address that has appeared on this shipment: its people, its linked mails, earlier sends, party contacts. */
async function knownAddresses(tx: Tx, shipmentId: string): Promise<Set<string>> {
  const rows = (await tx.query(
    `SELECT u.email AS a FROM shipment_participant p JOIN app_user u ON u.id = p.user_id WHERE p.shipment_id = $1
     UNION SELECT unnest(array_append(m.to_addrs || m.cc_addrs, m.from_addr)) FROM mail_link l JOIN mail_message m ON m.id = l.mail_id WHERE l.shipment_id = $1
     UNION SELECT unnest(o.to_addrs || o.cc_addrs) FROM outbound_message o WHERE o.shipment_id = $1 AND o.status = 'sent'
     UNION SELECT lower(c.email) FROM contact c JOIN entity_alias ea ON ea.party_id = c.party_id
       WHERE c.email IS NOT NULL AND ea.normalised IN (
         SELECT DISTINCT upper(regexp_replace(f.value_raw, '\\s+', ' ', 'g')) FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
         JOIN document d ON d.id = v.document_id WHERE d.shipment_id = $1 AND f.path LIKE 'parties.%' AND f.superseded_at IS NULL)`, [shipmentId])).rows;
  return new Set(rows.map((r) => String(r.a ?? '').toLowerCase()).filter(Boolean));
}

interface AttachmentRef { document_id: string; version_id: string; filename: string; size_bytes: number; sha256: string }

/** The current file of each chosen document, on this shipment only. Refuses anything else and anything over the size limit. */
async function attachmentRefs(tx: Tx, shipmentId: string, ids: string[]): Promise<AttachmentRef[]> {
  if (!ids.length) return [];
  const rows = (await tx.query(
    `SELECT d.id AS document_id, v.id AS version_id, v.filename, v.size_bytes::int AS size_bytes, v.content_sha256 AS sha256
     FROM document d JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.shipment_id = $1 AND d.id = ANY($2)`, [shipmentId, ids])).rows as AttachmentRef[];
  if (rows.length !== new Set(ids).size) throw new BadRequestException('An attachment is not a document of this shipment.');
  const total = rows.reduce((n, r) => n + r.size_bytes, 0);
  if (total > MAX_ATTACHMENT_BYTES) throw new BadRequestException(`The attachments are ${MB(total)} in total; the limit is ${MB(MAX_ATTACHMENT_BYTES)}. Remove one.`);
  return ids.map((id) => rows.find((r) => r.document_id === id)!);
}
const attachmentKey = (a: AttachmentRef) => `${a.document_id}:${a.version_id}:${a.sha256}`;
const MIME_BY_EXT: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', tif: 'image/tiff', tiff: 'image/tiff', msg: 'application/vnd.ms-outlook', eml: 'message/rfc822' };
const mimeOf = (name: string) => MIME_BY_EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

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

  private async mailbox(req: AuthedRequest, mailboxId?: string | null) {
    const u = this.person(req);
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT * FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' AND ($2::uuid IS NULL OR id = $2) ORDER BY connected_at DESC LIMIT 1`, [u.userId, mailboxId ?? null])).rows[0]);
    if (!mb || mb.status !== 'connected') throw new ConflictException('Connect your mailbox first (Account → Your email).');
    // Google: the separate Google consent (send scope). IMAP: MARSA's own "Allow MARSA to send" consent.
    const allowed = mb.provider === 'imap' ? mb.send_allowed : mb.send_allowed && (mb.scopes as string[]).includes(SEND_SCOPE);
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
      sandbox: await sandboxOn(tx), owner: await ownerAddress(tx),
      mailboxes: req.session ? (await tx.query(
        `SELECT id, address, provider, status, send_allowed, send_paused FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC`, [req.session.userId])).rows : [],
      saved: req.session ? (await tx.query(`SELECT * FROM message_draft WHERE finding_id = $1 AND user_id = $2`, [id, req.session.userId])).rows[0] ?? null : null,
      documents: (await tx.query(
        `SELECT d.id, d.doc_type, v.filename, v.size_bytes::int AS size_bytes FROM document d
         JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
         WHERE d.shipment_id = $1 ORDER BY d.created_at`, [f.shipment_id])).rows,
    }));
    const sendable = (m: { status: string; send_allowed: boolean; send_paused: boolean }) => m.status === 'connected' && m.send_allowed && !m.send_paused;
    const saved = status.saved;
    return {
      finding_id: id, shipment_id: f.shipment_id, reference: file.shipment.reference, title: finding.title,
      to: saved ? saved.to_addrs : finding.owner_contact.email ? [finding.owner_contact.email] : [], to_name: finding.draft.to,
      cc: saved?.cc_addrs ?? [], bcc: saved?.bcc_addrs ?? [],
      subject: saved ? saved.subject : `${file.shipment.reference}: ${finding.title}`, body: saved ? saved.body : finding.draft.text,
      attachment_ids: saved?.attachment_ids ?? [], saved: !!saved, saved_at: saved?.updated_at ?? null, mailbox_id: saved?.mailbox_id ?? null,
      sandbox: status.sandbox, sandbox_to: status.owner,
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
      const mb = b.mailbox_id ? (await tx.query(`SELECT id FROM mailbox WHERE id = $1 AND user_id = $2 AND status <> 'disconnected'`, [b.mailbox_id, u.userId])).rows[0] : null;
      if (b.mailbox_id && !mb) throw new BadRequestException('That mailbox is not yours.');
      const r = (await tx.query(
        `INSERT INTO message_draft (tenant_id, finding_id, user_id, mailbox_id, to_addrs, cc_addrs, bcc_addrs, subject, body, attachment_ids)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (finding_id, user_id) DO UPDATE SET mailbox_id = EXCLUDED.mailbox_id, to_addrs = EXCLUDED.to_addrs, cc_addrs = EXCLUDED.cc_addrs,
           bcc_addrs = EXCLUDED.bcc_addrs, subject = EXCLUDED.subject, body = EXCLUDED.body, attachment_ids = EXCLUDED.attachment_ids, updated_at = now()
         RETURNING updated_at`, [id, u.userId, b.mailbox_id ?? null, addr(b.to), addr(b.cc), addr(b.bcc), b.subject, b.body, files.map((x) => x.document_id)])).rows[0];
      return { ok: true, saved_at: r.updated_at };
    });
  }

  /** The signed-in person's saved drafts on a shipment's problems, so the shipment page shows what they saved. */
  @Need('message.draft')
  @Get('shipments/:id/message-drafts')
  async savedDrafts(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const u = this.person(req);
    await visibleShipment(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT d.finding_id, d.subject, d.body, d.to_addrs AS to, d.updated_at FROM message_draft d JOIN finding f ON f.id = d.finding_id
       WHERE f.shipment_id = $1 AND d.user_id = $2`, [id, u.userId])).rows);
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
      if (!(await tx.query(`SELECT 1 FROM finding WHERE id = $1 AND state = 'open'`, [id])).rowCount) throw new NotFoundException('Not found.');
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
      const prior = (await tx.query(`SELECT id, status FROM outbound_message WHERE idempotency_key = $1`, [b.idempotency_key])).rows[0];
      if (prior) throw new ConflictException('This confirmation was already used. Start again from the message.');
      const sandbox = await sandboxOn(tx);
      const owner = await ownerAddress(tx);
      if (sandbox && !owner) throw new ConflictException('Sandbox needs an Owner address to deliver to.');
      const known = await knownAddresses(tx, f.shipment_id);
      const newRecipients = [...to, ...cc, ...bcc].filter((a) => !known.has(a!)) as string[];
      const files = await attachmentRefs(tx, f.shipment_id, b.attachment_ids);
      const also = b.also_finding_ids.filter((x) => x !== f.id);
      if (also.length && (await tx.query(`SELECT count(*)::int AS n FROM finding WHERE id = ANY($1) AND shipment_id = $2 AND state = 'open'`, [also, f.shipment_id])).rows[0].n !== also.length) {
        throw new ConflictException('One of the problems in this request is not open on this shipment any more.');
      }
      const view = {
        from: mb.address as string, to: to as string[], cc: cc as string[], bcc: bcc as string[], subject: b.subject, body: b.body,
        attachments: files.map(attachmentKey), sandbox,
        delivered_to: sandbox ? [owner!] : (to as string[]), delivered_subject: sandbox ? `[SANDBOX] ${b.subject}` : b.subject,
      };
      const hash = contentHash(view);
      const id = (await tx.query(
        `INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, mailbox_id, created_by, idempotency_key, from_addr, to_addrs, cc_addrs, bcc_addrs, attachments, subject, body,
           content_hash, new_recipients, sandbox, delivered_to, delivered_subject, also_finding_ids)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
        [f.shipment_id, f.id, mb.id, `user:${u.userId}`, b.idempotency_key, view.from, view.to, view.cc, view.bcc, JSON.stringify(files), view.subject, view.body, hash, newRecipients, sandbox,
          view.delivered_to, view.delivered_subject, also])).rows[0].id;
      return {
        id, content_hash: hash, ...view, attachments: files.map((a) => ({ document_id: a.document_id, filename: a.filename, size_bytes: a.size_bytes })),
        delivered_cc: sandbox ? [] : view.cc, new_recipients: newRecipients,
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
    const row = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT * FROM outbound_message WHERE id = $1`, [id])).rows[0]);
    if (!row || row.created_by !== `user:${u.userId}`) throw new NotFoundException();
    if (row.status === 'sent' || row.status === 'sending') return { id, status: row.status, sent_at: row.sent_at, sandbox: row.sandbox, delivered_to: row.delivered_to };
    if (row.status !== 'prepared') throw new ConflictException('This message could not be sent. Start again from the message.');
    if (Date.now() - new Date(row.prepared_at).getTime() > PREPARED_MINUTES * 60_000) throw new ConflictException('This confirmation is too old. Review the message again.');
    const files = (row.attachments ?? []) as AttachmentRef[];
    const recomputed = contentHash({ from: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, bcc: row.bcc_addrs, subject: row.subject, body: row.body, attachments: files.map(attachmentKey), sandbox: row.sandbox, delivered_to: row.delivered_to, delivered_subject: row.delivered_subject });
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
    const cfg = mb.provider === 'imap' ? null : googleConfig();
    if (mb.provider !== 'imap' && !cfg) throw new ConflictException('Google is not set up yet.');

    // The files exactly as they were when the person confirmed: the same stored version, byte for byte (checked by hash).
    const attached: Array<{ filename: string; contentType: string; bytes: Uint8Array }> = [];
    for (const a of files) {
      const v = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
        `SELECT object_key, object_version_id, content_sha256 FROM document_version WHERE id = $1`, [a.version_id])).rows[0]);
      if (!v || v.content_sha256 !== a.sha256) throw new ConflictException(`${a.filename} changed after you reviewed it. Review the message again.`);
      const bytes = await this.deps.store.get(v.object_key, v.object_version_id);
      if (createHash('sha256').update(bytes).digest('hex') !== a.sha256) throw new ConflictException(`${a.filename} could not be read exactly as reviewed. Nothing was sent.`);
      attached.push({ filename: a.filename, contentType: mimeOf(a.filename), bytes });
    }

    // Atomic claim: of two clicks or retries, exactly one moves prepared → sending.
    const claimed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const sentLastHour = (await tx.query(
        `SELECT count(*)::int AS n FROM outbound_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour'`, [mb.id])).rows[0].n;
      if (sentLastHour >= mb.hourly_send_cap) return 'cap';
      const r = await tx.query(`UPDATE outbound_message SET status = 'sending', sent_at = now() WHERE id = $1 AND status = 'prepared' RETURNING id`, [id]);
      return r.rowCount ? 'ok' : 'taken';
    }));
    if (claimed === 'cap') throw new HttpException(`This mailbox already sent ${mb.hourly_send_cap} messages in the last hour. Try again later.`, 429);
    if (claimed === 'taken') {
      const now = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT status, sent_at FROM outbound_message WHERE id = $1`, [id])).rows[0]);
      return { id, status: now.status, sent_at: now.sent_at, sandbox: row.sandbox, delivered_to: row.delivered_to };
    }

    if (mb.provider === 'imap') return this.sendImap(req, row, mb as ImapMailboxRow, attached);
    const mime = buildRfc822({ from: row.from_addr, to: row.delivered_to, cc: row.sandbox ? [] : row.cc_addrs, bcc: row.sandbox ? [] : row.bcc_addrs, bccHeader: true, subject: row.delivered_subject, body: row.body, attachments: attached });
    try {
      const gmail = new Gmail(cfg!, decryptTokens(mb.token_ciphertext), async (t) => {
        await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE mailbox SET token_ciphertext = $2 WHERE id = $1`, [mb.id, encryptTokens(t)]));
      });
      const sent = await gmail.sendRaw(mime.bytes);
      const rfcId = (await gmail.messageIdHeader(sent.id).catch(() => null)) ?? mime.messageId;
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
        await tx.query(
          `UPDATE outbound_message SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5 WHERE id = $1`,
          [id, sent.id, sent.threadId, rfcId, hashMessageId(rfcId)]);
        await tx.query(`DELETE FROM message_draft WHERE finding_id = $1 AND user_id = $2`, [row.finding_id, String(row.created_by).replace(/^user:/, '')]);
        await audit(tx, {
          actor: req.actor, action: 'message.sent', entity: 'finding', entityId: row.finding_id,
          data: { outbound_id: id, shipment_id: row.shipment_id, mailbox: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, bcc: row.bcc_addrs, delivered_to: row.delivered_to,
            attachments: (row.attachments ?? []).map((a: AttachmentRef) => ({ filename: a.filename, sha256: a.sha256 })), subject: row.subject, content_hash: row.content_hash, sandbox: row.sandbox, provider_message_id: sent.id, thread_id: sent.threadId },
        });
      }));
      return { id, status: 'sent', sandbox: row.sandbox, delivered_to: row.delivered_to, provider_message_id: sent.id };
    } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => tx.query(
        `UPDATE outbound_message SET status = 'failed', error = $2 WHERE id = $1`, [id, e instanceof ReconnectNeeded ? 'reconnect needed' : 'send failed'])));
      if (e instanceof ReconnectNeeded) {
        await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE mailbox SET status = 'reconnect_needed' WHERE id = $1`, [mb.id]));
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
  private async sendImap(req: AuthedRequest, row: Record<string, any>, mb: ImapMailboxRow, attached: Array<{ filename: string; contentType: string; bytes: Uint8Array }>) {
    const id = row.id as string;
    const chain = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT x.mid FROM (
         SELECT o.rfc_message_id AS mid, o.sent_at AS at FROM outbound_message o
          WHERE o.finding_id = $1 AND o.mailbox_id = $2 AND o.status = 'sent' AND o.id <> $3 AND o.rfc_message_id IS NOT NULL
         UNION ALL
         SELECT m.message_id, m.created_at FROM outbound_message o JOIN mail_message m ON m.message_id_hash = o.reply_message_id_hash
          WHERE o.finding_id = $1 AND o.mailbox_id = $2 AND o.status = 'sent' AND o.id <> $3 AND m.message_id IS NOT NULL
       ) x ORDER BY x.at`, [row.finding_id, mb.id, id])).rows.map((r) => r.mid as string)));
    const references = chain.slice(-20);
    const inReplyTo = references.at(-1) ?? null;
    const mime = buildRfc822({ from: mb.address, to: row.delivered_to, cc: row.sandbox ? [] : row.cc_addrs, subject: row.delivered_subject, body: row.body, inReplyTo, references, attachments: attached });
    const sender = new ImapSender(mb);
    try {
      // Blind copies go in the envelope only, never in the headers.
      await sender.sendRaw(mime.bytes, { from: mb.address, to: [...row.delivered_to, ...(row.sandbox ? [] : [...row.cc_addrs, ...row.bcc_addrs])] });
    } catch (e) {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => tx.query(
        `UPDATE outbound_message SET status = 'failed', error = $2 WHERE id = $1`, [id, e instanceof MailProblem && e.kind === 'auth' ? 'reconnect needed' : 'send failed'])));
      if (e instanceof MailProblem && e.kind === 'auth') {
        await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = 'auth', last_error = $2 WHERE id = $1`, [mb.id, e.message]));
        throw new ConflictException('Your mail server did not accept the app password. Check it on your Account page, then send.');
      }
      throw new HttpException('The message was not sent: your mail server did not accept it. Nothing was sent twice.', 502);
    }
    const sentCopy = await sender.saveSentCopy(mime.bytes);
    await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(
        `UPDATE outbound_message SET status = 'sent', provider_message_id = $2, rfc_message_id = $2, rfc_message_id_hash = $3, sent_copy = $4, in_reply_to = $5 WHERE id = $1`,
        [id, mime.messageId, hashMessageId(mime.messageId), sentCopy, inReplyTo]);
      await tx.query(`DELETE FROM message_draft WHERE finding_id = $1 AND user_id = $2`, [row.finding_id, String(row.created_by).replace(/^user:/, '')]); // the saved draft became the message
      await audit(tx, {
        actor: req.actor, action: 'message.sent', entity: 'finding', entityId: row.finding_id,
        data: { outbound_id: id, shipment_id: row.shipment_id, mailbox: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, bcc: row.bcc_addrs, delivered_to: row.delivered_to,
          attachments: (row.attachments ?? []).map((a: AttachmentRef) => ({ filename: a.filename, sha256: a.sha256 })), subject: row.subject, content_hash: row.content_hash, sandbox: row.sandbox, provider: 'imap', message_id: mime.messageId, sent_copy: sentCopy, in_reply_to: inReplyTo },
      });
    }));
    return { id, status: 'sent', sandbox: row.sandbox, delivered_to: row.delivered_to, provider_message_id: mime.messageId, sent_copy: sentCopy };
  }

  /** Messages sent through MARSA on a shipment (timeline and Waiting on others use the same rows). */
  @Need('shipment.view')
  @Get('shipments/:id/messages')
  async list(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, finding_id, from_addr, to_addrs, cc_addrs, subject, sandbox, delivered_to, sent_at, replied_at, created_by FROM outbound_message
       WHERE shipment_id = $1 AND status = 'sent' ORDER BY sent_at DESC`, [id])).rows);
  }

  /** Owner only. Live needs the phrase typed back; every switch is audited. Sandbox is the default and can be turned back on at any time. */
  @Need('team.manage')
  @Post('settings/sandbox')
  @HttpCode(200)
  async sandbox(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Sandbox, body);
    if (!b.sandbox && b.confirm !== LIVE_PHRASE) throw new BadRequestException(`Type ${LIVE_PHRASE} to switch to Live.`);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const before = await sandboxOn(tx);
      await tx.query(
        `INSERT INTO company_setting (tenant_id, sandbox_mode, updated_by) VALUES (app_current_tenant(), $1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET sandbox_mode = EXCLUDED.sandbox_mode, updated_at = now(), updated_by = EXCLUDED.updated_by`, [b.sandbox, req.actor]);
      if (before !== b.sandbox) await audit(tx, { actor: req.actor, action: b.sandbox ? 'settings.sandbox_on' : 'settings.live_on', entity: 'settings', entityId: 'sandbox_mode', data: { from: before, to: b.sandbox } });
      return { sandbox: b.sandbox };
    });
  }
}
