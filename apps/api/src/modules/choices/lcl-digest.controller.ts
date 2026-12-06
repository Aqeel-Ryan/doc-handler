import { Body, Controller, Get, HttpCode, Inject, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant } from '@spot/db';
import { audit, choiceOf, choiceValue, loadInsideCheck } from '@spot/kernel';
import { ColleagueError, mustBeInside } from '@spot/intake/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

/**
 * THE LCL DIGEST (decision 50). Every route is the signed-in person's own: the rows are looked up by THEIR user id, there is no user id in any path or body, so nobody can read or change another person's digest or address.
 * Only the people who write mail (a coordinator, or an Owner the Admin marked as also a coordinator) have it: everyone else gets 404.
 *   GET /me/lcl-digest           the switch (their own ask-once answer), their address, and their last digests (the text MARSA prepared; reads only)
 *   PUT /me/lcl-digest/address   the address the person sends the digest to: INSIDE the company only (a registered user, or an address on a company domain), 422 otherwise
 * The switch itself is the ask-once choice 'lcl_digest' (PUT /me/choices/lcl_digest the first time, POST /me/choices/change after): off until the person answers. Nothing here sends mail; the person opens a digest
 * as a draft in their OWN mailbox with the existing compose routes and sends it themselves (decision 42).
 */
const addressBody = z.object({ address: z.string().trim().toLowerCase().max(320) }).strict();

@Controller('me/lcl-digest')
export class LclDigestController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private may(req: AuthedRequest): void { if (!can({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }, 'footer.own')) throw notFound(); }

  @Get()
  async mine(@Req() req: AuthedRequest) {
    this.may(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const value = await choiceValue({ tx }, req.session.id, 'lcl_digest');
      const answered = (await tx.query(`SELECT 1 FROM user_choice WHERE user_id = $1 AND key = 'lcl_digest'`, [req.session.id])).rowCount! > 0;
      const address = ((await tx.query(`SELECT to_addr FROM lcl_digest_setting WHERE user_id = $1`, [req.session.id])).rows[0]?.to_addr as string | undefined) ?? null;
      const inside = await loadInsideCheck(tx);
      const digests = (await tx.query(`SELECT id, to_char(week_start, 'YYYY-MM-DD') AS week_start, to_addr, subject, body, rfq_count, created_at FROM lcl_digest WHERE user_id = $1 ORDER BY week_start DESC LIMIT 8`, [req.session.id])).rows
        .map((r) => ({ id: r.id as string, weekStart: r.week_start as string, to: r.to_addr as string, subject: r.subject as string, body: r.body as string, rfqCount: r.rfq_count as number, createdAt: new Date(r.created_at).toISOString(), /** the address is no longer inside the company: the list is not opened as a draft until the address is set again */ stale: !inside(r.to_addr as string) }));
      const mailbox = (await tx.query(`SELECT id FROM mailbox WHERE user_id = $1 AND kind = 'personal' AND status <> 'disconnected' ORDER BY connected_at LIMIT 1`, [req.session.id])).rows[0]?.id as string | undefined;
      const def = choiceOf('lcl_digest')!;   // the words of the question, in both languages, so the page asks it as the inline question does
      return { on: value === 'on', answered, address, addressStale: !!address && !inside(address), digests, mailboxId: mailbox ?? null, choice: { key: def.key, n: def.n, question: def.question, options: def.options } };
    });
  }

  @Put('address') @HttpCode(200)
  async setAddress(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.may(req);
    const b = parse(addressBody, body, 'Give the address of a colleague.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      try { await mustBeInside(tx, [b.address]); } catch (e) {
        if (e instanceof ColleagueError) throw new Coded(422, e.code, e.message, e.params);
        throw e;
      }
      await tx.query(
        `INSERT INTO lcl_digest_setting (tenant_id, user_id, to_addr) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, user_id) DO UPDATE SET to_addr = EXCLUDED.to_addr, updated_at = now()`, [req.session.id, b.address]);
      await audit(tx, { actor: `user:${req.session.id}`, action: 'lcl_digest.address_set', entity: 'lcl_digest_setting', entityId: req.session.id, data: {} });
      return { ok: true, address: b.address };
    });
  }
}
