import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { can, type Person } from '@spot/access';
import { withTenant } from '@spot/db';
import { InboxNotFound, InboxTooLarge, InboxUnsupported, MailNeedsReconnect, MailReadOnly, MailUnavailable, withMailPort, type MailReadPort, type ManageOp } from '@spot/mail/inbox';
import { manageMessage } from '@spot/mail/manage';
import { sniff } from '@spot/vision';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { INBOX_TEXT } from './inbox.strings.ts';

const UUID = /^[0-9a-f-]{36}$/i;
/** Provider ids are opaque (letters, digits and a few signs); anything longer or odder is not one of ours. */
const OPAQUE = /^[A-Za-z0-9_=+.-]{1,400}$/;
const VIEWABLE: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

const listQuery = z.object({
  folder: z.string().regex(OPAQUE).optional(),
  cursor: z.string().max(2000).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
}).strict();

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
      `SELECT id, kind, provider, address, status, mail_tier FROM mailbox WHERE status <> 'disconnected' AND (kind = 'common' OR user_id = $1) ORDER BY kind, address`, [req.session.id])).rows);
    return {
      items: rows.map((m) => ({
        id: m.id, kind: m.kind, provider: m.provider, address: m.address, status: m.status,
        tier: m.mail_tier, canManage: m.kind === 'personal' && m.mail_tier === 'manage' && can(this.person(req), 'mail.manage'),
      })),
    };
  }

  @Get(':mailboxId/folders')
  async folders(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    return { folders: await this.viaPort(mailboxId, (p) => p.folders()) };
  }

  @Get(':mailboxId/messages')
  async messages(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Query() query: unknown) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    const q = parse(listQuery, query);
    return this.viaPort(mailboxId, async (p) => {
      const folder = q.folder ?? (await p.folders()).find((f) => f.kind === 'inbox')?.id;
      if (!folder) throw new InboxNotFound('no inbox');
      return p.list(folder, { cursor: q.cursor ?? null, q: q.q?.trim() || null, limit: q.limit });
    });
  }

  @Get(':mailboxId/messages/:id')
  async message(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Param('id') id: string, @Query('images') images?: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(id)) throw notFound(INBOX_TEXT.notFound);
    return this.viaPort(mailboxId, (p) => p.message(id, { showImages: images === '1' }));
  }

  @Get(':mailboxId/threads/:tid')
  async thread(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('mailboxId') mailboxId: string, @Param('tid') tid: string, @Query('images') images?: string) {
    this.noStore(res);
    await this.mailbox(req, mailboxId);
    if (!OPAQUE.test(tid)) throw notFound(INBOX_TEXT.notFound);
    return this.viaPort(mailboxId, (p) => p.conversation(tid, { showImages: images === '1' }));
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
