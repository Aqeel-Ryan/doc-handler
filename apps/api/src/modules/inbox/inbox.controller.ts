import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { can, type Person } from '@spot/access';
import { withTenant } from '@spot/db';
import { fetchOriginal as realFetch } from '@spot/mail';
import type { Viewer } from '@spot/kernel';
import { partnerForSender } from '@spot/sourcing/service';
import { linkedPartnerReader } from './link-partner.ts';
import { dismiss, dismissCommon, undismissCommon, loadBunchRefs, makeRfqCapability, loadPanel, loadTodo, marksForPage, portIdOf, undismiss, markLooked, type Marks } from '@spot/intake/inbox';
import { linkPartnerReply, makeRfqFromMail, toInbound } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';
import { moodForRfq } from '@spot/signals/service';
import { InboxNotFound, InboxTooLarge, InboxUnsupported, MailNeedsReconnect, MailReadOnly, MailUnavailable, withMailPort, type MailReadPort, type ManageOp } from '@spot/mail/inbox';
import { manageMessage } from '@spot/mail/manage';
import { makeReadEnquiryImages, readAttachmentText, sniff } from '@spot/vision';
import { fakeVisionEnabled, fakeVisionReader } from '../rfqs/fake-vision.ts';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { requestLang } from '../../common/lang.ts';
import { INBOX_TEXT } from './inbox.strings.ts';

const UUID = /^[0-9a-f-]{36}$/i;
/** Provider ids are opaque (letters, digits and a few signs); anything longer or odder is not one of ours. */
const OPAQUE = /^[A-Za-z0-9_=+.-]{1,400}$/;
const VIEWABLE: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

const changesQuery = z.object({ folder: z.string().regex(OPAQUE).optional(), since: z.string().max(2000).optional() }).strict();
const panelQuery = z.object({ mailbox: z.string().regex(UUID).optional(), message: z.string().regex(OPAQUE).optional(), rfqId: z.string().regex(UUID).optional(), look: z.enum(['0', '1']).optional() }).strict();
/** "To do" takes no options at all: a Possible RFQ is only ever COUNTED there (decision 37 item 8, the owner's ruling), so there is no flag that could list one. */
const todoQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).optional(), cursor: z.string().max(120).optional() }).strict();
const bunchQuery = z.object({ look: z.enum(['0', '1']).optional() }).strict();

const listQuery = z.object({
  folder: z.string().regex(OPAQUE).optional(),
  cursor: z.string().max(2000).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
}).strict();

/** The sender-side bulk headers are for the sorter only: they never go to the browser. */
const noBulk = <T extends { bulk?: unknown }>(m: T): Omit<T, 'bulk'> => { const { bulk: _b, ...rest } = m; return rest; };

/** The marks of one message as response fields (nothing for ordinary mail). */
const pick = (m: Marks | undefined): Partial<Marks> => ({ ...(m?.rfq ? { rfq: m.rfq } : {}), ...(m?.possible ? { possible: m.possible } : {}), ...(m?.dismissed ? { dismissed: m.dismissed } : {}), ...(m?.partnerReply ? { partnerReply: m.partnerReply } : {}) });

/** What the provider's failures are called to the person (docs/records/INBOX-READ-STATE.md). Anything else is rethrown (a 500, logged without mail). */
function mailHttp(e: unknown): never {
  if (e instanceof InboxNotFound) throw new Coded(404, 'mail_gone', INBOX_TEXT.notFound);
  if (e instanceof InboxTooLarge) throw new Coded(413, 'too_large', INBOX_TEXT.tooLarge);
  if (e instanceof MailNeedsReconnect) throw new Coded(409, 'reconnect_needed', INBOX_TEXT.reconnect);
  if (e instanceof MailReadOnly) throw new Coded(409, 'read_only', INBOX_TEXT.readOnly);
  if (e instanceof InboxUnsupported) throw new Coded(409, 'no_archive', INBOX_TEXT.noArchive);
  if (e instanceof MailUnavailable) throw new Coded(503, 'mail_unavailable', INBOX_TEXT.unavailable);
  throw e;
}

/**
 * The inbox: a person's own mailbox and the common mailbox, live from the provider (docs/plans/INBOX.md). NOTHING of a mail is written to the database, a log, a file or a cache: each
 * request asks the provider, answers the signed-in person and forgets (responses carry Cache-Control: no-store). Reading never changes a mail's state (decision 31): only the explicit
 * POST routes below do, and only for the person's own mailbox connected with the manage tier.
 *
 * Who sees what: a person who may read mail (a coordinator, or an Owner the Admin marked as also a coordinator) sees their own personal mailbox and the common mailbox, nothing else.
 * Another person's personal mailbox, a mailbox of another company, and everything for the Admin, a Manager and a plain Owner answer 404, as one that is not there.
 */
@Controller('inbox')
export class InboxController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private person = (req: AuthedRequest): Person => ({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });
  private opts = () => this.deps.inbox?.options ?? {};
  private noStore = (res: Response) => { res.setHeader('Cache-Control', 'no-store'); };

  /** The mailbox, if this person may read it: their own personal one, or the common one. Otherwise 404. */
  private async mailbox(req: AuthedRequest, id: string, need: 'mail.read' | 'mail.manage' = 'mail.read') {
    if (!UUID.test(id) || !can(this.person(req), need)) throw notFound();
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, kind, provider, address, status, mail_tier FROM mailbox WHERE id = $1 AND status <> 'disconnected' AND (kind = 'common' OR user_id = $2)`, [id, req.session.id])).rows[0] ?? null);
    if (!mb) throw notFound();
    return mb as { id: string; kind: 'personal' | 'common'; provider: string; address: string; status: string; mail_tier: 'read' | 'manage' };
  }

  private viaPort<T>(mailboxId: string, f: (port: MailReadPort) => Promise<T>): Promise<T> {
    return (this.deps.inbox?.withPort ?? withMailPort)(this.deps.db, mailboxId, this.opts(), (port) => f(port)).catch(mailHttp);
  }

  @Get('mailboxes')
  async mailboxes(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    this.noStore(res);
    if (!can(this.person(req), 'mail.read')) throw new Coded(403, 'forbidden', 'You cannot do that.');
    const rows = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, kind, provider, address, status, mail_tier, send_allowed FROM mailbox WHERE status <> 'disconnected' AND (kind = 'common' OR user_id = $1) ORDER BY kind, address`, [req.session.id])).rows);
    return {
      items: rows.map((m) => ({
        id: m.id, kind: m.kind, provider: m.provider, address: m.address, status: m.status,
        tier: m.mail_tier, canManage: m.kind === 'personal' && m.mail_tier === 'manage' && can(this.person(req), 'mail.manage'),
        // the person's OWN mailbox that is still read-only: the screen says why, once (GET /inbox/notices, key manage_consent_needed), and offers "Allow managing mail"
        needsConsent: m.kind === 'personal' && m.status === 'connected' && m.mail_tier === 'read' && can(this.person(req), 'mail.manage'),
        canSend: m.kind === 'personal' && m.mail_tier === 'manage' && !!m.send_allowed && can(this.person(req), 'mail.manage'),
      })),
    };
  }

  private viewer = (req: AuthedRequest): Viewer => ({ userId: req.session.id, role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });
  private mayWork(req: AuthedRequest): void { if (!can(this.person(req), 'mail.read')) throw new Coded(403, 'forbidden', 'You cannot do that.'); }

  /** "To do": only RFQ work waiting on this person (counts and items, each item a bunch with ONE next step). Possible RFQs are counted, not listed. */
  @Get('todo')
  async todo(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Query() query: unknown) {
    this.noStore(res);
    this.mayWork(req);
    const q = parse(todoQuery, query);
    return withTenant(this.deps.db, req.tenantId, (tx) => loadTodo(tx, req.session.id, { ...(q.limit ? { limit: q.limit } : {}), ...(q.cursor ? { cursor: q.cursor } : {}) }));
  }

  /**
   * "What Aqeel found" for the RFQ of the selected mail (?mailbox&message) or of an RFQ (?rfqId): the fields, what is missing, who waits on whom, one next step, the social signals.
   * A Possible RFQ answers {kind:'possible', reason, actions:['make_rfq','not_for_us']}. Ordinary mail: 204 and nothing is computed. Opening it sets "last looked" (look=0 does not).
   */
  @Get('panel')
  async panel(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Query() query: unknown) {
    this.noStore(res);
    this.mayWork(req);
    const q = parse(panelQuery, query);
    const v = this.viewer(req);
    const look = q.look !== '0';
    /** The panel, then the mood labels of that RFQ. loadPanel answers null unless this person may see the RFQ (own and unassigned): the labels are read only AFTER that check, never before. */
    const panelOf = (rfqId: string, participants?: Array<{ name: string | null; address: string }>) => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const got = await loadPanel(tx, v, rfqId, { ...(participants ? { participants } : {}), look });
      if (!got) return null;
      const mood = (await moodForRfq(tx, rfqId)).map((m) => ({ kind: m.kind, label: m.label, sentence: m.sentence, reminderCount: m.reminderCount }));
      return { ...got, mood };
    });
    if (q.rfqId) {
      const got = await panelOf(q.rfqId);
      if (!got) throw notFound();
      return got;
    }
    if (!q.mailbox || !q.message) throw new Coded(400, 'bad_request', 'Say which mail, or which RFQ.');
    const mb = await this.mailbox(req, q.mailbox);
    const msg = await this.viaPort(q.mailbox, (p) => p.message(q.message!, { showImages: false }));
    const item = { id: msg.id, threadId: msg.threadId, subject: msg.subject, from: msg.from?.address ?? null, ...(msg.bulk ? { bulk: msg.bulk } : {}) };
    const marks = (await withTenant(this.deps.db, req.tenantId, (tx) => marksForPage(tx, { now: this.deps.now(), userId: req.session.id, viewer: v, mailboxId: q.mailbox!, provider: mb.provider as 'google' | 'microsoft' | 'imap', mailboxKind: mb.kind, mailboxAddress: mb.address, items: [item] }))).get(msg.id);
    if (marks?.rfq) {
      const participants = [msg.from, ...msg.to, ...msg.cc].filter((a): a is { name: string | null; address: string } => !!a);
      const got = await panelOf(marks.rfq.id, participants);
      if (!got) { res.status(204); return; }
      return got;
    }
    if (marks?.possible) {
      const cap = makeRfqCapability(mb.provider as 'google' | 'microsoft' | 'imap', msg.id);   // the same check the two buttons' routes make
      return { kind: 'possible', reason: marks.possible.reason, probablyNot: marks.possible.probablyNot, actions: ['make_rfq', 'not_for_us'], canMakeRfq: cap.ok, ...(cap.ok ? {} : { reasonKey: cap.reasonKey }) };
    }
    if (marks?.partnerReply) {
      // "Partner reply, not linked" (decision 41): the reason, the two actions, and the RFQs this person holds (those with a request to this partner first)
      const cap = makeRfqCapability(mb.provider as 'google' | 'microsoft' | 'imap', msg.id);
      const rfqs = await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const partner = msg.from?.address ? await partnerForSender(tx, msg.from.address) : null;
        return (await tx.query(
          `SELECT r.id, r.reference, c.name AS customer,
                  EXISTS (SELECT 1 FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'partner_request' AND m.status = 'sent' AND m.partner_id = $2::uuid) AS asked
             FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
            WHERE r.assignee_id = $1 AND r.status IN ('open', 'paused') ORDER BY asked DESC, r.created_at DESC LIMIT 100`, [req.session.id, partner?.id ?? null])).rows.map((r) => ({ id: r.id as string, reference: r.reference as string, customer: (r.customer as string | null) ?? null, asked: r.asked === true }));
      });
      return { kind: 'partner_reply', actions: ['link_rfq', 'not_for_us'], canLink: cap.ok, rfqs };
    }
    res.status(204);
    return;
  }

  /**
   * "Link this mail to an RFQ" (decision 41). Only for a mail that is an open "Partner reply, not linked" mark, and only to an RFQ this person holds. The click permits the read: the mail is fetched again from the
   * mailbox, tied to the RFQ as a partner's mail, and the partner reply reader runs on it (the same reading the worker does). Anything else is refused: the action exists nowhere else.
   */
  @Post(':mailboxId/messages/:id/link-rfq') @HttpCode(200)
  async linkRfq(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ rfqId: z.string().uuid() }).strict(), body);
    const mb = await this.mailbox(req, mailboxId);
    const pid = this.intakeId(mb, id);
    const item = await (this.deps.fetchOriginal ?? realFetch)(this.deps.db, mailboxId, pid).catch(() => null);
    if (!item) throw new Coded(404, 'mail_gone', INBOX_TEXT.noRfqFromGone);
    const inbound = await toInbound(item);
    try {
      const done = await runWithUsage({ tenantId: req.tenantId }, () => linkPartnerReply(this.deps.db, req.tenantId, inbound, b.rfqId, req.session.id, { onLinkedMail: linkedPartnerReader(this.deps) }));
      return { ok: true, reference: done.reference };
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      if (m === 'not_a_partner_reply') throw new Coded(409, 'not_a_partner_reply', 'This mail is not a partner reply waiting to be linked.');
      if (m === 'not_your_rfq') throw new Coded(409, 'not_your_rfq', 'Choose one of your own open RFQs.');
      throw e;
    }
  }

  /**
   * The bunch of an RFQ: all its mails across threads and across the mailboxes THIS person may read, oldest first, fetched live from the provider ids (nothing stored). A mail in a mailbox this
   * person may not read is listed as {kind:'other_mailbox'} with its role, direction, time and the mailbox owner's name: no sender, no subject, no text. A mail the mailbox no longer has is {kind:'gone'}.
   * The person must see the RFQ (own and unassigned); a Manager reads the RFQ page but never its mail (404).
   */
  @Get('bunch/:rfqId')
  async bunch(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('rfqId') rfqId: string, @Query() query: unknown) {
    this.noStore(res);
    if (!UUID.test(rfqId) || !can(this.person(req), 'mail.read')) throw notFound();
    const q = parse(bunchQuery, query);
    const v = this.viewer(req);
    const { rfq, refs } = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const got = await loadBunchRefs(tx, v, rfqId);
      if (got.rfq && q.look !== '0') await markLooked(tx, req.session.id, rfqId);
      return got;
    });
    if (!rfq) throw notFound();
    const byBox = new Map<string, typeof refs>();
    for (const r of refs.filter((x) => x.readable)) (byBox.get(r.mailboxId) ?? byBox.set(r.mailboxId, []).get(r.mailboxId)!).push(r);
    const live = new Map<string, unknown>();
    for (const [boxId, list] of byBox) {
      await this.viaPort(boxId, async (p) => {
        for (const r of list.slice(-30)) {
          try {
            const portId = r.providerId ? portIdOf(r.mailboxProvider, r.providerId) : r.messageIdHeader ? await p.findByMessageId(r.messageIdHeader) : null;
            const id = portId ?? (r.messageIdHeader ? await p.findByMessageId(r.messageIdHeader) : null);
            live.set(r.id, id ? noBulk(await p.message(id, { showImages: false })) : null);
          } catch (e) { if (e instanceof InboxNotFound) live.set(r.id, null); else throw e; }
        }
      });
    }
    const items = refs.map((r) => {
      const base = { ref: r.id, role: r.role, direction: r.direction, receivedAt: r.receivedAt, mailboxId: r.mailboxId };
      if (!r.readable) return { kind: 'other_mailbox' as const, ...base, mailboxOwner: r.mailboxOwner };
      const m = live.get(r.id);
      return m ? { kind: 'mail' as const, ...base, message: m as Record<string, unknown> & { receivedAt: string | null } } : { kind: 'gone' as const, ...base };
    }).sort((a, b) => String(('message' in a ? a.message.receivedAt : null) ?? a.receivedAt ?? '').localeCompare(String(('message' in b ? b.message.receivedAt : null) ?? b.receivedAt ?? '')));
    return { rfq: { id: rfq.id, reference: rfq.reference, state: rfq.status }, items };
  }

  @Get(':mailboxId/folders')
  async folders(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    return { folders: await this.viaPort(mailboxId, (p) => p.folders()) };
  }

  /**
   * The list, in the mailbox's own order, live from the provider. Each message may carry two marks the product works out (never stored for ordinary mail):
   * `rfq` {id, reference, state, role}: the mail is in an RFQ's bunch (rfq_mail_ref, or its conversation is on the RFQ) and this person may see that RFQ;
   * `possible` {reason, strong, probablyNot}: a "Possible RFQ" (a stored mark this person has not dismissed, or a live sign from the subject and sender). Ordinary mail carries neither.
   */
  @Get(':mailboxId/messages')
  async messages(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Query() query: unknown) {
    this.noStore(res);
    const mb = await this.mailbox(req, mailboxId);
    const q = parse(listQuery, query);
    let inSent = false;
    const page = await this.viaPort(mailboxId, async (p) => {
      const folders = await p.folders();
      const folder = q.folder ?? folders.find((f) => f.kind === 'inbox')?.id;
      if (!folder) throw new InboxNotFound('no inbox');
      inSent = folders.find((f) => f.id === folder)?.kind === 'sent';   // Sent mail is never a Possible RFQ: its rows get no live sign
      return p.list(folder, { cursor: q.cursor ?? null, q: q.q?.trim() || null, limit: q.limit });
    });
    const marks = await withTenant(this.deps.db, req.tenantId, (tx) => marksForPage(tx, {
      now: this.deps.now(), userId: req.session.id, viewer: this.viewer(req), mailboxId, provider: mb.provider as 'google' | 'microsoft' | 'imap', mailboxKind: mb.kind, mailboxAddress: mb.address, inSent,
      items: page.items.map((m) => ({ id: m.id, threadId: m.threadId, subject: m.subject, from: m.from?.address ?? null, ...(m.bulk ? { bulk: m.bulk } : {}) })),
    }));
    // every row says whether "Make an RFQ from this mail" can work for it (the SAME check the route makes), so the toolbar of any mail can offer it or give the one-line reason
    const can = (id: string) => { const c = makeRfqCapability(mb.provider as 'google' | 'microsoft' | 'imap', id); return { canMakeRfq: c.ok, ...(c.ok ? {} : { makeRfqWhy: c.reasonKey }) }; };
    return { ...page, items: page.items.map((m) => ({ ...noBulk(m), ...pick(marks.get(m.id)), ...can(m.id) })) };
  }

  /** What changed in a folder, with the provider's cheapest call. The client calls it every 60 seconds while the inbox is open and when the window gets focus. Never marks anything read; the token is the client's alone. */
  @Get(':mailboxId/changes')
  async changes(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Query() query: unknown) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    const q = parse(changesQuery, query);
    return this.viaPort(mailboxId, async (p) => {
      const folder = q.folder ?? (await p.folders()).find((f) => f.kind === 'inbox')?.id;
      if (!folder) throw new InboxNotFound('no inbox');
      return p.changes(folder, q.since ?? null);
    });
  }

  @Get(':mailboxId/messages/:id')
  async message(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Query('images') images?: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(id)) throw notFound(INBOX_TEXT.notFound);
    return this.viaPort(mailboxId, async (p) => noBulk(await p.message(id, { showImages: images === '1' })));
  }

  @Get(':mailboxId/threads/:tid')
  async thread(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Param('tid') tid: string, @Query('images') images?: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(tid)) throw notFound(INBOX_TEXT.notFound);
    return this.viaPort(mailboxId, async (p) => { const c = await p.conversation(tid, { showImages: images === '1' }); return { ...c, messages: c.messages.map(noBulk) }; });
  }

  /**
   * One attachment, streamed from memory. The malware scan that stored files pass applies here too, fail closed: no scanner or a scanner that cannot answer is a 503 and nothing is sent; a
   * file the scan refuses is a 422. By default it is a download (Content-Disposition: attachment, bytes as application/octet-stream); `view=1` shows a picture or a PDF inline, judged by the
   * BYTES and never by the name or the declared type (never HTML or SVG). Always nosniff, no-store, and a CSP that loads nothing.
   */
  @Get(':mailboxId/messages/:id/attachments/:aid')
  async attachment(@Req() req: AuthedRequest, @Res() res: Response, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Param('aid') aid: string, @Query('view') view?: string) {
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(id) || !OPAQUE.test(aid)) throw notFound(INBOX_TEXT.notFound);
    const a = await this.viaPort(mailboxId, (p) => p.attachment(id, aid));
    const scan = await this.deps.scanner?.scan(a.bytes).catch(() => null);
    if (!scan) throw new Coded(503, 'scan_unavailable', INBOX_TEXT.scanUnavailable);
    if (!scan.clean) throw new Coded(422, 'refused_malware', INBOX_TEXT.scanRefused);
    const shown = VIEWABLE[sniff(a.bytes) ?? ''];
    const inline = view === '1' && !!shown;
    const name = a.name.replace(/[\r\n"\\/]+/g, '_').slice(0, 200) || 'attachment';
    const star = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    res.set({
      'Content-Type': inline ? shown! : 'application/octet-stream', 'Content-Length': String(a.bytes.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${star}`,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    res.end(Buffer.from(a.bytes));
  }

  // ── a Possible RFQ: the two buttons. Nothing of the mail is stored by either (the mail is fetched again for the first; the second stores only a per-person key) ──

  private intakeId(mb: { provider: string }, id: string): string {
    const cap = makeRfqCapability(mb.provider as 'google' | 'microsoft' | 'imap', id);
    if (!cap.ok) throw new Coded(409, 'not_here', INBOX_TEXT.notHere);
    return cap.intakeId;
  }

  /**
   * "Make an RFQ from it" (on a Possible RFQ, and on ANY other mail: a sorter miss costs a click). THIS is the full read the Possible RFQ was spared (the owner's F2 rule): the mail is fetched again WITH its
   * attachments (live, never stored), then read exactly as intake reads settled mail: the rules, the model when one is switched on, the text of a PDF, Word or Excel attachment, and a scan or a photo
   * through the image reader. The RFQ is the person's; what could not be read stays blank. It changes nothing in the mailbox (not even the read state).
   */
  @Post(':mailboxId/messages/:id/make-rfq') @HttpCode(200)
  async makeRfq(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    const mb = await this.mailbox(req, mailboxId);
    const pid = this.intakeId(mb, id);
    const item = await (this.deps.fetchOriginal ?? realFetch)(this.deps.db, mailboxId, pid).catch(() => null);
    if (!item) throw new Coded(404, 'mail_gone', INBOX_TEXT.noRfqFromGone);
    const inbound = await toInbound(item);
    const made = await runWithUsage({ tenantId: req.tenantId }, () => makeRfqFromMail(this.deps.db, req.tenantId, inbound, req.session.id, {
      reader: this.deps.reader ?? null, now: this.deps.now(), readAttachment: this.deps.readAttachment ?? readAttachmentText,
      readImages: makeReadEnquiryImages(fakeVisionEnabled() ? fakeVisionReader() : this.deps.imageReader ?? this.deps.reader ?? null, requestLang(req)),
    }))
      .catch((e: unknown) => { throw new Coded(409, 'not_made', INBOX_TEXT.notMade, { why: e instanceof Error ? e.message.slice(0, 120) : '' }); });
    return { id: made.rfqId, reference: made.reference };
  }

  /** "Not for us": one row for this person, a hash of the mailbox and the mail's id. Nothing else; the mail is not touched. */
  @Post(':mailboxId/messages/:id/not-for-us') @HttpCode(200)
  async notForUs(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    const mb = await this.mailbox(req, mailboxId);
    const pid = this.intakeId(mb, id);
    await withTenant(this.deps.db, req.tenantId, async (tx) => { if (mb.kind === 'common') await dismissCommon(tx, req.session.id, mailboxId, pid); else await dismiss(tx, req.session.id, mailboxId, pid); });
    return { ok: true };
  }

  /** Undo "Not for us" (the person's own key only). */
  @Post(':mailboxId/messages/:id/not-for-us/undo') @HttpCode(200)
  async notForUsUndo(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    const mb = await this.mailbox(req, mailboxId);
    const pid = this.intakeId(mb, id);
    if (mb.kind === 'common') {
      // the common mailbox: ANY coordinator may undo it, for 12 hours; after that the Undo is gone
      const r = await withTenant(this.deps.db, req.tenantId, (tx) => undismissCommon(tx, mailboxId, pid, this.deps.now(), req.session.id));
      if (r === 'expired') throw new Coded(409, 'undo_expired', 'This was dismissed more than 12 hours ago, so it can no longer be brought back here.');
      return { ok: true };
    }
    await withTenant(this.deps.db, req.tenantId, async (tx) => { await undismiss(tx, req.session.id, mailboxId, pid); });
    return { ok: true };
  }

  // ── the person's own changes: separate POST routes, each a click (the web calls "read" when the person OPENS a message) ──

  private async change(req: AuthedRequest, mailboxId: string, id: string, op: ManageOp) {
    const mb = await this.mailbox(req, mailboxId, 'mail.manage');
    if (!OPAQUE.test(id)) throw notFound(INBOX_TEXT.notFound);
    // The common mailbox is shared, and a mailbox granted for reading only cannot be changed: a plain 409 before any provider call.
    if (mb.kind !== 'personal' || mb.mail_tier !== 'manage') throw new Coded(409, 'read_only', INBOX_TEXT.readOnly);
    try { await (this.deps.inbox?.manage ?? manageMessage)(this.deps.db, mailboxId, id, op, req.session.id, this.opts()); } catch (e) { return mailHttp(e); }
    return { ok: true };
  }

  /** The person opened the message: mark it read. (Reading it through GET never does.) */
  @Post(':mailboxId/messages/:id/read') @HttpCode(200)
  markRead(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.change(req, mailboxId, id, { kind: 'read', read: true }); }

  @Post(':mailboxId/messages/:id/unread') @HttpCode(200)
  markUnread(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.change(req, mailboxId, id, { kind: 'read', read: false }); }

  @Post(':mailboxId/messages/:id/flag') @HttpCode(200)
  flag(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.change(req, mailboxId, id, { kind: 'flag', flagged: true }); }

  @Post(':mailboxId/messages/:id/unflag') @HttpCode(200)
  unflag(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.change(req, mailboxId, id, { kind: 'flag', flagged: false }); }

  @Post(':mailboxId/messages/:id/archive') @HttpCode(200)
  archive(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.change(req, mailboxId, id, { kind: 'archive' }); }
}
