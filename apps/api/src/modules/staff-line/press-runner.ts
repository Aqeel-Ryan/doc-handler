import type { ModuleRef } from '@nestjs/core';
import { HttpException } from '@nestjs/common';
import { mayWrite, needsStaffMfa, readAccessState, type SessionUser } from '@spot/access';
import { CARD_HEADER, claimCard, finishCard, type CardAction } from '@spot/aqeel/service';
import { withTenant } from '@spot/db';
import { audit, markVia, withVia } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import type { Deps } from '../../common/deps.ts';
import { RfqsController } from '../rfqs/rfqs.controller.ts';
import { SourcingController } from '../sourcing/sourcing.controller.ts';
import { OutcomeController } from '../outcome/outcome.controller.ts';
import { ChoicesController } from '../choices/choices.controller.ts';
import { ApprovalsController } from '../approvals/approvals.controller.ts';

/**
 * THE PRESS RUNNER OF THE STAFF LINE (decision 67; WHATSAPP-RECONCILE 4.4 steps 4 and 6). A confirm button pressed on WhatsApp is the person's own press. This runner, OUTSIDE the aqeel and whatsapp folders
 * and never reached by the planner, re-reads the person (active, role, two-step sign-in where their role needs it), builds their session, and calls the SAME route handler the app's button calls, in this
 * process, so every check of that route runs exactly as in the app (visibility, role, the card's own check: pending, 30 minutes, one use, the same facts and body). It records that the press came on WhatsApp.
 *  - Aqeel's cards: CARD_ROUTES minus `send` (sending a prepared mail stays in MARSA, the owner's order). The card header is set, as the app's click sets it.
 *  - A Manager's approve and decline: the approvals route's own handlers (the route's decision runs every check: the request is theirs, not their own work, the terms unchanged, still pending). Only where the
 *    Owner allows prices on WhatsApp (re-checked here, at the press). No card header is set: the route refuses any request that carries an Aqeel card.
 * apps/api/test/no-auto-send.unit.test.ts holds that this file is the only caller of those handlers outside their routes, and that the planner cannot reach it.
 */
export const WHATSAPP_CARD_ACTIONS: readonly CardAction[] = ['claim', 'pass_on', 'extend', 'outcome', 'create_rfq', 'change_choice'];
export interface PressResult { ok: boolean; status: number; message: string; code: string | null; value?: unknown }

const said = (e: unknown): PressResult => {
  if (e instanceof HttpException) {
    const body = e.getResponse() as { code?: string; message?: string } | string;
    return { ok: false, status: e.getStatus(), message: typeof body === 'object' && body?.message ? String(body.message) : e.message, code: typeof body === 'object' ? body?.code ?? null : null };
  }
  throw e;
};

export class PressRunner {
  constructor(private readonly deps: Deps, private readonly refs: ModuleRef) {}

  /** The person as a session, read NOW: null when they are no longer active, or their role needs two-step sign-in they have not set up (the app would refuse them every route too). */
  async session(tenantId: string, userId: string): Promise<SessionUser | null> {
    const { u, access } = await withTenant(this.deps.db, tenantId, async (tx) => ({ u: (await tx.query(
      `SELECT id, role, email, display_name, handle, language, sanctions_reviewer, also_coordinator, status, EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = app_user.id AND m.confirmed_at IS NOT NULL) AS has_mfa
         FROM app_user WHERE id = $1`, [userId])).rows[0], access: await readAccessState(tx, this.deps.now()) }));
    if (!u || u.status !== 'active' || (needsStaffMfa(u.role) && !u.has_mfa)) return null;
    if (!mayWrite(access)) return null;   // decision 74: a button pressed on WhatsApp creates nothing once the company's access has ended (the app refuses every change the same way)
    return { id: u.id, tenantId, role: u.role, email: u.email, displayName: u.display_name, handle: u.handle ?? null, language: u.language === 'ar' ? 'ar' : 'en', sanctionsReviewer: !!u.sanctions_reviewer, alsoCoordinator: !!u.also_coordinator && u.role === 'owner', mfaSetupRequired: false, access, csrfHash: '', sessionId: '' };
  }

  private request(s: SessionUser, path: string, body: unknown, headers: Record<string, string> = {}): AuthedRequest {
    return { session: s, tenantId: s.tenantId, actor: `user:${s.id}`, sessionToken: '', method: 'POST', path, url: path, headers, body, params: {} } as unknown as AuthedRequest;
  }
  private get<T>(type: new (...a: never[]) => T): T { return this.refs.get(type as never, { strict: false }) as T; }

  /** An Aqeel card confirmed on WhatsApp. `createBody` only for create_rfq (its fields were read from the person's text; the card never stores them). */
  async card(tenantId: string, userId: string, cardId: string, createBody: Record<string, unknown> | null): Promise<PressResult> {
    // W3 4.4: each press in its OWN 'via' store, so marking it 'aqeel' never marks the other events of the same webhook delivery
    return withVia(() => this.cardIn(tenantId, userId, cardId, createBody));
  }
  private async cardIn(tenantId: string, userId: string, cardId: string, createBody: Record<string, unknown> | null): Promise<PressResult> {
    const s = await this.session(tenantId, userId);
    if (!s) return { ok: false, status: 403, message: 'You cannot do that now.', code: 'not_active' };
    const now = this.deps.now();
    const row = await withTenant(this.deps.db, tenantId, async (tx) => (await tx.query(`SELECT action, rfq_id, message_id, params FROM aqeel_card WHERE id = $1 AND user_id = $2`, [cardId, userId])).rows[0] as { action: CardAction; rfq_id: string | null; message_id: string | null; params: Record<string, any> } | undefined);
    if (!row) return { ok: false, status: 404, message: 'That card could not be found.', code: 'not_found' };
    if (!WHATSAPP_CARD_ACTIONS.includes(row.action)) return { ok: false, status: 403, message: 'Sending stays in MARSA Spot.', code: 'not_on_whatsapp' };
    const p = row.params ?? {};
    const body: Record<string, unknown> = row.action === 'create_rfq' ? (createBody ?? {}) : row.action === 'pass_on' ? { toUserId: p.toUserId } : row.action === 'extend' ? { hours: p.hours }
      : row.action === 'outcome' ? { outcome: p.outcome, ...(typeof p.reason_code === 'string' && p.reason_code ? { reason_code: p.reason_code } : {}) } : row.action === 'change_choice' ? { key: p.key, value: p.value } : {};
    const user = { id: s.id, role: s.role, alsoCoordinator: s.alsoCoordinator };
    const lang = s.language;
    // the SAME check the app's card interceptor makes before the route runs (via-aqeel.interceptor.ts): pending, in time, the same facts and body; used up here (one use)
    const claim = await withTenant(this.deps.db, tenantId, (tx) => claimCard(tx, user, cardId, { action: row.action, rfqId: row.rfq_id ?? undefined, messageId: row.message_id ?? undefined, body }, { now, lang }));
    if (claim.kind === 'none') return { ok: false, status: 409, message: 'This card can no longer be used.', code: 'card_used' };
    if (claim.kind === 'refused') return { ok: false, status: 409, message: claim.message, code: claim.code };
    markVia('aqeel');
    await withTenant(this.deps.db, tenantId, (tx) => audit(tx, { actor: `user:${s.id}`, action: 'whatsapp.pressed', entity: 'aqeel_card', entityId: cardId, data: { via: `aqeel:${cardId}`, channel: 'whatsapp', action: row.action } }));
    const req = this.request(s, `/whatsapp/press/${cardId}`, body, { [CARD_HEADER]: cardId });
    const done = (status: number, code: string | null) => withTenant(this.deps.db, tenantId, (tx) => finishCard(tx, user, cardId, status, code));
    try {
      const id = row.rfq_id ?? '';
      const value = row.action === 'claim' ? await this.get(RfqsController).claim(req, id)
        : row.action === 'pass_on' ? await this.get(RfqsController).passOn(req, id, body)
        : row.action === 'extend' ? await this.get(SourcingController).extend(req, id, body)
        : row.action === 'outcome' ? await this.get(OutcomeController).record(req, id, body)
        : row.action === 'create_rfq' ? await this.get(RfqsController).create(req, body)
        : await this.get(ChoicesController).change(req, body);
      await done(200, null);
      return { ok: true, status: 200, message: 'Done.', code: null, value };
    } catch (e) {
      const r = said(e);
      await done(r.status, r.code);
      return r;
    }
  }

  /** A Manager's Approve or Decline pressed on WhatsApp: the approvals route's own handlers, as the Manager. Refused unless the Owner allows prices on WhatsApp NOW. */
  async approval(tenantId: string, userId: string, requestId: string, decision: 'approve' | 'decline', reason: string | null): Promise<PressResult> {
    return withVia(() => this.approvalIn(tenantId, userId, requestId, decision, reason));
  }
  private async approvalIn(tenantId: string, userId: string, requestId: string, decision: 'approve' | 'decline', reason: string | null): Promise<PressResult> {
    const s = await this.session(tenantId, userId);
    if (!s) return { ok: false, status: 403, message: 'You cannot do that now.', code: 'not_active' };
    const r = await withTenant(this.deps.db, tenantId, async (tx) => ({
      prices: (await tx.query(`SELECT whatsapp_prices_enabled FROM company_setting`)).rows[0]?.whatsapp_prices_enabled === true,
      rfqId: (await tx.query(`SELECT rfq_id FROM approval_request WHERE id = $1`, [requestId])).rows[0]?.rfq_id as string | undefined,
    }));
    if (!r.prices) return { ok: false, status: 409, message: 'The request is decided in MARSA Spot.', code: 'prices_off' };
    if (!r.rfqId) return { ok: false, status: 404, message: 'That request could not be found.', code: 'not_found' };
    await withTenant(this.deps.db, tenantId, (tx) => audit(tx, { actor: `user:${s.id}`, action: 'whatsapp.pressed', entity: 'approval_request', entityId: requestId, data: { channel: 'whatsapp', decision } }));
    const c = this.get(ApprovalsController);
    try {
      const value = decision === 'approve' ? await c.approve(this.request(s, `/rfqs/${r.rfqId}/approvals/${requestId}/approve`, {}), r.rfqId, requestId, {})
        : await c.decline(this.request(s, `/rfqs/${r.rfqId}/approvals/${requestId}/decline`, { reason }), r.rfqId, requestId, { reason: reason ?? '' });
      return { ok: true, status: 200, message: decision === 'approve' ? 'Approved.' : 'Declined.', code: null, value };
    } catch (e) { return said(e); }
  }
}
