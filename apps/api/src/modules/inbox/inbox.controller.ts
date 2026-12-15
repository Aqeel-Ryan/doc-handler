import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { can, type Person } from '@spot/access';
import { withTenant } from '@spot/db';
import { fetchOriginal as realFetch } from '@spot/mail';
import type { Viewer } from '@spot/kernel';
import { partnerForSender } from '@spot/sourcing/service';
import { linkedPartnerReader } from './link-partner.ts';
import { dismiss, dismissCommon, undismissCommon, loadBunchRefs, makeRfqCapability, loadPanel, loadWorkList, marksForPage, rfqWork, SMART_FOLDERS, portIdOf, intakeIdOf, undismiss, markLooked, type Marks } from '@spot/intake/inbox';
import { handleInbound, linkPartnerReply, makeRfqFromMail, toInbound } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';
import { moodForRfq } from '@spot/signals/service';
import { InboxNotFound, InboxTooLarge, InboxUnsupported, MailNeedsReconnect, MailReadOnly, MailUnavailable, withMailPort, type FolderOp, type InboxFolder, type ManageResult, type ManyResult, type MailReadPort, type ManageOp } from '@spot/mail/inbox';
import { manageFolder, manageMany, manageMessage } from '@spot/mail/manage';
import { zipOf } from '@spot/outcome';
import { makeReadEnquiryImages, readAttachmentText, sniff } from '@spot/vision';
import { fakeVisionEnabled, fakeVisionReader } from '../rfqs/fake-vision.ts';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { mailGate } from '../../common/mail-access.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { requestLang } from '../../common/lang.ts';
import { INBOX_TEXT } from './inbox.strings.ts';
import { suggestAddresses } from './suggest.ts';

const UUID = /^[0-9a-f-]{36}$/i;
/** Provider ids are opaque (letters, digits and a few signs); anything longer or odder is not one of ours. */
const OPAQUE = /^[A-Za-z0-9_=+.-]{1,400}$/;
const VIEWABLE: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

const changesQuery = z.object({ folder: z.string().regex(OPAQUE).optional(), since: z.string().max(2000).optional() }).strict();
const panelQuery = z.object({ mailbox: z.string().regex(UUID).optional(), message: z.string().regex(OPAQUE).optional(), rfqId: z.string().regex(UUID).optional(), look: z.enum(['0', '1']).optional() }).strict();
/** The tags of the RFQ rows of a loaded list (decision 61): RFQ ids, comma separated, at most 100. */
const workQuery = z.object({ ids: z.string().max(4000).transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(z.string().regex(UUID)).min(1).max(100)) }).strict();
/** A smart folder, or the "Needs me" filter (decisions 62, 63). A Possible RFQ is only ever COUNTED (the owner's ruling), so there is no option that could list one. */
const rfqsQuery = z.object({ folder: z.enum(SMART_FOLDERS), limit: z.coerce.number().int().min(1).max(200).optional(), cursor: z.string().max(120).optional() }).strict();
const bunchQuery = z.object({ look: z.enum(['0', '1']).optional() }).strict();

const noControl = (s: string) => [...s].filter((c) => { const n = c.charCodeAt(0); return n >= 32 && n !== 127; }).join('');
const DAY = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const listQuery = z.object({
  folder: z.string().regex(OPAQUE).optional(),
  cursor: z.string().max(2000).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  // the Outlook-like list (decision 59): a filter, an order, the search box's own fields and where to search. None of them changes anything in the mailbox.
  filter: z.enum(['all', 'unread', 'flagged', 'to_me', 'has_files']).optional(),
  sort: z.enum(['date', 'from', 'subject', 'size']).optional(),
  dir: z.enum(['desc', 'asc']).optional(),
  from: z.string().max(200).optional(),
  to: z.string().max(200).optional(),
  subject: z.string().max(200).optional(),
  has_files: z.enum(['0', '1']).optional(),
  after: DAY.optional(),
  before: DAY.optional(),
  scope: z.enum(['folder', 'all']).optional(),
}).strict();
/** The changes the list can make to several mails at once (each done separately). */
const BULK_ACTIONS = ['read', 'unread', 'flag', 'unflag', 'archive', 'delete', 'move'] as const;
const bulkBody = z.object({
  ids: z.array(z.string().regex(OPAQUE)).min(1).max(100),
  action: z.enum(BULK_ACTIONS),
  folderId: z.string().regex(OPAQUE).optional(),
  /** the folder the person is looking at (Gmail takes that label off on a move; the others know where each mail is) */
  from: z.string().regex(OPAQUE).optional(),
}).strict();
/** Delete takes no body; `from` (optional) is the folder the person is looking at (Gmail: the label a mail is under, for Undo). */
const deleteBody = z.object({ from: z.string().regex(OPAQUE).optional() }).strict();
const moveBody = z.object({ folderId: z.string().regex(OPAQUE), from: z.string().regex(OPAQUE).optional() }).strict();
/** A folder name: 1 to 100 characters, no control characters (each provider has its own further limits). */
const folderName = z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(100).refine((v) => noControl(v) === v, 'not a folder name'));
const folderCreateBody = z.object({ name: folderName, parentId: z.string().regex(OPAQUE).nullable().optional() }).strict();
const folderRenameBody = z.object({ name: folderName }).strict();
const suggestQuery = z.object({ q: z.string().max(100).optional() }).strict();
/** All the attachments of one mail as one zip: at most this many bytes together. */
const ZIP_MAX_BYTES = 50 * 1024 * 1024;

/** The sender-side bulk headers are for the sorter only: they never go to the browser. */
const noBulk = <T extends { bulk?: unknown }>(m: T): Omit<T, 'bulk'> => { const { bulk: _b, ...rest } = m; return rest; };

/** The marks of one message as response fields (nothing for ordinary mail). */
const pick = (m: Marks | undefined): Partial<Marks> => ({ ...(m?.rfq ? { rfq: m.rfq } : {}), ...(m?.possible ? { possible: m.possible } : {}), ...(m?.dismissed ? { dismissed: m.dismissed } : {}), ...(m?.partnerReply ? { partnerReply: m.partnerReply } : {}) });

const unsupportedText = (code: InboxUnsupported['code']): string => ({
  no_archive: INBOX_TEXT.noArchive, no_trash: INBOX_TEXT.noTrash, in_trash: INBOX_TEXT.inTrash, default_folder: INBOX_TEXT.defaultFolder, folder_not_empty: INBOX_TEXT.folderNotEmpty,
  folder_exists: INBOX_TEXT.folderExists, cannot_move: INBOX_TEXT.cannotMove, bad_name: INBOX_TEXT.badName, in_trash_unknown: INBOX_TEXT.folderWhereUnknown,
}[code] ?? INBOX_TEXT.cannotMove);

/** One mail's failure in a batch, as a code (the same codes the single routes answer with). */
function failureCode(e: unknown): string {
  if (e instanceof InboxNotFound) return 'mail_gone';
  if (e instanceof InboxTooLarge) return 'too_large';
  if (e instanceof MailNeedsReconnect) return 'reconnect_needed';
  if (e instanceof MailReadOnly) return 'read_only';
  if (e instanceof InboxUnsupported) return e.code;
  if (e instanceof MailUnavailable) return 'mail_unavailable';
  return 'failed';
}
/** A move's answer: where the mail was and is, and its id there (null when the provider does not say). Only ids: never a subject or an address. */
const moved = (r: ManageResult | void) => (r && 'from' in r ? { from: r.from ?? null, to: r.to ?? null, newId: r.id ?? null } : {});

/** What the provider's failures are called to the person (docs/records/INBOX-READ-STATE.md). Anything else is rethrown (a 500, logged without mail). */
function mailHttp(e: unknown): never {
  if (e instanceof InboxNotFound) throw new Coded(404, 'mail_gone', INBOX_TEXT.notFound);
  if (e instanceof InboxTooLarge) throw new Coded(413, 'too_large', INBOX_TEXT.tooLarge);
  if (e instanceof MailNeedsReconnect) throw new Coded(409, 'reconnect_needed', INBOX_TEXT.reconnect);
  if (e instanceof MailReadOnly) throw new Coded(409, 'read_only', INBOX_TEXT.readOnly);
  if (e instanceof InboxUnsupported) throw new Coded(409, e.code, unsupportedText(e.code));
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

  private async viaPort<T>(mailboxId: string, f: (port: MailReadPort) => Promise<T>): Promise<T> {
    await mailGate(this.deps, mailboxId);   // decision 74: no read from the provider once the company's access has ended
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

  /**
   * THE ONE SOURCE for the rows of a loaded list (decisions 60, 61): the work of each RFQ named (its step, its tag, Needs me, its smart folder). An RFQ this person may not see is simply absent.
   * Reads only: asking never changes a tag, and nothing here marks a mail read.
   */
  @Get('work')
  async work(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Query() query: unknown) {
    this.noStore(res);
    this.mayWork(req);
    const q = parse(workQuery, query);
    const got = await withTenant(this.deps.db, req.tenantId, (tx) => rfqWork(tx, this.viewer(req), q.ids, { now: this.deps.now() }));
    return { items: q.ids.filter((id, i) => q.ids.indexOf(id) === i && got.has(id.toLowerCase())).map((id) => ({ rfqId: id.toLowerCase(), work: got.get(id.toLowerCase())! })) };
  }

  /**
   * The smart folders and the "Needs me" filter (decisions 62, 63): RFQ rows (reference, customer, the bunch's newest mail this person may open, the work), newest change first, a page at a time,
   * with the true count of every folder. Visibility as the board's own list (own and unassigned, decision 12). Possible RFQs are counted, never listed. Only a person with an inbox.
   */
  @Get('rfqs')
  async rfqs(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Query() query: unknown) {
    this.noStore(res);
    this.mayWork(req);
    const q = parse(rfqsQuery, query);
    return withTenant(this.deps.db, req.tenantId, (tx) => loadWorkList(tx, this.viewer(req), { folder: q.folder, now: this.deps.now(), ...(q.limit ? { limit: q.limit } : {}), ...(q.cursor ? { cursor: q.cursor } : {}) }));
  }

  /**
   * "What Aqeel found" for the RFQ of the selected mail (?mailbox&message) or of an RFQ (?rfqId): the fields, what is missing, who waits on whom, the work (step and tag), the social signals.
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
      const got = await loadPanel(tx, v, rfqId, { ...(participants ? { participants } : {}), look, now: this.deps.now() });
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
      const participants = [msg.from, ...msg.to, ...msg.cc].filter((a): a is { name: string | null; address: string } => !!a && a.address.trim().toLowerCase() !== mb.address.toLowerCase());   // your own mailbox is not someone "copied in"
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
    await mailGate(this.deps, mailboxId);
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
    const healed: Array<{ ref: string; providerId: string }> = [];
    for (const [boxId, list] of byBox) {
      await this.viaPort(boxId, async (p) => {
        const open = async (id: string | null) => {
          if (!id) return null;
          try { return noBulk(await p.message(id, { showImages: false })); } catch (e) { if (e instanceof InboxNotFound) return null; throw e; }
        };
        for (const r of list.slice(-30)) {
          // a moved mail gets a new id at Microsoft 365 and IMAP ("Trust this sender", Archive, a move in Outlook): when the stored id finds nothing, the Message-ID header finds the mail where it is now
          let m = await open(r.providerId ? portIdOf(r.mailboxProvider, r.providerId) : null);
          if (!m && r.messageIdHeader) {
            const now = await p.findByMessageId(r.messageIdHeader);
            m = await open(now);
            const was = now ? intakeIdOf(r.mailboxProvider, now) : null;
            if (m && was && was !== r.providerId) healed.push({ ref: r.id, providerId: was });   // moved in the mailbox itself: remembered, so the next look is direct
          }
          live.set(r.id, m);
        }
      });
    }
    if (healed.length) await withTenant(this.deps.db, req.tenantId, async (tx) => { for (const h of healed) await tx.query(`UPDATE rfq_mail_ref SET provider_id = $2 WHERE id = $1`, [h.ref, h.providerId.slice(0, 400)]).catch(() => undefined); });
    const items = refs.map((r) => {
      const base = { ref: r.id, role: r.role, direction: r.direction, receivedAt: r.receivedAt, mailboxId: r.mailboxId };
      if (!r.readable) return { kind: 'other_mailbox' as const, ...base, mailboxOwner: r.mailboxOwner };
      const m = live.get(r.id);
      return m ? { kind: 'mail' as const, ...base, message: m as Record<string, unknown> & { receivedAt: string | null } } : { kind: 'gone' as const, ...base };
    }).sort((a, b) => String(('message' in a ? a.message.receivedAt : null) ?? a.receivedAt ?? '').localeCompare(String(('message' in b ? b.message.receivedAt : null) ?? b.receivedAt ?? '')));
    return { rfq: { id: rfq.id, reference: rfq.reference, state: rfq.status }, items };
  }

  /**
   * Address suggestions while typing To, Cc or Bcc: up to 5 { name, email } whose name (or a word of it) or address starts with `q`, case ignored, from what this person may already see:
   * the company's people, customer contacts and freight partners' addresses. Nothing from ordinary mail, nothing stored, no provider contact sync (decision 35). Only a person with an inbox asks.
   */
  @Get('suggest')
  async suggest(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Query() query: unknown) {
    this.noStore(res);
    this.mayWork(req);
    const q = parse(suggestQuery, query);
    const person = { role: req.session.role, alsoCoordinator: req.session.alsoCoordinator };
    const items = await withTenant(this.deps.db, req.tenantId, (tx) => suggestAddresses(tx, q.q ?? '', {
      customers: can(person, 'customer.work') || can(person, 'policy.manage'), partners: can(person, 'partner.manage'),
    }));
    return { items };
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
      const search = { ...(q.from?.trim() ? { from: q.from.trim() } : {}), ...(q.to?.trim() ? { to: q.to.trim() } : {}), ...(q.subject?.trim() ? { subject: q.subject.trim() } : {}), ...(q.has_files === '1' ? { hasFiles: true } : {}), ...(q.after ? { after: q.after } : {}), ...(q.before ? { before: q.before } : {}) };
      return p.list(folder, {
        cursor: q.cursor ?? null, q: q.q?.trim() || null, limit: q.limit,
        ...(q.filter ? { filter: q.filter } : {}), ...(q.sort ? { sort: q.sort } : {}), ...(q.dir ? { dir: q.dir } : {}), ...(Object.keys(search).length ? { search } : {}), ...(q.scope ? { scope: q.scope } : {}), me: mb.address,
      });
    });
    const marks = await withTenant(this.deps.db, req.tenantId, (tx) => marksForPage(tx, {
      now: this.deps.now(), userId: req.session.id, viewer: this.viewer(req), mailboxId, provider: mb.provider as 'google' | 'microsoft' | 'imap', mailboxKind: mb.kind, mailboxAddress: mb.address, inSent,
      items: page.items.map((m) => ({ id: m.id, threadId: m.threadId, subject: m.subject, from: m.from?.address ?? null, ...(m.bulk ? { bulk: m.bulk } : {}) })),
    }));
    // every row says whether "Make an RFQ from this mail" can work for it (the SAME check the route makes), so the toolbar of any mail can offer it or give the one-line reason
    const can = (id: string) => { const c = makeRfqCapability(mb.provider as 'google' | 'microsoft' | 'imap', id); return { canMakeRfq: c.ok, ...(c.ok ? {} : { makeRfqWhy: c.reasonKey }) }; };
    return { ...page, sortedBy: page.sortedBy ?? 'server', scope: page.scope ?? 'folder', items: page.items.map((m) => ({ ...noBulk(m), ...pick(marks.get(m.id)), ...can(m.id) })) };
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
    return this.viaPort(mailboxId, async (p) => noBulk(await p.message(id, { showImages: images !== '0' })));
  }

  @Get(':mailboxId/threads/:tid')
  async thread(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Param('tid') tid: string, @Query('images') images?: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(tid)) throw notFound(INBOX_TEXT.notFound);
    return this.viaPort(mailboxId, async (p) => { const c = await p.conversation(tid, { showImages: images !== '0' }); return { ...c, messages: c.messages.map(noBulk) }; });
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

  /**
   * "Download all": every attachment of one mail that is not an inline picture, as ONE zip, built in memory and streamed (nothing kept). Each file passes the same malware scan as the single
   * download, fail closed: no scanner answer is a 503 and nothing is sent; one refused file refuses the zip (422). Names are cleaned (no folders, no control characters) and kept apart ("a (2).pdf").
   * A GET: it changes nothing in the mailbox (decision 31).
   */
  @Get(':mailboxId/messages/:id/attachments.zip')
  async attachmentsZip(@Req() req: AuthedRequest, @Res() res: Response, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(id)) throw notFound(INBOX_TEXT.notFound);
    const files = await this.viaPort(mailboxId, async (p) => {
      const msg = await p.message(id, { showImages: false });
      const list = msg.attachments.filter((a) => !a.inline);
      if (!list.length) throw new Coded(409, 'no_attachments', INBOX_TEXT.noAttachments);
      if (list.reduce((n, a) => n + (a.size || 0), 0) > ZIP_MAX_BYTES) throw new Coded(413, 'too_large', INBOX_TEXT.zipTooLarge);
      const out: Array<{ name: string; bytes: Uint8Array }> = [];
      let total = 0;
      if (list.length > 50) throw new Coded(409, 'too_many_attachments', INBOX_TEXT.tooManyAttachments);
      for (const a of list) {
        const got = await p.attachment(id, a.id);
        total += got.bytes.length;
        if (total > ZIP_MAX_BYTES) throw new Coded(413, 'too_large', INBOX_TEXT.zipTooLarge);
        out.push({ name: got.name || a.name, bytes: got.bytes });
      }
      return out;
    });
    for (const f of files) {
      const scan = await this.deps.scanner?.scan(f.bytes).catch(() => null);
      if (!scan) throw new Coded(503, 'scan_unavailable', INBOX_TEXT.scanUnavailable);
      if (!scan.clean) throw new Coded(422, 'refused_malware', INBOX_TEXT.scanRefusedSome);
    }
    const used = new Set<string>();
    const entries = files.map((f) => {
      const clean = noControl(f.name).replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+/, '').trim().slice(0, 150) || 'attachment';
      const dot = clean.lastIndexOf('.');
      const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
      let name = clean;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`;
      used.add(name.toLowerCase());
      return { name, data: Buffer.from(f.bytes) };
    });
    const zip = zipOf(entries);
    res.set({
      'Content-Type': 'application/zip', 'Content-Length': String(zip.length), 'Content-Disposition': 'attachment; filename="attachments.zip"',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    res.end(zip);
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
    await mailGate(this.deps, mailboxId);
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

  /**
   * "Read it now" (owner, 13 Dec 2026): a mail the list marks Possible RFQ that Spot has not read (nothing was taken in: it sat in Junk, was older than the reading window, or just arrived) is put through the
   * same intake as polled mail: an RFQ only when the reading is sure; otherwise a Possible RFQ with its reason; ordinary mail is left alone. A known partner's mail is never read as an RFQ here.
   */
  /** The read behind "read it now" and "trust this sender": the same intake as polled mail. */
  private async readIntoIntake(req: AuthedRequest, mailboxId: string, mb: { provider: string }, id: string) {
    const pid = this.intakeId(mb, id);
    await mailGate(this.deps, mailboxId);
    const item = await (this.deps.fetchOriginal ?? realFetch)(this.deps.db, mailboxId, pid).catch(() => null);
    if (!item) throw new Coded(404, 'mail_gone', INBOX_TEXT.noRfqFromGone);
    const inbound = await toInbound(item);
    const partner = await withTenant(this.deps.db, req.tenantId, (tx) => partnerForSender(tx, inbound.from.address));
    if (partner) return { outcome: 'partner' as const };
    const done = await runWithUsage({ tenantId: req.tenantId }, () => handleInbound(this.deps.db, req.tenantId, inbound, {
      reader: this.deps.reader ?? null, now: this.deps.now(), readAttachment: this.deps.readAttachment ?? readAttachmentText,
      readImages: makeReadEnquiryImages(fakeVisionEnabled() ? fakeVisionReader() : this.deps.imageReader ?? this.deps.reader ?? null, requestLang(req)),
    })).catch(() => null);
    if (!done) return { outcome: 'failed' as const };
    if (done.outcome === 'rfq') return { outcome: 'rfq' as const, id: done.rfqId, reference: done.reference };
    if (done.outcome === 'handled') return { outcome: 'handled' as const, id: done.rfqId };
    return { outcome: done.outcome === 'noise' ? ('not_request' as const) : done.outcome === 'person' ? ('unsure' as const) : ('seen' as const) };
  }

  /**
   * "Read it now" (owner, 13 Dec 2026): a mail the list marks Possible RFQ that Spot has not read (nothing was taken in: it sat in Junk, was older than the reading window, or just arrived) is put through the
   * same intake as polled mail: an RFQ only when the reading is sure; otherwise a Possible RFQ with its reason; ordinary mail is left alone. A known partner's mail is never read as an RFQ here.
   */
  @Post(':mailboxId/messages/:id/read-now') @HttpCode(200)
  async readNow(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    const mb = await this.mailbox(req, mailboxId);
    return this.readIntoIntake(req, mailboxId, mb, id);
  }

  /**
   * "Trust this sender" (decision 79), on mail in Junk: the sender goes on the person's own list inside MARSA, their mail is read from now on even when the provider files it in Junk, this mail and their other mail in Junk
   * are moved to the Inbox (when MARSA may manage the mailbox) and read. Personal mailbox, its own person only. `moved` is false when it stayed in Junk.
   */
  @Post(':mailboxId/messages/:id/trust-sender') @HttpCode(200)
  async trustSender(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) {
    const mb = await this.mailbox(req, mailboxId);
    if (mb.kind !== 'personal') throw new Coded(409, 'common_no_trust', 'The common mailbox has no trusted senders: each person trusts senders in their own mailbox.');
    const msg = await this.viaPort(mailboxId, (p) => p.message(id, { showImages: false }));
    const address = (msg.from?.address ?? '').trim().toLowerCase();
    if (!address) throw new Coded(409, 'no_sender', 'This mail has no sender address to trust.');
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`INSERT INTO user_trusted_sender (tenant_id, user_id, address) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [req.session.id, address]));
    // the press of the button is the person's own act: the mail moves first, so that what is read and linked is the mail where it now is
    let moved = false, readId: string | null = id;
    if (mb.mail_tier === 'manage') {
      try {
        const folders = await this.viaPort(mailboxId, (p) => p.folders());
        const inbox = folders.find((f) => f.kind === 'inbox'), junk = folders.find((f) => f.kind === 'junk');
        if (inbox) {
          const r = await this.change(req, mailboxId, id, { kind: 'move', folderId: inbox.id, ...(junk ? { from: junk.id } : {}) });
          moved = true;
          readId = 'newId' in r ? (r.newId as string | null) : null;   // no new id from the provider: the next poll reads it from the Inbox
          // and every other mail of theirs still in Junk (decision 79); those of the last 7 days are read too (decision 14's longest look-back)
          if (junk) {
            const page = await this.viaPort(mailboxId, (p) => p.list(junk.id, { search: { from: address }, limit: 50 }));
            const since = this.deps.now().getTime() - 7 * 86_400_000;
            for (const other of page.items.filter((m) => m.id !== id && (m.from?.address ?? '').toLowerCase() === address).slice(0, 50)) {
              const o = await this.change(req, mailboxId, other.id, { kind: 'move', folderId: inbox.id, from: junk.id });
              const newId = 'newId' in o ? (o.newId as string | null) : null;
              if (newId && other.receivedAt && Date.parse(other.receivedAt) >= since) { await this.readIntoIntake(req, mailboxId, mb, newId).catch(() => null); }
            }
          }
        }
      } catch { /* the sender stays trusted and the mail is still read where it is */ }
    }
    const read = readId ? await this.readIntoIntake(req, mailboxId, mb, readId) : { outcome: 'seen' as const };
    return { trusted: address, moved, ...read };
  }

  @Get('trusted-senders')
  async trustedList(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    this.noStore(res);
    this.mayWork(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ items: (await tx.query(`SELECT id, address FROM user_trusted_sender WHERE user_id = $1 ORDER BY address`, [req.session.id])).rows.map((r) => ({ id: r.id as string, address: r.address as string })) }));
  }

  @Delete('trusted-senders/:id') @HttpCode(200)
  async untrust(@Req() req: AuthedRequest, @Param('id') id: string) {
    this.mayWork(req);
    if (!UUID.test(id)) throw notFound();
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`DELETE FROM user_trusted_sender WHERE id = $1 AND user_id = $2`, [id, req.session.id]));
    return { ok: true };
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

  /** The mailbox, if this person may CHANGE it: their own personal one with the manage tier. The common mailbox and a read-tier one: a plain 409 before any provider call. */
  private async changeable(req: AuthedRequest, mailboxId: string) {
    const mb = await this.mailbox(req, mailboxId, 'mail.manage');
    if (mb.kind !== 'personal' || mb.mail_tier !== 'manage') throw new Coded(409, 'read_only', INBOX_TEXT.readOnly);
    return mb;
  }

  private async change(req: AuthedRequest, mailboxId: string, id: string, op: ManageOp) {
    const mb = await this.changeable(req, mailboxId);
    if (!OPAQUE.test(id)) throw notFound(INBOX_TEXT.notFound);
    let r: ManageResult | void;
    try { r = await (this.deps.inbox?.manage ?? manageMessage)(this.deps.db, mailboxId, id, op, req.session.id, this.opts()); } catch (e) { return mailHttp(e); }
    const out = moved(r);
    await this.followMove(req, mailboxId, mb, id, 'newId' in out ? out.newId : null);
    return { ok: true, ...out };
  }

  /**
   * A moved mail has a new id at Microsoft 365 and IMAP. The RFQs that hold the old one are told, so everything that opens the mail by its id (the conversation, attachments, Aqeel, the work list)
   * finds it where it is now, with nobody asked to do anything.
   */
  private async followMove(req: AuthedRequest, mailboxId: string, mb: { provider: string }, oldId: string, newId: string | null | undefined) {
    if (!newId || newId === oldId) return;
    const [from, to] = [intakeIdOf(mb.provider as 'google' | 'microsoft' | 'imap', oldId), intakeIdOf(mb.provider as 'google' | 'microsoft' | 'imap', newId)];
    if (!from || !to) return;
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE rfq_mail_ref SET provider_id = $3 WHERE mailbox_id = $1 AND provider_id = $2`, [mailboxId, from.slice(0, 400), to.slice(0, 400)])).catch(() => undefined);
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

  /** Archive. The answer says where the mail was and where it went ({ ok, from, to, newId }), so Undo is a move back to `from`. */
  @Post(':mailboxId/messages/:id/archive') @HttpCode(200)
  archive(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string) { return this.change(req, mailboxId, id, { kind: 'archive' }); }

  /** Delete: the mail goes to Deleted Items (Trash), never away for good. { ok, from, to, newId }; Undo is a move back to `from`. A mail already in Deleted Items: 409 in_trash. */
  @Post(':mailboxId/messages/:id/delete') @HttpCode(200)
  remove(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(deleteBody, body ?? {});
    return this.change(req, mailboxId, id, { kind: 'delete', ...(b.from ? { from: b.from } : {}) });
  }

  /** Move to a folder. { ok, from, to, newId }. Moving never marks anything read. */
  @Post(':mailboxId/messages/:id/move') @HttpCode(200)
  move(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(moveBody, body, INBOX_TEXT.folderToMove);
    return this.change(req, mailboxId, id, { kind: 'move', folderId: b.folderId, ...(b.from ? { from: b.from } : {}) });
  }

  /**
   * The same change to several selected mails (1 to 100): each is done separately and one that fails does not stop the rest. { results: [{ id, ok, from?, to?, newId?, error? }] } in the order asked,
   * `error` a code (mail_gone, in_trash, no_trash, no_archive, cannot_move, mail_unavailable, failed...). A refused grant or a lost sign-in answers the whole request as the single routes do.
   */
  @Post(':mailboxId/bulk') @HttpCode(200)
  async bulk(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Body() body: unknown) {
    const b = parse(bulkBody, body);
    await this.changeable(req, mailboxId);
    if (b.action === 'move' && !b.folderId) throw new Coded(400, 'invalid', INBOX_TEXT.folderToMove);
    const ids = [...new Set(b.ids)];
    const op: ManageOp = b.action === 'read' || b.action === 'unread' ? { kind: 'read', read: b.action === 'read' } : b.action === 'flag' || b.action === 'unflag' ? { kind: 'flag', flagged: b.action === 'flag' }
      : b.action === 'archive' ? { kind: 'archive' } : b.action === 'delete' ? { kind: 'delete', ...(b.from ? { from: b.from } : {}) } : { kind: 'move', folderId: b.folderId!, ...(b.from ? { from: b.from } : {}) };
    let rows: ManyResult[];
    try {
      const many = this.deps.inbox?.manageMany, single = this.deps.inbox?.manage;   // test seams (the e2e fake provider has only the single one)
      if (many) rows = await many(this.deps.db, mailboxId, ids, op, req.session.id, this.opts());
      else if (single) {
        rows = [];
        for (const id of ids) {
          try { rows.push({ id, ok: true, result: (await single(this.deps.db, mailboxId, id, op, req.session.id, this.opts())) ?? {} }); } catch (e) {
            if (e instanceof MailNeedsReconnect || e instanceof MailReadOnly) throw e;
            rows.push({ id, ok: false, error: e });
          }
        }
      } else rows = await manageMany(this.deps.db, mailboxId, ids, op, req.session.id, this.opts());
    } catch (e) { return mailHttp(e); }
    const mb = await this.mailbox(req, mailboxId);
    for (const r of rows) if (r.ok) await this.followMove(req, mailboxId, mb, r.id, (() => { const m = moved(r.result); return 'newId' in m ? m.newId : null; })());
    return { results: rows.map((r) => (r.ok ? { id: r.id, ok: true, ...moved(r.result) } : { id: r.id, ok: false, error: failureCode(r.error) })) };
  }

  // ── the person's own folders (decision 35: folders; decision 59: like Outlook). The provider's own folders are never renamed or deleted (409 default_folder). ──

  private async folderChange(req: AuthedRequest, mailboxId: string, op: FolderOp): Promise<InboxFolder | null> {
    await this.changeable(req, mailboxId);
    if (op.kind !== 'create') {
      if (!OPAQUE.test(op.folderId)) throw notFound(INBOX_TEXT.folderGone);
      const known = await this.viaPort(mailboxId, (p) => p.folders());
      const f = known.find((x) => x.id === op.folderId);
      if (f && f.kind !== 'other') throw new Coded(409, 'default_folder', INBOX_TEXT.defaultFolder);
    }
    try { return await (this.deps.inbox?.manageFolder ?? manageFolder)(this.deps.db, mailboxId, op, req.session.id, this.opts()); } catch (e) {
      if (e instanceof InboxNotFound) throw new Coded(404, 'folder_gone', INBOX_TEXT.folderGone);
      if (e instanceof InboxUnsupported && e.code === 'in_trash') throw new Coded(409, 'in_trash', INBOX_TEXT.folderInTrash);
      if (e instanceof InboxUnsupported && e.code === 'in_trash_unknown') throw new Coded(503, 'folder_check_failed', INBOX_TEXT.folderWhereUnknown);
      return mailHttp(e);
    }
  }

  /** A new folder, at the top or inside another (`parentId`). { folder } as the folder list shows it. */
  @Post(':mailboxId/folders') @HttpCode(200)
  async createFolder(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Body() body: unknown) {
    const b = parse(folderCreateBody, body);
    return { folder: await this.folderChange(req, mailboxId, { kind: 'create', name: b.name, ...(b.parentId ? { parentId: b.parentId } : {}) }) };
  }

  /** Rename one of the person's own folders. { folder }. */
  @Patch(':mailboxId/folders/:fid')
  async renameFolder(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('fid') fid: string, @Body() body: unknown) {
    const b = parse(folderRenameBody, body);
    return { folder: await this.folderChange(req, mailboxId, { kind: 'rename', folderId: fid, name: b.name }) };
  }

  /** Delete one of the person's own folders (Microsoft 365: to Deleted Items; Gmail: the label goes, its mail stays; IMAP: only an empty folder). { ok: true }. */
  @Delete(':mailboxId/folders/:fid')
  async deleteFolder(@Req() req: AuthedRequest, @Param('mailboxId') mailboxId: string, @Param('fid') fid: string) {
    await this.folderChange(req, mailboxId, { kind: 'delete', folderId: fid });
    return { ok: true };
  }
}
