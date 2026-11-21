import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { findLinks, hashMessageId, ingestMail, messageKey, parseEml } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { countRequest, ensureInboundAddress, inboundDomain, onboardingState, tenantForRecipient } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse } from '../../common/http.ts';
import { Platform } from '../../common/module.guard.ts';
import { AnyUser, Public } from '../../common/permission.guard.ts';

/**
 * Self-serve onboarding (docs/guides/onboarding.md): the company's own inbound address, how far the first email has got, and the signed endpoint that receives forwarded mail.
 * The endpoint is public but needs the shared secret; an unknown address and a held request answer the same "accepted" so nothing about companies is learned from it.
 */
@Platform()
@Controller()
export class OnboardingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private me(req: AuthedRequest) { if (!req.session) throw new ForbiddenException('Only a person can do this.'); return req.session; }

  @AnyUser()
  @Get('onboarding')
  async state(@Req() req: AuthedRequest) {
    this.me(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ ...(await onboardingState(tx, req.tenantId)), forwarding_ready: !!inboundDomain() && !!process.env.INBOUND_WEBHOOK_SECRET }));
  }

  /** Makes (once) and returns the company's inbound address. Owners and Managers. */
  @AnyUser()
  @Post('onboarding/address')
  @HttpCode(200)
  async address(@Req() req: AuthedRequest) {
    const s = this.me(req);
    if (!['owner', 'manager'].includes(s.role)) throw new ForbiddenException('Owners and Managers set up forwarding.');
    await withTenant(this.deps.db, req.tenantId, (tx) => ensureInboundAddress(tx, req.tenantId));
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ ...(await onboardingState(tx, req.tenantId)), forwarding_ready: !!inboundDomain() && !!process.env.INBOUND_WEBHOOK_SECRET }));
  }

  /** Forwarded mail, from whatever relays it (a mail service's inbound route): { recipient, raw_base64 }, with the secret in x-inbound-secret. */
  @Public()
  @Post('webhooks/inbound-email')
  @HttpCode(200)
  async inbound(@Req() req: { headers: Record<string, string | string[] | undefined> }, @Body() body: unknown) {
    const secret = process.env.INBOUND_WEBHOOK_SECRET ?? '';
    if (secret.length < 24 || !inboundDomain()) return { status: 'not_set_up' };
    const given = Buffer.from(String(req.headers['x-inbound-secret'] ?? ''));
    if (given.length !== Buffer.byteLength(secret) || !timingSafeEqual(given, Buffer.from(secret))) throw new ForbiddenException('Not allowed.');
    const b = parse(z.object({ recipient: z.string().max(320), raw_base64: z.string().max(40_000_000) }).strict(), body, messagesOnly);
    const tenantId = await tenantForRecipient(this.deps.db, b.recipient);
    if (!tenantId) return { status: 'accepted' };
    let mail;
    try { mail = await parseEml(new Uint8Array(Buffer.from(b.raw_base64, 'base64'))); } catch { return { status: 'accepted' }; }
    const v = await withTenant(this.deps.db, tenantId, (tx) => countRequest(tx, { kind: 'forward', dedupeKey: hashMessageId(messageKey(mail)), from: mail.from, subject: mail.subject }, this.deps.now()));
    if (!v.process || v.reason === 'duplicate') return { status: 'accepted' };   // held by the plan (recorded, not read), or a mail already received: nothing more to do
    // Filed by its references like any mail; when it matches nothing and carries documents, it starts the company's first shipment so there is something to review.
    let manual: string | null = null;
    const links = await withTenant(this.deps.db, tenantId, (tx) => findLinks(tx, mail));
    if (!links.length && mail.attachments.some((a) => !a.inline)) {
      manual = await withTenant(this.deps.db, tenantId, async (tx) => {
        const n = Number((await tx.query(`SELECT count(*) AS n FROM shipment WHERE reference LIKE 'FWD-%'`)).rows[0].n) + 1;
        return (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`FWD-${String(n).padStart(3, '0')}`])).rows[0].id as string;
      });
    }
    await withoutViewer(() => ingestMail(this.deps, mail, { tenantId, actor: 'service:inbound-address', source: 'eml', manualShipmentId: manual }));
    return { status: 'accepted' };
  }
}
