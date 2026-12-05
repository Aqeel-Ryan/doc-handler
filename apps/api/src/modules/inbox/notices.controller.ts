import { Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { can } from '@spot/access';
import { withTenant } from '@spot/db';
import { footerSnapshot } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { COMPOSE_TEXT } from './compose.strings.ts';

/**
 * Once-only notices (migration 0041, user_notice_seen): a short sentence the screen shows ONE time to a person. The keys are a fixed list here (a code, never text); the sentence itself is the web's.
 *   manage_consent_needed   "Opening a mail leaves it unread in your mailbox until you allow managing mail" (the inbox answers 409 read-only to every change until the person allows it).
 *   footer_setup_offer      "Set up your footer", offered ONCE on the compose screen to a coordinator who has none (GET /inbox/compose-hints says whether to show it; this POST marks it seen).
 * GET says which of them this person has already seen; POST marks one seen (their own row only, once; marking again changes nothing).
 */
export const NOTICE_KEYS = ['manage_consent_needed', 'footer_setup_offer'] as const;

@Controller('inbox/notices')
export class NoticesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private may(req: AuthedRequest): void { if (!can({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }, 'mail.read')) throw new Coded(403, 'forbidden', 'You cannot do that.'); }

  @Get()
  async list(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    this.may(req);
    const rows = (await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`SELECT key FROM user_notice_seen WHERE user_id = $1`, [req.session.id]))).rows as Array<{ key: string }>;
    const seen = new Set(rows.map((r) => r.key));
    return { notices: Object.fromEntries(NOTICE_KEYS.map((k) => [k, { seen: seen.has(k) }])) };
  }

  @Post(':key/seen') @HttpCode(200)
  async seen(@Req() req: AuthedRequest, @Param('key') key: string) {
    this.may(req);
    if (!(NOTICE_KEYS as readonly string[]).includes(key)) throw new Coded(404, 'not_found', COMPOSE_TEXT.noticeUnknown);
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`INSERT INTO user_notice_seen (tenant_id, user_id, key) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, user_id, key) DO NOTHING`, [req.session.id, key]));
    return { ok: true };
  }
}

/**
 * What the compose screen needs to know before it opens (step 3c part 2): `footerOffer` is true ONCE for a coordinator who has no footer and has not been offered it yet (the notice key footer_setup_offer, seen by
 * POST /inbox/notices/footer_setup_offer/seen). Reading it changes nothing.
 */
@Controller('inbox')
export class ComposeHintsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('compose-hints')
  async hints(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    if (!can({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }, 'footer.own')) throw notFound();
    const out = await withTenant(this.deps.db, req.tenantId, async (tx) => ({
      seen: (await tx.query(`SELECT 1 FROM user_notice_seen WHERE user_id = $1 AND key = 'footer_setup_offer'`, [req.session.id])).rowCount! > 0,
      has: (await footerSnapshot('plain.new', req.session.id, { tx })) !== null,
    }));
    return { footerOffer: !out.has && !out.seen };
  }
}
