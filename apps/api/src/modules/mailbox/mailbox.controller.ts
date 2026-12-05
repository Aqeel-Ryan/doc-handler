import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import {
  connectImap, disconnectMailbox, finishOAuth, listMailboxes, MailboxError, MailProblem, pauseMailbox, setAllowSend, startOAuth, startReading, type OAuthProvider,
} from '@spot/mail';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f-]{36}$/i;
const STATUS: Record<string, number> = {
  admin_only: 403, forbidden: 403, not_found: 404, common_never_sends: 409, common_exists: 409, already_connected: 409, address_in_use: 409,
  invalid_input: 400, not_set_up: 400, bad_state: 400, consent_needed: 409, oauth_failed: 400,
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
    if (purpose !== 'read' && purpose !== 'send') throw notFound();
    try { return startOAuth(provider, { viewer: this.who(req), sessionId: req.session.sessionId, kind, purpose }); } catch (e) { return mailHttp(e); }
  }

  /** The provider sends the browser here; it ends in a redirect to the Mailboxes page. */
  @Get(':provider(google|microsoft)/callback')
  async callback(@Req() req: AuthedRequest, @Res() res: Response, @Param('provider') provider: OAuthProvider, @Query('state') state = '', @Query('code') code = '', @Query('error') error?: string) {
    const web = process.env.WEB_ORIGIN ?? `http://127.0.0.1:${process.env.WEB_PORT ?? 3110}`;
    if (error || !code) return res.redirect(`${web}/mailboxes?connect=failed`);
    try {
      await finishOAuth(this.deps.db, req.tenantId, provider, { viewer: this.who(req), sessionId: req.session.sessionId, state, code });
      return res.redirect(`${web}/mailboxes?connect=ok`);
    } catch (e) {
      if (e instanceof MailboxError) return res.redirect(`${web}/mailboxes?connect=failed&reason=${encodeURIComponent(e.code)}`);
      throw e;
    }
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
