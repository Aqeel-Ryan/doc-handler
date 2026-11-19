import { Controller, ForbiddenException, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createLinkCode, digitsOnly, LINK_CODE_MINUTES, showCode, unlinkWhatsapp, whatsappLinkOf } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { AnyUser, Public } from '../../common/permission.guard.ts';
import { businessNumber, incomingMessages, sendMessage, validSignature, waConfig } from './client.ts';
import { handleIncoming } from './handle.ts';
import { Platform } from '../../common/module.guard.ts';

/**
 * WhatsApp: the webhook Meta calls (public, but every call must carry Meta's signature made with WA_APP_SECRET) and the signed-in
 * person's own link (make a code, see the linked number, unlink). Nothing here sends to anyone but the person's own linked number.
 */
@Platform()
@Controller()
export class WhatsappController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Meta's one-time check when the webhook is set up: echo the challenge if the verify token is ours. */
  @Public()
  @Get('webhooks/whatsapp')
  verify(@Query('hub.mode') mode: string | undefined, @Query('hub.verify_token') token: string | undefined, @Query('hub.challenge') challenge: string | undefined, @Res() res: Response) {
    const cfg = waConfig();
    if (!cfg || mode !== 'subscribe' || !token || token !== cfg.verifyToken) return res.status(403).type('text/plain').send('Forbidden');
    return res.status(200).type('text/plain').send(String(challenge ?? ''));
  }

  @Public()
  @Post('webhooks/whatsapp')
  @HttpCode(200)
  receive(@Req() req: Request & { rawBody?: Buffer }, @Res() res: Response) {
    const cfg = waConfig();
    // Without the app secret nothing can be trusted, so nothing is accepted.
    if (!cfg) return res.status(503).type('text/plain').send('WhatsApp is not set up');
    if (!validSignature(req.rawBody, String(req.headers['x-hub-signature-256'] ?? ''), cfg.appSecret)) return res.status(401).type('text/plain').send('Bad signature');
    // Answer Meta at once (it redelivers a slow call), then do the work.
    res.status(200).type('text/plain').send('ok');
    const mine = incomingMessages(req.body).filter((m) => !m.phoneNumberId || m.phoneNumberId === cfg.phoneNumberId);
    void (async () => { for (const m of mine) await handleIncoming(this.deps, m, (to, o) => sendMessage(cfg, to, o)); })();
  }

  @AnyUser()
  @Get('whatsapp')
  async status(@Req() req: AuthedRequest) {
    const cfg = waConfig();
    const link = req.session ? await whatsappLinkOf(this.deps.db, req.session.userId) : null;
    return {
      configured: !!cfg,
      linked: link ? { phone_tail: link.phone.slice(-4), linked_at: link.linkedAt } : null,
    };
  }

  @AnyUser()
  @Post('whatsapp/link-code')
  @HttpCode(200)
  async linkCode(@Req() req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only people link WhatsApp, not service logins.');
    const cfg = waConfig();
    if (!cfg) throw new ForbiddenException('WhatsApp is not set up for this installation yet.');
    const { code, expiresAt } = await createLinkCode(this.deps.db, req.tenantId, req.session.userId, this.deps.now());
    const number = await businessNumber(cfg);
    const digits = number ? digitsOnly(number) : null;
    return {
      code: showCode(code), expires_at: expiresAt, minutes: LINK_CODE_MINUTES, number,
      // Opens WhatsApp with the message already typed: the person only taps send.
      link: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(`link ${showCode(code)}`)}` : null,
    };
  }

  @AnyUser()
  @Post('whatsapp/unlink')
  @HttpCode(200)
  async unlink(@Req() req: AuthedRequest) {
    if (!req.session) throw new ForbiddenException('Only people link WhatsApp, not service logins.');
    return { ok: await unlinkWhatsapp(this.deps.db, req.tenantId, req.session.userId) };
  }
}
