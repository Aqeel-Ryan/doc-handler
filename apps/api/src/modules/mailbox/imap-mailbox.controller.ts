import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { assertCanAddMailbox } from '@marsa/module-workflow';
import {
  allowImapSending, connectImapMailbox, detectMailHost, googleConfig, isProduction, MailboxConflict, MailProblem, mailKey, setSaveSentCopy, type ServerSettings,
} from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, RateLimiter, type AuthedRequest } from '../../common/auth.guard.ts';
import { AnyUser, recordDenial } from '../../common/permission.guard.ts';
import { InModule } from '../../common/module.guard.ts';

/**
 * Connect a mailbox on any IMAP/SMTP host with an app password (Zoho first). Read-only by default;
 * "Allow MARSA to send from this mailbox" is a separate step. The password is never returned and never
 * logged. Hosts go through the network guard (private addresses refused in production).
 */

const host = z.string().trim().toLowerCase().min(1).max(253).regex(/^[a-z0-9.-]+$/, 'not a server name');
const security = z.enum(['tls', 'starttls']);
const Detect = z.object({ email: z.string().trim().max(200) }).strict();
const ConnectImap = z.object({
  email: z.string().trim().max(200),
  preset: z.string().max(40).nullable().default(null),
  imap_host: host, imap_port: z.number().int().min(1).max(65535), imap_security: security,
  smtp_host: host, smtp_port: z.number().int().min(1).max(65535), smtp_security: security,
  username: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(500).optional(),
  save_sent_copy: z.boolean().optional(),
}).strict();
const SentCopy = z.object({ save_sent_copy: z.boolean() }).strict();

/** In production only the standard mail ports, so the form cannot be used to probe other services. */
const MAIL_PORTS = new Set([993, 143, 465, 587, 2525]);

const parse = <T extends z.ZodTypeAny>(s: T, b: unknown): z.infer<T> => {
  const r = s.safeParse(b ?? {});
  if (!r.success) throw new BadRequestException('Please check the form.');
  return r.data;
};

/** A plain-words state for the screen, never an error page. */
function problem(e: unknown): never {
  if (e instanceof MailProblem) throw new BadRequestException({ statusCode: 400, message: e.message, reason: e.kind });
  if (e instanceof MailboxConflict) throw new ConflictException(e.message);
  throw e;
}

const testLimit = new RateLimiter(10, 10 * 60_000);

@InModule('inbox')
@Controller()
@AnyUser()
export class ImapMailboxController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private user(req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only a signed-in person can connect a mailbox.');
    if (!mailKey()) throw new BadRequestException('Mailbox connections are not set up yet (MAIL_TOKEN_KEY is missing).');
    return req.session;
  }

  private limit(userId: string) {
    if (!testLimit.allow(userId)) throw new HttpException('Too many connection tests. Wait a few minutes, then try again.', 429);
  }

  private async ownImap(req: AuthedRequest, id: string) {
    const u = this.user(req);
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT id, user_id, provider FROM mailbox WHERE id = $1`, [id])).rows[0]);
    if (!mb || mb.provider !== 'imap') throw new NotFoundException();
    if (mb.user_id !== u.userId && !can(req.principal, 'team.manage')) {
      await recordDenial(this.deps, req, 'mailbox.manage', { mailbox: id });
      throw new NotFoundException();
    }
    return mb;
  }

  /** What kind of mailbox the address is on, and suggested servers (the person confirms them). */
  @Post('mail/imap/detect')
  @HttpCode(200)
  async detect(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.user(req);
    return detectMailHost(parse(Detect, body).email, { googleSetUp: !!googleConfig() });
  }

  /** Test connection, then save. Nothing is saved when the sign-in fails. */
  @Post('mail/imap/connect')
  @HttpCode(200)
  async connect(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.user(req);
    const b = parse(ConnectImap, body);
    if (isProduction() && (!MAIL_PORTS.has(b.imap_port) || !MAIL_PORTS.has(b.smtp_port))) throw new BadRequestException('Use a standard mail port: 993 or 143 for IMAP, 465 or 587 for SMTP.');
    const found = await detectMailHost(b.email, { googleSetUp: !!googleConfig() }).catch(() => null);
    if (found?.message) throw new BadRequestException({ statusCode: 400, message: found.message, reason: found.kind });
    this.limit(u.userId);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => assertCanAddMailbox(tx, u.userId, 'imap')); } catch (e) { throw new ConflictException((e as Error).message); }
    const settings: ServerSettings = { imap_host: b.imap_host, imap_port: b.imap_port, imap_security: b.imap_security, smtp_host: b.smtp_host, smtp_port: b.smtp_port, smtp_security: b.smtp_security, username: b.username };
    try {
      const mb = await connectImapMailbox(this.deps, {
        tenantId: req.tenantId, userId: u.userId, actor: req.actor, address: b.email, settings, preset: b.preset, password: b.password ?? null, saveSentCopy: b.save_sent_copy,
      });
      return { ok: true, id: mb.id, address: mb.address, sent_folder: mb.sentFolder };
    } catch (e) { problem(e); }
  }

  /** "Try again" after Reconnect needed: tests the saved settings and password again. */
  @Post('mailboxes/:id/retest')
  @HttpCode(200)
  async retest(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.ownImap(req, id);
    const u = this.user(req);
    this.limit(u.userId);
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT * FROM mailbox WHERE id = $1`, [id])).rows[0]);
    if (mb.user_id !== u.userId) throw new ForbiddenException('Only the mailbox owner can reconnect it.');
    try {
      await connectImapMailbox(this.deps, {
        tenantId: req.tenantId, userId: u.userId, actor: req.actor, address: mb.address, preset: mb.preset, password: null,
        settings: { imap_host: mb.imap_host, imap_port: mb.imap_port, imap_security: mb.imap_security, smtp_host: mb.smtp_host, smtp_port: mb.smtp_port, smtp_security: mb.smtp_security, username: mb.username },
      });
      return { ok: true };
    } catch (e) { problem(e); }
  }

  /** "Allow MARSA to send from this mailbox": the owner only. Tests the SMTP sign-in; sends nothing. */
  @Post('mailboxes/:id/allow-send')
  @HttpCode(200)
  async allowSend(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const mb = await this.ownImap(req, id);
    const u = this.user(req);
    if (mb.user_id !== u.userId) throw new ForbiddenException('Only the mailbox owner can allow sending from it.');
    this.limit(u.userId);
    try {
      const r = await allowImapSending(this.deps, req.tenantId, id, req.actor);
      return { send_allowed: true, sent_folder: r.sentFolder };
    } catch (e) { problem(e); }
  }

  /** "Save a copy in Sent" (default on). */
  @Post('mailboxes/:id/sent-copy')
  @HttpCode(200)
  async sentCopy(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(SentCopy, body);
    await this.ownImap(req, id);
    await setSaveSentCopy(this.deps, req.tenantId, id, b.save_sent_copy, req.actor);
    return { save_sent_copy: b.save_sent_copy };
  }
}
