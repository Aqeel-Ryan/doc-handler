import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { can, type Person } from '@spot/access';
import { withTenant } from '@spot/db';
import { audit, canEditRfq, type Viewer } from '@spot/kernel';
import { makeRfqMailDraft, partnerOfSender, rfqLinkOf, type RfqLink } from '@spot/intake/inbox';
import { draftPartnerThreadReply, editRequestDraft, SourcingError } from '@spot/sourcing/service';
import { ccCommonByDefault, ManageDenied } from '@spot/mail';
import { bodyParts, withComposePort, ComposeGone, ComposeInvalid, FooterUnavailable, type ComposePort } from '@spot/mail/compose';
import { InboxNotFound, MailNeedsReconnect, MailReadOnly, MailUnavailable, withMailPort, type InboxMessage } from '@spot/mail/inbox';
import { sniff } from '@spot/vision';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { guardedStore } from '../../common/storage.ts';
import { storeFor } from '../send/doors.ts';
import { FOOTER_TEXT } from '../footer/footer.strings.ts';
import { parse } from '../../common/zod.ts';
import { peopleOf, visibleRfq } from '../quotation/rfq-access.ts';
import { COMPOSE_TEXT } from './compose.strings.ts';
import { INBOX_TEXT } from './inbox.strings.ts';

const UUID = /^[0-9a-f-]{36}$/i;
const OPAQUE = /^[A-Za-z0-9_=+.-]{1,400}$/;

/**
 * COMPOSING (step 3c): reply, reply all, forward, new mail, drafts, files and Send, for the signed-in person's OWN mailbox. Every route here is a person's click (POST, PUT or DELETE: CSRF-checked, rate-limited);
 * this controller holds the ONLY calls to '@spot/mail/compose', and nothing else may import it (apps/api/test/no-auto-send.unit.test.ts).
 *
 *  - Ordinary mail (not linked to an RFQ): the draft lives in the PROVIDER's Drafts folder and is fetched live; MARSA stores NOTHING of it (no text, subject or address, not even in the audit log: the audit keeps the mailbox
 *    and the COUNT of recipients and files). Send hands that draft to the provider, which consumes it: a second click finds no draft and is answered "already sent".
 *  - RFQ mail (a reply, reply all or forward of a mail in an RFQ's bunch): `mode: 'rfq'`. An rfq_message DRAFT is made and the person sends it from the RFQ through the ONE Send route with all its checks. The plain
 *    route REFUSES an RFQ-linked mail on the server, whatever the client asked for (rule: the mail, or the draft's In-Reply-To / References / thread, links to an RFQ).
 *  - Which mailbox sends: always the person's OWN personal mailbox. The common mailbox never sends (read-only for everyone); a reply to its mail goes out from the person's own mailbox with the common address in Cc.
 */
const addrList = z.array(z.string().max(320)).max(100);
const patchSchema = z.object({ to: addrList.optional(), cc: addrList.optional(), bcc: addrList.optional(), subject: z.string().max(1000).optional(), html: z.string().max(600_000).optional(), text: z.string().max(600_000).optional() }).strict();
const startSchema = z.object({ mode: z.enum(['plain', 'rfq']).optional() }).strict();
const newSchema = z.object({ kind: z.literal('new') }).strict();
const attachSchema = z.object({ name: z.string().min(1).max(255), type: z.string().max(200).optional(), data: z.string().max(30_000_000) }).strict();
const sendNewSchema = patchSchema.extend({ clientKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional() }).strict();

/** Files a mail program would refuse or run: never attached (the malware scan is on top of this, not instead of it). */
const BLOCKED_NAME = /\.(?:exe|com|bat|cmd|scr|pif|msi|msp|dll|js|jse|vbs|vbe|wsf|wsh|ps1|jar|lnk|hta|cpl|reg)$/i;
/** Recent "send new" clicks, by the client's own key: a double click in the same process is told "already sent". Memory only; it holds a random key and a time, nothing about the mail. */
const recentNew = new Map<string, number>();

interface Box { id: string; kind: 'personal' | 'common'; provider: 'google' | 'microsoft' | 'imap'; address: string; status: string; mail_tier: 'read' | 'manage'; send_allowed: boolean; send_paused: boolean; user_id: string }

@Controller('inbox')
export class ComposeController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private person = (req: AuthedRequest): Person => ({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });
  private viewer = (req: AuthedRequest): Viewer => ({ userId: req.session.id, role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });
  private composeWith = <T>(mailboxId: string, req: AuthedRequest, f: (p: ComposePort) => Promise<T>): Promise<T> =>
    (this.deps.compose?.withPort ?? withComposePort)(this.deps.db, mailboxId, req.session.id, { ...(this.deps.compose?.options ?? this.deps.inbox?.options ?? {}), footerObjects: this.footerObjects() }, (p) => f(p)).catch((e) => this.fail(e));
  /** Where the footer's logo is read from when a draft is made: the private object store (a read of the person's own logo; nothing is written). */
  private footerObjects() { const s = storeFor(this.deps); return s ? guardedStore(s) : null; }
  private readWith = <T>(mailboxId: string, f: Parameters<typeof withMailPort<T>>[3]): Promise<T> =>
    (this.deps.inbox?.withPort ?? withMailPort)(this.deps.db, mailboxId, this.deps.inbox?.options ?? {}, f).catch((e) => this.fail(e));

  /** Composing is for a person who may manage mail (a coordinator, or an Owner the Admin marked as also a coordinator). Everyone else, the Admin and a Manager included, gets 404 as for the rest of the inbox. */
  private mayCompose(req: AuthedRequest): void { if (!can(this.person(req), 'mail.manage')) throw notFound(); }

  private async box(req: AuthedRequest, id: string): Promise<Box | null> {
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, kind, provider, address, status, mail_tier, send_allowed, send_paused, user_id FROM mailbox WHERE id = $1 AND status <> 'disconnected' AND (kind = 'common' OR user_id = $2)`, [id, req.session.id])).rows[0] ?? null);
  }

  /** The person's OWN personal mailbox for drafts: someone else's (or none) is 404; the common mailbox is 409; the read tier is "allow managing mail first". */
  private async ownManaged(req: AuthedRequest, id: string): Promise<Box> {
    this.mayCompose(req);
    const b = await this.box(req, id);
    if (!b) throw notFound();
    if (b.kind === 'common') throw new Coded(409, 'read_only', INBOX_TEXT.readOnly);
    if (b.mail_tier !== 'manage') throw new Coded(409, 'manage_needed', COMPOSE_TEXT.manageFirst);
    return b;
  }

  private fail(e: unknown, ctx: 'draft' | 'send' = 'draft'): never {
    if (e instanceof Coded) throw e;
    const gone = () => (ctx === 'send' ? new Coded(409, 'already_sent', COMPOSE_TEXT.alreadySent) : new Coded(404, 'draft_gone', COMPOSE_TEXT.draftGone));
    if (e instanceof FooterUnavailable) throw new Coded(503, 'footer_unavailable', FOOTER_TEXT.unavailable);
    if (e instanceof ComposeGone) throw gone();
    if (e instanceof ComposeInvalid) {
      if (e.code === 'bad_id') throw gone();
      if (e.code === 'bad_address') throw new Coded(422, 'bad_address', COMPOSE_TEXT.badAddress);
      if (e.code === 'no_recipient') throw new Coded(422, 'no_recipient', COMPOSE_TEXT.noRecipient);
      if (e.code === 'too_many') throw new Coded(422, 'too_many', COMPOSE_TEXT.tooMany);
      throw new Coded(413, 'too_big', COMPOSE_TEXT.tooBig);
    }
    if (e instanceof InboxNotFound) throw new Coded(404, 'mail_gone', INBOX_TEXT.notFound);
    if (e instanceof MailNeedsReconnect) throw new Coded(409, 'reconnect_needed', INBOX_TEXT.reconnect);
    if (e instanceof MailReadOnly || e instanceof ManageDenied) throw new Coded(409, 'manage_needed', COMPOSE_TEXT.manageFirst);
    if (e instanceof MailUnavailable) throw ctx === 'send' ? new Coded(503, 'send_failed', COMPOSE_TEXT.sendUnavailable) : new Coded(503, 'mail_unavailable', INBOX_TEXT.unavailable);
    throw e;
  }

  /** The strict plain-route rule: a draft (or a mail) whose id, thread or In-Reply-To / References is linked to an RFQ is RFQ mail. */
  private async rfqOf(req: AuthedRequest, box: Pick<Box, 'id' | 'provider'>, o: { portId: string | null; threadId: string | null; headerIds: Array<string | null | undefined> }): Promise<RfqLink | null> {
    return withTenant(this.deps.db, req.tenantId, (tx) => rfqLinkOf(tx, { mailboxId: box.id, provider: box.provider, portId: o.portId, threadId: o.threadId, headerIds: o.headerIds.filter((x): x is string => !!x) }, this.viewer(req)));
  }
  private refuseRfq(l: RfqLink): never {
    if (!l.visible) throw new Coded(409, 'rfq_not_yours', COMPOSE_TEXT.rfqNotYours);
    throw new Coded(409, 'rfq_mail', COMPOSE_TEXT.rfqMail, { reference: l.reference, rfqId: l.rfqId });
  }

  // ── start: reply, reply all, forward (the mode is decided HERE, per mail) ──

  private async start(req: AuthedRequest, mailboxId: string, id: string, kind: 'reply' | 'replyAll' | 'forward', body: unknown) {
    this.mayCompose(req);
    if (!OPAQUE.test(id)) throw notFound(INBOX_TEXT.notFound);
    const hint = parse(startSchema, body ?? {});
    const src = await this.box(req, mailboxId);
    if (!src) throw notFound();
    // the sending mailbox: the person's own personal mailbox, whichever mailbox the mail is in (the common mailbox never sends)
    const own = src.kind === 'personal' ? src : await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, kind, provider, address, status, mail_tier, send_allowed, send_paused, user_id FROM mailbox WHERE user_id = $1 AND kind = 'personal' AND status <> 'disconnected' ORDER BY connected_at LIMIT 1`, [req.session.id])).rows[0] as Box | undefined);
    if (!own) throw new Coded(409, 'need_own_mailbox', COMPOSE_TEXT.needOwn);
    const msg = await this.readWith(src.id, (p) => p.message(id, { showImages: false }));
    const link = await this.rfqOf(req, src, { portId: id, threadId: msg.threadId, headerIds: [msg.messageIdHeader, msg.inReplyTo, ...(msg.references ?? [])] });
    if (link) {
      if (hint.mode === 'plain' || !link.visible) this.refuseRfq(link);   // no client bypass: asking for plain on RFQ mail is refused
      return this.startRfq(req, link, kind, msg, src, own);
    }
    if (hint.mode === 'rfq') throw new Coded(409, 'not_rfq', COMPOSE_TEXT.mustUsePlain);
    if (own.mail_tier !== 'manage') throw new Coded(409, 'manage_needed', COMPOSE_TEXT.manageFirst);
    const commonAddress = await this.commonAddress(req);
    const ccCommon = await withTenant(this.deps.db, req.tenantId, (tx) => ccCommonByDefault(req.session.id, { tx }));
    const draft = await this.readWith(src.id, (rp) => this.composeWith(own.id, req, (cp) => cp.start({
      kind, commonAddress, ccCommon,
      source: { id, sameMailbox: src.id === own.id, fromCommon: src.kind === 'common', message: msg, fetchAttachment: (aid) => this.scanned(rp.attachment(id, aid)) },
    })));
    return { mode: 'plain' as const, mailboxId: own.id, draft };
  }

  private async commonAddress(req: AuthedRequest): Promise<string | null> {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ((await tx.query(`SELECT address FROM mailbox WHERE kind = 'common' AND status <> 'disconnected' LIMIT 1`)).rows[0]?.address
      ?? (await tx.query(`SELECT common_mailbox_address AS address FROM company_setting`)).rows[0]?.address ?? null));
  }

  private async startRfq(req: AuthedRequest, link: RfqLink, kind: 'reply' | 'replyAll' | 'forward', msg: InboxMessage, src: Box, own: Box) {
    const common = await this.commonAddress(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, link.rfqId);
      if (!canEditRfq(this.viewer(req), peopleOf(rfq))) throw new Coded(403, 'forbidden', 'This RFQ is not yours to send for.');
      const source = { from: msg.from, to: msg.to, cc: msg.cc, subject: msg.subject, messageIdHeader: msg.messageIdHeader, references: msg.references ?? [], fromCommon: src.kind === 'common' };
      const actor = `user:${req.session.id}`;
      // a partner's mail is answered by the partner writer (it refuses to name the customer); everything else by the customer-side writer
      const partnerId = kind === 'forward' ? null : await partnerOfSender(tx, msg.from?.address ?? null);
      if (partnerId && kind !== 'forward') {
        try {
          const made = await draftPartnerThreadReply(tx, { rfqId: link.rfqId, userId: req.session.id, actor, partnerId, senderMailboxId: own.id, senderAddress: own.address, source, kind });
          return { mode: 'rfq' as const, rfqId: link.rfqId, reference: link.reference, messageId: made.messageId, kind: 'partner_followup' };
        } catch (e) { if (e instanceof SourcingError) throw new Coded(422, e.code, e.message); throw e; }
      }
      const made = await makeRfqMailDraft(tx, { rfqId: link.rfqId, userId: req.session.id, actor, kind, senderMailboxId: own.id, senderAddress: own.address, commonAddress: common, source });
      return { mode: 'rfq' as const, rfqId: link.rfqId, reference: link.reference, messageId: made.messageId, kind: made.kind };
    });
  }

  /** Bytes of a forwarded file pass the malware scan like every attachment route: no scanner, or a scanner that cannot answer, is a refusal and nothing is copied. */
  private async scanned(p: Promise<{ name: string; type: string; bytes: Uint8Array }>): Promise<{ name: string; type: string; bytes: Uint8Array }> {
    const a = await p;
    const scan = await this.deps.scanner?.scan(a.bytes).catch(() => null);
    if (!scan) throw new Coded(503, 'scan_unavailable', INBOX_TEXT.scanUnavailable);
    if (!scan.clean) throw new Coded(422, 'refused_malware', INBOX_TEXT.scanRefused);
    return a;
  }

  @Post(':mailboxId/messages/:id/reply') @HttpCode(200)
  reply(@Req() req: AuthedRequest, @Param('mailboxId') m: string, @Param('id') id: string, @Body() body: unknown) { return this.start(req, m, id, 'reply', body); }

  @Post(':mailboxId/messages/:id/reply-all') @HttpCode(200)
  replyAll(@Req() req: AuthedRequest, @Param('mailboxId') m: string, @Param('id') id: string, @Body() body: unknown) { return this.start(req, m, id, 'replyAll', body); }

  @Post(':mailboxId/messages/:id/forward') @HttpCode(200)
  forward(@Req() req: AuthedRequest, @Param('mailboxId') m: string, @Param('id') id: string, @Body() body: unknown) { return this.start(req, m, id, 'forward', body); }

  // ── drafts (in the provider's Drafts folder) ──

  @Post(':mailboxId/drafts') @HttpCode(200)
  async newDraft(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Body() body: unknown) {
    parse(newSchema, body ?? { kind: 'new' });
    const b = await this.ownManaged(req, mailboxId);
    return { mode: 'plain' as const, mailboxId: b.id, draft: await this.composeWith(b.id, req, (p) => p.start({ kind: 'new' })) };
  }

  private async draftOp<T>(req: AuthedRequest, mailboxId: string, id: string, f: (p: ComposePort, box: Box) => Promise<T>): Promise<T> {
    const b = await this.ownManaged(req, mailboxId);
    if (!OPAQUE.test(id)) throw notFound(COMPOSE_TEXT.draftGone);
    return this.composeWith(b.id, req, (p) => f(p, b));
  }

  /**
   * "Continue in the RFQ draft" (owner's answer 11): a plain draft whose mail became an RFQ is refused at Send, and the refusal offers this one click. It makes the RFQ's own draft (the same writers, the
   * same footer, the one Send route) and carries the person's OWN words across: the words they typed, without the footer or the quoted original (those are made again by the RFQ draft). The plain draft is
   * left where it is, so nothing is lost. A person's click; nothing is sent.
   */
  @Post(':mailboxId/drafts/:id/continue-in-rfq') @HttpCode(200)
  async continueInRfq(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    return this.draftOp(req, mailboxId, id, async (p, b) => {
      const d = await p.get(id).catch((e) => this.fail(e, 'draft'));
      const link = await this.rfqOf(req, b, { portId: id, threadId: d.threadId, headerIds: [d.messageIdHeader, d.inReplyTo, ...d.references] });
      if (!link) throw new Coded(409, 'not_rfq', COMPOSE_TEXT.mustUsePlain);
      if (!link.visible) this.refuseRfq(link);
      const kind = !d.inReplyTo && /^\s*(?:fwd?|fw|تحويل)\s*:/i.test(d.subject) ? 'forward' : 'reply';
      const first = d.to[0] ?? null;
      const msg = { from: first ? { name: null, address: first } : null, to: [{ name: null, address: b.address }], cc: [], subject: d.subject, messageIdHeader: d.inReplyTo, references: d.references } as unknown as InboxMessage;
      const made = await this.startRfq(req, link, kind, msg, b, b);
      const words = ownWords(d.text);
      await withTenant(this.deps.db, req.tenantId, async (tx) => {
        if (made.kind === 'partner_followup') {
          // a partner's draft is written only through the guarded partner writer: it refuses words that name the customer
          try { await editRequestDraft(tx, `user:${req.session.id}`, made.messageId, { body: words }, link.rfqId); } catch (e) { if (e instanceof SourcingError) throw new Coded(422, e.code, e.message); throw e; }
        } else {
          await tx.query(`UPDATE rfq_message SET body = $2, updated_at = now() WHERE id = $1 AND status = 'draft' AND kind IN ('customer_reply', 'rfq_forward')`, [made.messageId, words]);
          if (kind === 'forward' && made.kind === 'rfq_forward') await tx.query(`UPDATE rfq_message SET to_addrs = $2, cc_addrs = $3 WHERE id = $1 AND status = 'draft' AND kind = 'rfq_forward'`, [made.messageId, d.to.slice(0, 50), d.cc.slice(0, 50)]);
        }
        await audit(tx, { actor: `user:${req.session.id}`, action: 'message.continued_in_rfq', entity: 'rfq_message', entityId: made.messageId, data: { kind: made.kind, words: words.length > 0 } });
      });
      return made;
    });
  }

  @Get(':mailboxId/drafts/:id')
  async getDraft(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.draftOp(req, mailboxId, id, (p) => p.get(id)); }

  @Put(':mailboxId/drafts/:id')
  async saveDraft(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Body() body: unknown) {
    const patch = parse(patchSchema, body);
    if (patch.html !== undefined && patch.text !== undefined) throw new Coded(422, 'bad_body', COMPOSE_TEXT.badBody);
    return this.draftOp(req, mailboxId, id, (p) => p.save(id, patch));
  }

  @Delete(':mailboxId/drafts/:id')
  async deleteDraft(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.draftOp(req, mailboxId, id, async (p) => { await p.remove(id); return { ok: true }; }); }

  /**
   * A file for a draft. The bytes arrive as base64 in the request, pass through memory (the malware scan first, fail closed: no scanner or no answer is a 503 and nothing is attached; a refusal is 422), are named and typed
   * by what they ARE (the type is sniffed from the bytes, never taken from the name or the declared type; some kinds of file are never attached) and go straight to the provider. 20 MB a file, 25 MB in all. Never written to disk or the database.
   */
  @Post(':mailboxId/drafts/:id/attachments') @HttpCode(200)
  async attach(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(attachSchema, body);
    const bytes = new Uint8Array(Buffer.from(b.data, 'base64'));
    if (!bytes.length) throw new Coded(422, 'bad_file', COMPOSE_TEXT.fileEmpty);
    if (bytes.length > 20 * 1024 * 1024) throw new Coded(413, 'too_big', COMPOSE_TEXT.tooBig);
    const name = Array.from(b.name, (c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 || '\\/:*?"<>|'.includes(c) ? '_' : c)).join('').trim().slice(0, 200) || 'attachment';
    if (BLOCKED_NAME.test(name)) throw new Coded(422, 'file_blocked', COMPOSE_TEXT.fileBlocked);
    const scan = await this.deps.scanner?.scan(bytes).catch(() => null);
    if (!scan) throw new Coded(503, 'scan_unavailable', INBOX_TEXT.scanUnavailable);
    if (!scan.clean) throw new Coded(422, 'refused_malware', INBOX_TEXT.scanRefused);
    const kinds: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };
    const type = kinds[sniff(bytes) ?? ''] ?? 'application/octet-stream';
    return this.draftOp(req, mailboxId, id, (p) => p.addAttachment(id, { name, type, bytes }));
  }

  @Delete(':mailboxId/drafts/:id/attachments/:aid')
  async detach(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Param('aid') aid: string) {
    if (!OPAQUE.test(aid)) throw notFound(COMPOSE_TEXT.draftGone);
    return this.draftOp(req, mailboxId, id, (p) => p.removeAttachment(id, aid));
  }

  // ── Send: a person's click; the provider consumes the draft ──

  private async sendNow(req: AuthedRequest, b: Box, id: string, p: ComposePort): Promise<{ ok: true; sent: true }> {
    if (!b.send_allowed) throw new Coded(409, 'send_not_allowed', COMPOSE_TEXT.sendNotAllowed);
    if (b.send_paused) throw new Coded(409, 'send_paused', COMPOSE_TEXT.sendPaused);
    const d = await p.get(id).catch((e) => this.fail(e, 'send'));
    const link = await this.rfqOf(req, b, { portId: id, threadId: d.threadId, headerIds: [d.messageIdHeader, d.inReplyTo, ...d.references] });
    if (link) this.refuseRfq(link);   // the server's own rule: RFQ mail goes only through the RFQ's Send route
    if (!d.to.length && !d.cc.length && !d.bcc.length) throw new Coded(422, 'no_recipient', COMPOSE_TEXT.noRecipient);
    await p.sendDraft(id).catch((e) => this.fail(e, 'send'));
    // what is recorded: who, which mailbox, how many recipients and files. Never an address, a subject or text.
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: `user:${req.session.id}`, action: 'mail.sent_plain', entity: 'mailbox', entityId: b.id, data: { recipients: d.to.length + d.cc.length + d.bcc.length, attachments: d.attachments.length } }))
      .catch((e) => console.error(`[compose] a mail was sent but its audit line could not be written: ${e instanceof Error ? e.message : 'failed'}`));
    return { ok: true, sent: true };
  }

  /** Send the draft: the person's click. The provider's draft is the unit (sending consumes it), so a repeated click is "already sent". Nothing about the mail is stored here. */
  @Post(':mailboxId/drafts/:id/send') @HttpCode(200)
  async send(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    return this.draftOp(req, mailboxId, id, (p, b) => this.sendNow(req, b, id, p));
  }

  /** New mail written in one go (to, subject, text): the draft is created first, then sent, so a failure leaves the draft in Drafts (its id is in the answer's params). */
  @Post(':mailboxId/send-new') @HttpCode(200)
  async sendNew(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Body() body: unknown) {
    const { clientKey, ...patch } = parse(sendNewSchema, body);
    if (patch.html !== undefined && patch.text !== undefined) throw new Coded(422, 'bad_body', COMPOSE_TEXT.badBody);
    const b = await this.ownManaged(req, mailboxId);
    const now = Date.now();
    for (const [k, t] of recentNew) if (now - t > 10 * 60_000) recentNew.delete(k);
    const key = clientKey ? `${req.session.id}:${clientKey}` : null;
    if (key && recentNew.has(key)) throw new Coded(409, 'already_sent', COMPOSE_TEXT.alreadySent);
    if (key) recentNew.set(key, now);
    return this.composeWith(b.id, req, async (p) => {
      // the person's words are the body the footer goes after (the footer is part of the draft the provider holds, as for every draft)
      const words = patch.html !== undefined ? bodyParts({ html: patch.html }) : patch.text !== undefined ? bodyParts({ text: patch.text }) : null;
      const made = await p.start(words ? { kind: 'new', initial: words } : { kind: 'new' });
      let id = made.id;
      try {
        const { html: _h, text: _t, ...rest } = patch;
        if (Object.keys(rest).length) id = (await p.save(id, rest)).id;
        return await this.sendNow(req, b, id, p);
      } catch (e) {
        if (key && !(e instanceof Coded && e.code === 'already_sent')) recentNew.delete(key);   // nothing went: the same click may be tried again
        if (e instanceof Coded) throw new Coded(e.getStatus(), e.code, (e.getResponse() as { message: string }).message, { ...e.params, draftId: id });
        throw e;
      }
    });
  }
}

/**
 * The words the person typed in a plain draft's text part: everything before the footer ("-- " on a line of its own), the quoted original ("> " lines, "On ... wrote:", a forwarded-message header). The RFQ
 * draft makes its own footer and carries no quoted text (nothing of the customer's mail is copied: DECISIONS 13).
 */
export function ownWords(text: string): string {
  const cut = [/\n-- ?\r?\n/, /\n-{5,} ?Forwarded message ?-{5,}/i, /\n>/, /\nOn .{3,200} wrote:\s*(?:\n|$)/i, /\nفي .{3,200} كتب[^\n]*:\s*(?:\n|$)/].map((re) => re.exec(`\n${text}`)?.index).filter((i): i is number => i !== undefined);
  const end = cut.length ? Math.min(...cut) : text.length + 1;
  return `\n${text}`.slice(0, end).trim().slice(0, 20000);
}
