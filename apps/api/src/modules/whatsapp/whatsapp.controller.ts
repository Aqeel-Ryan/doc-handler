import { Controller, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Post, Query, Req, UnauthorizedException, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { handleInbound } from '@marsa/agent';
import { challengeAnswer, parseWebhook, validSignature, WhatsAppCloud, whatsAppConfigFromEnv, WhatsAppMedia } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { storedCrops } from '@marsa/platform';
import { DEPS } from '../../common/auth.guard.ts';
import { Public } from '../../common/permission.guard.ts';
import { webOrigin } from '../agent/agent.controller.ts';

/**
 * WhatsApp Cloud API webhook (D-46; setup in docs/guides/WHATSAPP-SETUP.md). Public, because Meta calls it: the GET answers
 * Meta's verification with our verify token, and every POST must carry Meta's signature over the raw body. Unknown
 * or unverified numbers are dropped inside handleInbound (the allowlist). 404 until WhatsApp is configured.
 *
 * Prototype: messages are handled inside the request. Meta wants a 200 within seconds, so a busy deployment moves
 * this onto the job queue (answer 200 first, then handle).
 */
@Controller('webhooks/whatsapp')
export class WhatsAppController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Public()
  @Get()
  @Header('content-type', 'text/plain')
  verify(@Query() query: Record<string, unknown>) {
    const cfg = whatsAppConfigFromEnv();
    if (!cfg) throw new NotFoundException();
    const answer = challengeAnswer(query, cfg.verifyToken);
    if (answer === null) throw new ForbiddenException();
    return answer;
  }

  @Public()
  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>) {
    const cfg = whatsAppConfigFromEnv();
    if (!cfg) throw new NotFoundException();
    if (!req.rawBody || !validSignature(req.rawBody, req.headers['x-hub-signature-256'], cfg.appSecret)) throw new UnauthorizedException();
    const channel = new WhatsAppCloud({ ...cfg, images: this.deps.store });
    // Forwarded documents and photos are read from Meta's media endpoint with the same token and version.
    const media = new WhatsAppMedia({ accessToken: cfg.accessToken, graphVersion: cfg.graphVersion, baseUrl: cfg.baseUrl });
    // Reading-check cards raised while handling a message carry their picture (CORR5).
    const pictures = storedCrops(this.deps.store);
    let handled = 0;
    for (const msg of parseWebhook(req.body)) {
      try {
        const r = await handleInbound(this.deps, channel, msg, { webOrigin: webOrigin(), template: cfg.template, media, pictures });
        if (r.status === 'handled') handled++;
      } catch (e) {
        // One bad message must not make Meta retry the whole batch; it is logged and the rest go on.
        console.error(`whatsapp webhook: message ${msg.providerMessageId} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { ok: true, handled };
  }
}
