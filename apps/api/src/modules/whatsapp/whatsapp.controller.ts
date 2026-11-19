import { Controller, ForbiddenException, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  handleWebhook, issueLinkToken, type HttpTransport, LINK_CODE_MINUTES, linkOf, showCode, telegramFromEnv, unlinkChannel, waTemplate, whatsAppFromEnv, type ChannelContext, type ChannelKind,
} from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { AnyUser, Public } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';

/** Tests replace the network with this; in real use it stays unset and adapters use the real one. */
export const channelTransport: { current: HttpTransport | undefined } = { current: undefined };

/**
 * The chat channels. WhatsApp's webhook (/webhooks/whatsapp, the address Meta calls, unchanged) is public but every call must carry Meta's
 * signature made with WA_APP_SECRET; the rest is the signed-in person's own link (make a code, see the linked chat, unlink). Everything that
 * happens after a message arrives is the Channels layer's (packages/channels): this file is only the HTTP edge. Telegram is read by polling in the
 * worker, so it has no webhook here, only the linking calls.
 */
@Platform()
@Controller()
export class WhatsappController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private silent = () => undefined;
  private whatsapp() { return whatsAppFromEnv(process.env, channelTransport.current, this.silent); }
  private telegram() { return telegramFromEnv(process.env, channelTransport.current, this.silent); }

  /** Meta's one-time check when the webhook is set up: echo the challenge if the verify token is ours. */
  @Public()
  @Get('webhooks/whatsapp')
  verify(@Query() q: Record<string, string | undefined>, @Res() res: Response) {
    const a = this.whatsapp();
    const h = a ? a.handshake(q) : { status: 403, body: 'Forbidden' };
    return res.status(h.status).type('text/plain').send(h.body);
  }

  @Public()
  @Post('webhooks/whatsapp')
  @HttpCode(200)
  receive(@Req() req: Request & { rawBody?: Buffer }, @Res() res: Response) {
    const a = this.whatsapp();
    // Without the app secret nothing can be trusted, so nothing is accepted.
    if (!a) return res.status(503).type('text/plain').send('WhatsApp is not set up');
    const v = a.verify({ headers: req.headers, query: {}, rawBody: req.rawBody, body: req.body });
    if (!v.ok) return res.status(v.status).type('text/plain').send(v.reason);
    // Answer Meta at once (it redelivers a slow call), then do the work.
    res.status(200).type('text/plain').send('ok');
    const ctx: ChannelContext = { deps: this.deps, adapter: a, now: this.deps.now, template: waTemplate() };
    void handleWebhook(ctx, req.body).catch((e) => console.warn(`whatsapp: webhook handling failed: ${(e as Error).message}`));
  }

  private async status(req: AuthedRequest, kind: ChannelKind) {
    const link = req.session ? await linkOf(this.deps.db, req.tenantId, req.session.userId, kind) : null;
    return { link };
  }

  @AnyUser()
  @Get('whatsapp')
  async whatsappStatus(@Req() req: AuthedRequest) {
    const { link } = await this.status(req, 'whatsapp');
    return { configured: !!this.whatsapp(), linked: link ? { phone_tail: link.addressTail, linked_at: link.linkedAt } : null };
  }

  @AnyUser()
  @Post('whatsapp/link-code')
  @HttpCode(200)
  async linkCode(@Req() req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only people link WhatsApp, not service logins.');
    const a = this.whatsapp();
    if (!a) throw new ForbiddenException('WhatsApp is not set up for this installation yet.');
    const { token, expiresAt } = await issueLinkToken(this.deps.db, req.tenantId, req.session.userId, 'whatsapp', this.deps.now());
    const number = await a.businessNumber();
    const digits = number ? number.replace(/\D/g, '') : null;
    return {
      code: showCode(token), expires_at: expiresAt, minutes: LINK_CODE_MINUTES, number,
      // Opens WhatsApp with the message already typed: the person only taps send.
      link: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(`link ${showCode(token)}`)}` : null,
    };
  }

  @AnyUser()
  @Post('whatsapp/unlink')
  @HttpCode(200)
  async unlink(@Req() req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only people link WhatsApp, not service logins.');
    return { ok: await unlinkChannel(this.deps.db, req.tenantId, req.session.userId, 'whatsapp') };
  }

  // ── Telegram: the same linking, for the internal team channel ──

  @AnyUser()
  @Get('telegram')
  async telegramStatus(@Req() req: AuthedRequest) {
    const { link } = await this.status(req, 'telegram');
    return { configured: !!this.telegram(), linked: link ? { id_tail: link.addressTail, linked_at: link.linkedAt } : null };
  }

  @AnyUser()
  @Post('telegram/link')
  @HttpCode(200)
  async telegramLink(@Req() req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only people link Telegram, not service logins.');
    const a = this.telegram();
    if (!a) throw new ForbiddenException('Telegram is not set up for this installation yet.');
    const { token, expiresAt } = await issueLinkToken(this.deps.db, req.tenantId, req.session.userId, 'telegram', this.deps.now());
    const bot = await a.botUsername();
    return { expires_at: expiresAt, minutes: LINK_CODE_MINUTES, bot, link: bot ? `https://t.me/${bot}?start=${token}` : null, command: `/start ${token}` };
  }

  @AnyUser()
  @Post('telegram/unlink')
  @HttpCode(200)
  async telegramUnlink(@Req() req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only people link Telegram, not service logins.');
    return { ok: await unlinkChannel(this.deps.db, req.tenantId, req.session.userId, 'telegram') };
  }
}
