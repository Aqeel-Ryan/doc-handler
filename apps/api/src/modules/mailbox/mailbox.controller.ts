import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { assertCanAddMailbox } from '@marsa/module-workflow';
import {
  authorizeUrl, checkState, connectMailbox, connectorFor, exchangeCode, exchangeMicrosoftCode, googleConfig, googleMissing, IMAP_PRESETS, listMailboxes, mailboxById,
  MailboxConflict, MailProblem, mailKey, microsoftAuthorizeUrl, microsoftConfig, microsoftConnector, microsoftMissing, ownMailbox, pauseMailbox, READ_SCOPES,
  ReconnectNeeded, SEND_SCOPE, setMailboxLimits, setSendPaused, signState, startMailbox,
} from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse as parseBody } from '../../common/http.ts';
import { AnyUser, Need, recordDenial } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import { InModule } from '../../common/module.guard.ts';

const Connect = z.object({ purpose: z.enum(['read', 'send']) }).strict();
const ConnectMs = z.object({ purpose: z.enum(['read', 'send']).default('read') }).strict();
const Callback = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(500) }).strict();
const Start = z.object({ include_days: z.union([z.literal(0), z.literal(14)]) }).strict();
const Pause = z.object({ paused: z.boolean() }).strict();
const Cap = z.object({ daily_cap: z.number().int().min(1).max(10000).optional(), hourly_send_cap: z.number().int().min(1).max(1000).optional() }).strict();
const LinkOne = z.object({ provider_id: z.string().min(1).max(200), shipment_id: z.string().uuid() }).strict();

const parse = <T extends z.ZodTypeAny>(s: T, b: unknown): z.infer<T> => parseBody(s, b, 'Please check the form.');

const PROVIDER_NAME: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', imap: 'Your mail server' };
const reconnectText = (provider: string) => `Reconnect needed: ${PROVIDER_NAME[provider] ?? 'Your mail provider'} asked you to sign in again.`;

/**
 * Connect a Google or Outlook mailbox (read-only), preview, start, pause, disconnect, Unmatched mail. Any person
 * connects their own mailbox; the Owner can pause or disconnect any mailbox in the company.
 * IMAP mailboxes (Zoho and others) connect through imap-mailbox.ts; everything after connecting runs
 * here, through the mailbox's connector (packages/mail/src/connector.ts).
 */
@InModule('inbox')
@Controller()
@AnyUser()
export class MailboxController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private user(req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only a signed-in person can connect a mailbox.');
    return req.session;
  }

  private cfg() {
    const c = googleConfig();
    if (!c) throw new BadRequestException('Google is not set up yet.');
    return c;
  }

  /** A new mailbox must fit the plan (a trial has one). */
  private async fits(req: AuthedRequest, userId: string, provider: 'google' | 'imap' | 'microsoft') {
    try { await withTenant(this.deps.db, req.tenantId, (tx) => assertCanAddMailbox(tx, userId, provider)); } catch (e) { throw new ConflictException((e as Error).message); }
  }
  private async own(req: AuthedRequest) {
    const u = this.user(req);
    return withTenant(this.deps.db, req.tenantId, (tx) => ownMailbox(tx, u.userId));
  }

  /** A mailbox the caller may manage: their own, or any if they are the Owner. */
  private async manageable(req: AuthedRequest, id: string) {
    const u = this.user(req);
    const mb = await withTenant(this.deps.db, req.tenantId, (tx) => mailboxById(tx, id));
    if (!mb) throw new NotFoundException();
    if (mb.user_id !== u.userId && !can(req.principal, 'team.manage')) {
      await recordDenial(this.deps, req, 'mailbox.manage', { mailbox: id });
      throw new NotFoundException();
    }
    return mb;
  }

  private msCfg() {
    const c = microsoftConfig();
    if (!c) throw new BadRequestException('Microsoft is not set up yet.');
    return c;
  }

  private cfgs() {
    return { google: googleConfig(), microsoft: microsoftConfig() };
  }

  /** The connector for the caller's mailbox; Google and Outlook need their provider's configuration. */
  private connector(provider: string) {
    if (provider === 'google') this.cfg();
    if (provider === 'microsoft') this.msCfg();
    return connectorFor(this.deps, provider, this.cfgs());
  }

  @Get('mail/status')
  async status(@Req() req: AuthedRequest) {
    return {
      configured: !!googleConfig(), missing: googleMissing(), mailbox: req.session ? await this.own(req) : null,
      microsoft_configured: !!microsoftConfig(), microsoft_missing: microsoftMissing(),
      imap_available: !!mailKey(), imap_presets: IMAP_PRESETS,
      notice: 'Mails that link to a shipment are visible to everyone who can see that shipment.',
    };
  }

  /** Returns Google's consent URL. Read access only; sending is a separate consent (purpose "send"). */
  @Post('mail/google/connect')
  @HttpCode(200)
  async connect(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.user(req);
    const b = parse(Connect, body);
    if (b.purpose === 'read') await this.fits(req, u.userId, 'google');
    const cfg = this.cfg();
    const scopes = b.purpose === 'send' ? [SEND_SCOPE] : READ_SCOPES;
    return { url: authorizeUrl(cfg, signState(u.sessionId, b.purpose), scopes, u.email) };
  }

  @Post('mail/google/callback')
  @HttpCode(200)
  async callback(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.user(req);
    const b = parse(Callback, body);
    const cfg = this.cfg();
    const purpose = checkState(b.state, u.sessionId);
    if (!purpose) throw new BadRequestException('That sign-in link expired. Start again from your Account page.');
    try {
      const tokens = await exchangeCode(cfg, b.code);
      const mb = await connectMailbox(this.deps, cfg, { tenantId: req.tenantId, userId: u.userId, actor: req.actor, tokens, purpose });
      return { ok: true, purpose, address: mb.address };
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new BadRequestException('Google did not accept the sign-in. Please try again.');
      throw e;
    }
  }

  /** Returns Microsoft's sign-in URL (Outlook / Microsoft 365). Read access; sending is a separate consent (purpose "send"). */
  @Post('mail/microsoft/connect')
  @HttpCode(200)
  async connectMicrosoft(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.user(req);
    const b = parse(ConnectMs, body);
    if (b.purpose === 'read') await this.fits(req, u.userId, 'microsoft');
    return { url: microsoftAuthorizeUrl(this.msCfg(), signState(u.sessionId, b.purpose), u.email, b.purpose) };
  }

  @Post('mail/microsoft/callback')
  @HttpCode(200)
  async callbackMicrosoft(@Req() req: AuthedRequest, @Body() body: unknown) {
    const u = this.user(req);
    const b = parse(Callback, body);
    const cfg = this.msCfg();
    const purpose = checkState(b.state, u.sessionId);
    if (!purpose) throw new BadRequestException('That sign-in link expired. Start again from your Account page.');
    try {
      const tokens = await exchangeMicrosoftCode(cfg, b.code, purpose);
      const mb = await microsoftConnector(this.deps, cfg).connect({ tenantId: req.tenantId, userId: u.userId, actor: req.actor, tokens, purpose });
      return { ok: true, purpose, address: mb.address };
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new BadRequestException('Microsoft did not accept the sign-in. Please try again.');
      if (e instanceof MailboxConflict) throw new ConflictException(e.message);
      throw e;
    }
  }

  /** Dry run: how many mails of the last 14 days would link to which shipments. Stores nothing. */
  @Get('mail/preview')
  async preview(@Req() req: AuthedRequest, @Query('days') days?: string) {
    const mb = await this.own(req);
    if (!mb) throw new NotFoundException('Connect a mailbox first.');
    try {
      return await this.connector(mb.provider).preview(req.tenantId, mb.id, days === '0' ? 1 : 14);
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new BadRequestException(reconnectText(mb.provider));
      if (e instanceof MailProblem) throw new BadRequestException(`Reconnect needed: ${e.message}`);
      throw e;
    }
  }

  @Post('mail/start')
  @HttpCode(200)
  async start(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Start, body);
    const mb = await this.own(req);
    if (!mb) throw new NotFoundException('Connect a mailbox first.');
    return { started: await startMailbox(this.deps, req.tenantId, mb.id, b.include_days, req.actor) };
  }

  /** The Owner sees every mailbox in the company (to pause or disconnect); others see their own. */
  @Get('mailboxes')
  async list(@Req() req: AuthedRequest) {
    const all = can(req.principal, 'team.manage');
    return withTenant(this.deps.db, req.tenantId, (tx) => listMailboxes(tx, all, req.session?.userId ?? null));
  }

  @Post('mailboxes/:id/pause')
  @HttpCode(200)
  async pause(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Pause, body);
    await this.manageable(req, id);
    await pauseMailbox(this.deps, req.tenantId, id, b.paused, req.actor);
    return { paused: b.paused };
  }

  @Post('mailboxes/:id/send-pause')
  @HttpCode(200)
  async sendPause(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Pause, body);
    await this.manageable(req, id);
    await withTenant(this.deps.db, req.tenantId, (tx) => setSendPaused(tx, id, b.paused, req.actor));
    return { send_paused: b.paused };
  }

  @Post('mailboxes/:id/limits')
  @HttpCode(200)
  async limits(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Cap, body);
    const before = await this.manageable(req, id);
    await withTenant(this.deps.db, req.tenantId, (tx) => setMailboxLimits(tx, before, b, req.actor));
    return { ok: true };
  }

  @Post('mailboxes/:id/disconnect')
  @HttpCode(200)
  async disconnect(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const mb = await this.manageable(req, id);
    return { disconnected: await connectorFor(this.deps, mb.provider, this.cfgs()).disconnect(req.tenantId, id, req.actor) };
  }

  /** Recent mail in your own mailbox that matched no shipment. Read live from the provider; nothing stored. */
  @Get('mail/unmatched')
  async unmatched(@Req() req: AuthedRequest) {
    const mb = await this.own(req);
    if (!mb || mb.sync_state !== 'active') return [];
    try {
      return await this.connector(mb.provider).unmatched(req.tenantId, mb.id);
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new BadRequestException(reconnectText(mb.provider));
      if (e instanceof MailProblem) throw new BadRequestException(`Reconnect needed: ${e.message}`);
      throw e;
    }
  }

  @Need('document.upload')
  @Post('mail/unmatched/link')
  @HttpCode(200)
  async linkOne(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(LinkOne, body);
    await visibleShipment(this.deps, req, b.shipment_id);
    const mb = await this.own(req);
    if (!mb) throw new NotFoundException('Connect a mailbox first.');
    const r = await this.connector(mb.provider).linkUnmatched(req.tenantId, mb.id, b.provider_id, b.shipment_id, req.actor);
    return { linked: r.linked.length, attachments: r.attachments.map((a) => ({ filename: a.filename, outcome: a.outcome })) };
  }
}
