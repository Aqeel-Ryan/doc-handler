import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import {
  authorizeUrl, checkState, connectMailbox, connectorFor, exchangeCode, googleConfig, googleMissing, IMAP_PRESETS, MailProblem, mailKey, pauseMailbox,
  PUBLIC_MAILBOX_FIELDS, READ_SCOPES, ReconnectNeeded, SEND_SCOPE, signState, startMailbox,
} from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.ts';
import { AnyUser, Need, recordDenial } from './permissions.ts';
import { visibleShipment } from './visibility.ts';

const Connect = z.object({ purpose: z.enum(['read', 'send']) }).strict();
const Callback = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(500) }).strict();
const Start = z.object({ include_days: z.union([z.literal(0), z.literal(14)]) }).strict();
const Pause = z.object({ paused: z.boolean() }).strict();
const Cap = z.object({ daily_cap: z.number().int().min(1).max(10000).optional(), hourly_send_cap: z.number().int().min(1).max(1000).optional() }).strict();
const LinkOne = z.object({ provider_id: z.string().min(1).max(200), shipment_id: z.string().uuid() }).strict();

const parse = <T extends z.ZodTypeAny>(s: T, b: unknown): z.infer<T> => {
  const r = s.safeParse(b ?? {});
  if (!r.success) throw new BadRequestException('Please check the form.');
  return r.data;
};

const PUBLIC_FIELDS = PUBLIC_MAILBOX_FIELDS;

/**
 * Connect a Google mailbox (read-only), preview, start, pause, disconnect, Unmatched mail. Any person
 * connects their own mailbox; the Owner can pause or disconnect any mailbox in the company.
 * IMAP mailboxes (Zoho and others) connect through imap-mailbox.ts; everything after connecting runs
 * here, through the mailbox's connector (packages/mail/src/connector.ts).
 */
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

  private async own(req: AuthedRequest) {
    const u = this.user(req);
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT ${PUBLIC_FIELDS} FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [u.userId])).rows[0]);
    return mb ?? null;
  }

  /** A mailbox the caller may manage: their own, or any if they are the Owner. */
  private async manageable(req: AuthedRequest, id: string) {
    const u = this.user(req);
    const mb = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT ${PUBLIC_FIELDS} FROM mailbox WHERE id = $1`, [id])).rows[0]);
    if (!mb) throw new NotFoundException();
    if (mb.user_id !== u.userId && !can(req.principal, 'team.manage')) {
      await recordDenial(this.deps, req, 'mailbox.manage', { mailbox: id });
      throw new NotFoundException();
    }
    return mb;
  }

  /** The connector for the caller's mailbox; Google needs its configuration. */
  private connector(provider: string) {
    if (provider !== 'imap') this.cfg();
    return connectorFor(this.deps, provider, googleConfig());
  }

  @Get('mail/status')
  async status(@Req() req: AuthedRequest) {
    return {
      configured: !!googleConfig(), missing: googleMissing(), mailbox: req.session ? await this.own(req) : null,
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

  /** Dry run: how many mails of the last 14 days would link to which shipments. Stores nothing. */
  @Get('mail/preview')
  async preview(@Req() req: AuthedRequest, @Query('days') days?: string) {
    const mb = await this.own(req);
    if (!mb) throw new NotFoundException('Connect a mailbox first.');
    try {
      return await this.connector(mb.provider).preview(req.tenantId, mb.id, days === '0' ? 1 : 14);
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new BadRequestException('Reconnect needed: Google asked you to sign in again.');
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
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT m.id, m.user_id, u.display_name, m.provider, m.address, m.status, m.sync_state, m.paused, m.last_sync_at, m.last_error, m.daily_cap, m.daily_count,
              m.send_allowed, m.send_paused, m.hourly_send_cap
       FROM mailbox m JOIN app_user u ON u.id = m.user_id WHERE m.status <> 'disconnected' AND ($1 OR m.user_id = $2) ORDER BY u.display_name`,
      [all, req.session?.userId ?? null])).rows);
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
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`UPDATE mailbox SET send_paused = $2, send_paused_by = CASE WHEN $2 THEN $3 END, updated_at = now() WHERE id = $1`, [id, b.paused, req.actor]);
      await audit(tx, { actor: req.actor, action: b.paused ? 'mailbox.sending_paused' : 'mailbox.sending_resumed', entity: 'mailbox', entityId: id });
      return { send_paused: b.paused };
    });
  }

  @Post('mailboxes/:id/limits')
  @HttpCode(200)
  async limits(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Cap, body);
    const before = await this.manageable(req, id);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`UPDATE mailbox SET daily_cap = COALESCE($2, daily_cap), hourly_send_cap = COALESCE($3, hourly_send_cap), updated_at = now() WHERE id = $1`,
        [id, b.daily_cap ?? null, b.hourly_send_cap ?? null]);
      await audit(tx, { actor: req.actor, action: 'mailbox.limits_changed', entity: 'mailbox', entityId: id,
        data: { daily_cap: { from: before.daily_cap, to: b.daily_cap ?? before.daily_cap }, hourly_send_cap: { from: before.hourly_send_cap, to: b.hourly_send_cap ?? before.hourly_send_cap } } });
      return { ok: true };
    });
  }

  @Post('mailboxes/:id/disconnect')
  @HttpCode(200)
  async disconnect(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const mb = await this.manageable(req, id);
    return { disconnected: await connectorFor(this.deps, mb.provider, googleConfig()).disconnect(req.tenantId, id, req.actor) };
  }

  /** Recent mail in your own mailbox that matched no shipment. Read live from Google; nothing stored. */
  @Get('mail/unmatched')
  async unmatched(@Req() req: AuthedRequest) {
    const mb = await this.own(req);
    if (!mb || mb.sync_state !== 'active') return [];
    try {
      return await this.connector(mb.provider).unmatched(req.tenantId, mb.id);
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new BadRequestException('Reconnect needed: Google asked you to sign in again.');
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
