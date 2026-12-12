import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { reconcileApprovals } from '@spot/quoting/approval';
import { audit } from '@spot/kernel';
import { can, clearSignInLimits, createInvite, listTeam, resetMfaForUser, revokeInvite, sendInviteMail, setManager, updateUser } from '@spot/access';
import { webOrigin } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { teamHttp } from '../../common/auth-errors.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f-]{36}$/i;

const ROLES4 = z.enum(['coordinator', 'manager', 'owner', 'admin']);

/** People and invitations are the Admin's (team.manage). Coordinators read the names of the people an RFQ can be passed to. Nobody else reads the list. */
@Controller('team')
export class TeamController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async list(@Req() req: AuthedRequest) {
    const admin = can(req.session, 'team.manage');
    if (!admin && !can(req.session, 'rfq.work') && !can(req.session, 'policy.company')) throw forbidden('You cannot see the team.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const t = await listTeam(tx);
      if (!admin) {
        // the people an RFQ can go to: names and handles only
        return { users: t.users.filter((u) => u.status === 'active' && (u.role === 'coordinator' || (u.role === 'owner' && u.alsoCoordinator))).map((u) => ({ id: u.id, displayName: u.displayName, handle: u.handle, role: u.role, status: u.status })), invites: [] };
      }
      const active = (role: string) => t.users.filter((u) => u.role === role && u.status === 'active').length;
      const settings = (await tx.query(`SELECT managers_enabled FROM company_setting`)).rows[0];
      // setup suggests a second Admin and a second Owner (the way back in if one is locked out) but never requires one
      return { ...t, managersEnabled: !!settings?.managers_enabled, activeOwners: active('owner'), activeAdmins: active('admin'), suggestSecondAdmin: active('admin') < 2, suggestSecondOwner: active('owner') < 2 };
    });
  }

  @Post('invites')
  async invite(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Admin can invite people.');
    const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), role: ROLES4, alsoCoordinator: z.boolean().optional() }).strict(), body);
    if (b.alsoCoordinator && b.role !== 'owner') throw new Coded(422, 'invalid', 'Only an Owner can be marked as also a coordinator.');
    let inv;
    try { inv = await withTenant(this.deps.db, req.tenantId, (tx) => createInvite(tx, b.email, b.role, req.actor, this.deps.now(), { alsoCoordinator: b.alsoCoordinator })); } catch (e) { return teamHttp(e); }
    // Round 7.2 (decision 75): the sign-up link is emailed to the invited address (it registers exactly that address). The Admin is shown the link ONLY when it could not be emailed (no system sender, or the mail server refused),
    // so the way of copying it by hand stays; when it was emailed the Admin is not given it.
    if (this.deps.systemMailer) {
      try { await sendInviteMail(this.deps.systemMailer, webOrigin(), b.email, inv.token); return { id: inv.id, expiresAt: inv.expiresAt, emailSent: true }; }
      catch { console.error('[team] an invitation mail could not be sent'); }
    }
    return { ...inv, emailSent: false };
  }

  @Delete('invites/:id')
  async revoke(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Admin can change invites.');
    if (!UUID.test(id)) throw notFound();
    const ok = await withTenant(this.deps.db, req.tenantId, (tx) => revokeInvite(tx, id, req.actor));
    if (!ok) throw notFound();
    return { ok: true };
  }

  @Patch('users/:id')
  async patch(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Admin can change people.');
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ role: ROLES4.optional(), handle: z.string().trim().toLowerCase().nullable().optional(), status: z.enum(['active', 'deactivated']).optional(), alsoCoordinator: z.boolean().optional() }).strict(), body);
    try {
      const r = await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const done = await updateUser(tx, id, b, req.actor);
        if (done) await reconcileApprovals(tx, { actor: req.actor, now: this.deps.now() });   // a manager removed or a person deactivated: what waited on them is cancelled (the timeline says who)
        return done;
      });
      if (!r) throw notFound();
      return { ok: true };
    } catch (e) { return teamHttp(e); }
  }

  /** "Clear sign-in limits" for one person: the delays, the attack state, the shared budget and the code counters of the account (never the known devices). The Admin's; audited. */
  @Post('users/:id/clear-sign-in-limits') @HttpCode(200)
  async clearLimits(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Admin can clear sign-in limits.');
    if (!UUID.test(id)) throw notFound();
    const r = await clearSignInLimits(this.deps.db, req.tenantId, id);
    if (!r) throw notFound();
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'auth.sign_in_limits_cleared', entity: 'user', entityId: id, data: {} }));
    return { ok: true };
  }

  /**
   * An Admin resets a coordinator's or manager's two-step sign-in (the person lost their authenticator and their recovery codes). The Admin gives their own password (and a current code if they have two-step on).
   * Only a coordinator or a manager: an Owner or an Admin who lost both has the server reset. The person's sessions end and the reset is in the audit log with who did it. The person sets two-step up again if they want it.
   */
  @Post('users/:id/reset-mfa') @HttpCode(200)
  async resetMfa(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Admin can reset someone\'s two-step sign-in.');
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ password: z.string().max(400), code: z.string().max(40).default('') }).strict(), body);
    const target = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT role FROM app_user WHERE id = $1`, [id])).rows[0]);
    if (!target) throw notFound();
    if (target.role !== 'coordinator' && target.role !== 'manager') throw new Coded(422, 'invalid', 'An Admin can reset the two-step sign-in of a coordinator or a manager only.');
    try { await resetMfaForUser(this.deps.db, req.tenantId, { userId: req.session.id, role: req.session.role }, id, b.password, b.code, this.deps.now(), req.session.sessionId); } catch (e) { return teamHttp(e); }
    return { ok: true };
  }

  /** Gives a coordinator a manager, or takes it away (managerId null). The Admin's, and only while the Managers switch is on. */
  @Put('users/:id/manager')
  async manager(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'team.managers')) throw forbidden('Only the Admin assigns managers.');
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ managerId: z.string().uuid().nullable() }).strict(), body);
    try {
      const r = await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const done = await setManager(tx, id, b.managerId, req.actor);
        if (done) await reconcileApprovals(tx, { actor: req.actor, now: this.deps.now() });   // a changed manager takes over the pending requests; a removed one cancels them
        return done;
      });
      if (!r) throw notFound();
      return r;
    } catch (e) { return teamHttp(e); }
  }
}
