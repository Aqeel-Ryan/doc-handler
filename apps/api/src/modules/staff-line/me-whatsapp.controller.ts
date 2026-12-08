import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { kindsFor, makeLinkCode, removeIdentity, setAlertPref, staffLine, staffState } from '@spot/intake/staffline';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

/**
 * The person's OWN staff line, on their account page (decision 67; the owner's order: "A coordinator or a Manager links their own MARSA account with a code"; "The Admin has no staff line").
 * Only a person with `aqeel.whatsapp` (a coordinator, an Owner marked also a coordinator, a Manager while the Admin's Managers switch is on); for everyone else the page does not exist (404): a plain Owner
 * and the Admin are refused BEFORE any code is made. There is no id in any path or body: nobody can name another person's link.
 */
@Controller('me/whatsapp')
export class MeWhatsAppController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async may(req: AuthedRequest, tx: Tx): Promise<void> {
    if (!can(req.session, 'aqeel.whatsapp')) throw notFound();
    if (req.session.role === 'manager' && !(await tx.query(`SELECT managers_enabled FROM company_setting`)).rows[0]?.managers_enabled) throw notFound();
  }
  private run<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.may(req, tx); return fn(tx); });
  }

  @Get()
  get(@Req() req: AuthedRequest) {
    return this.run(req, (tx) => staffState(tx, req.session.id, req.session, this.deps.now()));
  }

  /** A one-time code (10 minutes, one use; only its hash is kept). The person sends it from their phone to the staff number. */
  @Post('link-code') @HttpCode(200)
  code(@Req() req: AuthedRequest) {
    return this.run(req, async (tx) => {
      const line = await staffLine(tx);
      if (!line?.enabled) throw new Coded(409, 'no_staff_line', 'The staff WhatsApp line is not set up yet. Ask the Admin.');
      const c = await makeLinkCode(tx, req.session.id, this.deps.now());
      return { code: c.code, expiresAt: c.expiresAt.toISOString(), lineLastFour: line.lastFour };
    });
  }

  @Delete() @HttpCode(200)
  unlink(@Req() req: AuthedRequest) {
    return this.run(req, async (tx) => ({ ok: true, unlinked: await removeIdentity(tx, req.session.id, req.actor, 'unlinked') }));
  }

  /**
   * One update on or off for the linked number (an ask-once choice, round 5.0; decision 51: "changed through Aqeel, on the account page only when Aqeel is off"). Only while Aqeel is switched off for the
   * company (409 while it is on: ask Aqeel); only the kinds of the person's own role.
   */
  @Put('alerts') @HttpCode(200)
  alerts(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ kind: z.string().regex(/^[a-z_]{3,40}$/), on: z.boolean() }).strict(), body, 'Choose an update and whether it is on.');
    return this.run(req, async (tx) => {
      if (!kindsFor(req.session).includes(b.kind)) throw new Coded(422, 'not_your_kind', 'That update does not come to you.');
      if ((await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled !== false) throw new Coded(409, 'ask_aqeel', 'To change which updates come on WhatsApp, ask Aqeel.');
      await setAlertPref(tx, req.session.id, b.kind, b.on, this.deps.now());
      return staffState(tx, req.session.id, req.session, this.deps.now());
    });
  }
}
