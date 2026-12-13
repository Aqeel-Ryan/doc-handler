import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import {
  allowManageImap, connectImap, disconnectMailbox, finishOAuth, listMailboxes, MailboxError, MailProblem, pauseMailbox, revokeManage, setAllowSend, startManage, startOAuth, startReading, type OAuthProvider,
} from '@spot/mail';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f-]{36}$/i;
const STATUS: Record<string, number> = {
  admin_only: 403, forbidden: 403, not_found: 404, common_never_sends: 409, common_exists: 409, already_connected: 409, address_in_use: 409,
  invalid_input: 400, not_set_up: 400, bad_state: 400, consent_needed: 409, oauth_failed: 400, common_never_manages: 409,
};
/** Mailbox and connection problems as coded HTTP errors; anything else is rethrown. */
function mailHttp(e: unknown): never {
  if (e instanceof MailboxError) throw new Coded(STATUS[e.code] ?? 400, e.code, e.message);
  if (e instanceof MailProblem) throw new Coded(422, 'connection_failed', e.message);
  throw e;
}

const imapSchema = z.object({
  kind: z.enum(['personal', 'common']).default('personal'),
  address: z.string().trim().toLowerCase().email(),
  username: z.string().trim().max(320).optional(),
  password: z.string().max(400).nullable().optional(),
  imapHost: z.string().trim().max(253).optional(), imapPort: z.number().int().min(1).max(65535).optional(), imapSecurity: z.enum(['tls', 'starttls']).optional(),
  smtpHost: z.string().trim().max(253).optional(), smtpPort: z.number().int().min(1).max(65535).optional(), smtpSecurity: z.enum(['tls', 'starttls']).optional(),
  preset: z.string().max(40).nullable().optional(),
  saveSentCopy: z.boolean().optional(),
}).strict();

@Controller('mailboxes')
export class MailboxController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private who = (req: AuthedRequest) => ({ userId: req.session.id, role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });

  @Get()
  async list(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, (tx) => listMailboxes(tx, this.who(req)));
  }

  @Post('imap')
  async imap(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(imapSchema, body);
    try { return await withTenant(this.deps.db, req.tenantId, (tx) => connectImap(tx, { viewer: this.who(req), ...b })); } catch (e) { return mailHttp(e); }
  }

  @Get(':provider(google|microsoft)/start')
  start(@Req() req: AuthedRequest, @Param('provider') provider: OAuthProvider, @Query('kind') kind = 'personal', @Query('purpose') purpose = 'read') {
    if (kind !== 'personal' && kind !== 'common') throw notFound();
    if (purpose !== 'read' && purpose !== 'send' && purpose !== 'manage') throw notFound();
    try { return startOAuth(provider, { viewer: this.who(req), sessionId: req.session.sessionId, kind, purpose }); } catch (e) { return mailHttp(e); }
  }

  /** The provider sends the browser here; it ends in a redirect to the Mailboxes page. */
  @Get(':provider(google|microsoft)/callback')
  async callback(@Req() req: AuthedRequest, @Res() res: Response, @Param('provider') provider: OAuthProvider, @Query('state') state = '', @Query('code') code = '', @Query('error') error?: string) {
    const web = process.env.WEB_ORIGIN ?? `http://127.0.0.1:${process.env.WEB_PORT ?? 3110}`;
    if (error || !code) return res.redirect(`${web}/mailboxes?connect=failed`);
    try {
      const done = await finishOAuth(this.deps.db, req.tenantId, provider, { viewer: this.who(req), sessionId: req.session.sessionId, state, code });
      return res.redirect(`${web}/mailboxes?connect=ok${done.tier === 'manage' ? '&manage=1' : ''}`);
    } catch (e) {
      if (e instanceof MailboxError) return res.redirect(`${web}/mailboxes?connect=failed&reason=${encodeURIComponent(e.code)}`);
      throw e;
    }
  }

  /**
   * "Allow managing mail" (step 3c) for ONE mailbox, by that mailbox's own person only (anyone else, the Admin included, gets 404; the common mailbox 409: read-only for everyone).
   * Google and Microsoft 365: answers { mode: 'oauth', url } (send the browser there: the provider's own consent page, then the ordinary callback records the tier from the scopes granted, and audits mailbox.manage_granted).
   * IMAP: needs { confirm: true } (the person's click on a plain sentence); records the tier at once and answers { mode: 'done', tier, sendAllowed }.
   */
  @Post(':id/allow-manage') @HttpCode(200)
  async allowManage(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    const { confirm } = parse(z.object({ confirm: z.boolean().optional() }).strict(), body ?? {});
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const row = (await tx.query(`SELECT provider FROM mailbox WHERE id = $1 AND status <> 'disconnected'`, [id])).rows[0];
        if (row?.provider === 'imap') return { mode: 'done' as const, ...(await allowManageImap(tx, this.who(req), id, confirm === true)) };
        const r = await startManage(tx, { viewer: this.who(req), sessionId: req.session.sessionId, mailboxId: id });
        return { mode: 'oauth' as const, url: r.url, provider: r.provider };
      });
    } catch (e) { return mailHttp(e); }
  }

  /** Takes managing back: the mailbox goes to read-only and sending off. Its own person only. */
  @Post(':id/revoke-manage') @HttpCode(200)
  async revokeManage(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    try { return await withTenant(this.deps.db, req.tenantId, (tx) => revokeManage(tx, this.who(req), id)); } catch (e) { return mailHttp(e); }
  }

  @Post(':id/allow-send')
  async allowSend(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    const { allowed } = parse(z.object({ allowed: z.boolean() }), body);
    try { return await withTenant(this.deps.db, req.tenantId, (tx) => setAllowSend(tx, this.who(req), id, allowed)); } catch (e) { return mailHttp(e); }
  }

  @Post(':id/pause')
  async pause(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    const { paused } = parse(z.object({ paused: z.boolean() }), body);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => pauseMailbox(tx, this.who(req), id, paused)); return { ok: true }; } catch (e) { return mailHttp(e); }
  }

  /** Starts reading: mail that arrives from now on (or from `since`) becomes RFQs or cards for a person. Older mail is never read. */
  @Post(':id/reading') @HttpCode(200)
  async reading(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    // no look-back by default; or 1, 3 or 7 days. Old mail read this way follows every normal rule; nothing is sent.
    const b = parse(z.object({ lookbackDays: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(7)]).default(0) }), body);
    const since = b.lookbackDays ? new Date(this.deps.now().getTime() - b.lookbackDays * 86_400_000) : null;
    try { await withTenant(this.deps.db, req.tenantId, (tx) => startReading(tx, this.who(req), id, since)); return { ok: true, since }; } catch (e) { return mailHttp(e); }
  }

  @Delete(':id')
  async disconnect(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    try {
      const ok = await withTenant(this.deps.db, req.tenantId, (tx) => disconnectMailbox(tx, this.who(req), id));
      if (!ok) throw notFound();
      return { ok: true };
    } catch (e) { return mailHttp(e); }
  }
}
