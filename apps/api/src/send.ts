import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { z } from 'zod';
import { can, isCustomerRecipient } from '@marsa/access';
import { withoutViewer, withTenant, type Tx } from '@marsa/db';
import { assertMayMessage, audit, OutboundBlocked } from '@marsa/kernel';
import { buildRfc822, contentHash, decryptTokens, Gmail, googleConfig, hashMessageId, normaliseAddress, ReconnectNeeded, SEND_SCOPE, encryptTokens } from '@marsa/mail';
import { queries, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.ts';
import { Need, recordDenial, requireCan } from './permissions.ts';
import { isParticipant, visibleFinding } from './visibility.ts';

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
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT * FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [u.userId])).rows[0]);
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
      sandbox: await sandboxOn(tx), owner: await ownerAddress(tx),
      mailbox: req.session ? (await tx.query(`SELECT address, status, send_allowed, send_paused FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' LIMIT 1`, [req.session.userId])).rows[0] ?? null : null,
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
      const prior = (await tx.query(`SELECT id, status FROM outbound_message WHERE idempotency_key = $1`, [b.idempotency_key])).rows[0];
      if (prior) throw new ConflictException('This confirmation was already used. Start again from the message.');
      const sandbox = await sandboxOn(tx);
      const owner = await ownerAddress(tx);
      if (sandbox && !owner) throw new ConflictException('Sandbox needs an Owner address to deliver to.');
      const known = await knownAddresses(tx, f.shipment_id);
      const newRecipients = [...to, ...cc].filter((a) => !known.has(a!)) as string[];
      const view = {
        from: mb.address as string, to: to as string[], cc: cc as string[], subject: b.subject, body: b.body, attachments: [] as string[], sandbox,
        delivered_to: sandbox ? [owner!] : (to as string[]), delivered_subject: sandbox ? `[SANDBOX] ${b.subject}` : b.subject,
      };
      const hash = contentHash(view);
      const id = (await tx.query(
        `INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, mailbox_id, created_by, idempotency_key, from_addr, to_addrs, cc_addrs, subject, body,
           content_hash, new_recipients, sandbox, delivered_to, delivered_subject)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
        [f.shipment_id, f.id, mb.id, `user:${u.userId}`, b.idempotency_key, view.from, view.to, view.cc, view.subject, view.body, hash, newRecipients, sandbox,
          view.delivered_to, view.delivered_subject])).rows[0].id;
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
    const row = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT * FROM outbound_message WHERE id = $1`, [id])).rows[0]);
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

    const mime = buildRfc822({ from: row.from_addr, to: row.delivered_to, cc: row.sandbox ? [] : row.cc_addrs, subject: row.delivered_subject, body: row.body });
    try {
      const gmail = new Gmail(cfg, decryptTokens(mb.token_ciphertext), async (t) => {
        await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE mailbox SET token_ciphertext = $2 WHERE id = $1`, [mb.id, encryptTokens(t)]));
      });
      const sent = await gmail.sendRaw(mime.bytes);
      const rfcId = (await gmail.messageIdHeader(sent.id).catch(() => null)) ?? mime.messageId;
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
        await tx.query(
          `UPDATE outbound_message SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5 WHERE id = $1`,
          [id, sent.id, sent.threadId, rfcId, hashMessageId(rfcId)]);
        await audit(tx, {
          actor: req.actor, action: 'message.sent', entity: 'finding', entityId: row.finding_id,
          data: { outbound_id: id, shipment_id: row.shipment_id, mailbox: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, delivered_to: row.delivered_to,
            subject: row.subject, content_hash: row.content_hash, sandbox: row.sandbox, provider_message_id: sent.id, thread_id: sent.threadId },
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
