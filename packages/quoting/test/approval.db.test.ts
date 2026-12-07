import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryObjectStore } from '@spot/storage';
import type { Tx } from '@spot/db';
import { remindApprovals } from '@spot/intake/service';
import { addPlaces, appDb, cleanup, mkRfq, NOW, withTenant, workWeek, world, type World } from '../../sourcing/test/service-kit.ts';
import { draftQuotation, reviseQuotation, withdrawQuotation } from '../src/service/index.ts';
import { approvalState, askApprovalAgain, commercialHash, decideApproval, draftApproval, ensureApprovals, reconcileApprovals, requestApproval, withdrawApproval } from '../src/approval/index.ts';
import { draftView, prepareSend } from '../src/send/index.ts';

// The approval engine (docs/plans/ROLES.md section 7): when it asks, what it blocks, who decides, what cancels it, the one reminder. Nothing here sends: prepareSend only ever claims.
const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => { await cleanup(worlds); });
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const store = new MemoryObjectStore();
const render = async () => new TextEncoder().encode('%PDF-1.4 test pdf');
const deps = { store, render, now: NOW };
const input = { validUntil: '2099-12-31', marginPct: 12, language: 'en' as const, showRouting: false };

async function chosen(tx: Tx, rfqId: string, price = 1000): Promise<string> {
  const id = (await tx.query(
    `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
     VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzalcoatl Shipping Partner'], 'USD', $2, true, true, '2027-02-01', 20, 'direct') RETURNING id`, [rfqId, price])).rows[0].id as string;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfqId, id]);
  return id;
}
const person = async (tx: Tx, role: 'manager' | 'coordinator' | 'owner' | 'admin', name: string): Promise<string> =>
  (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [`${name.toLowerCase()}-${randomUUID().slice(0, 6)}@x.test`, name, role, `${name.toLowerCase()}${randomUUID().slice(0, 4)}`])).rows[0].id as string;

/** A company with Managers on, Sara (the world's coordinator) managed by Mina, the Owner's markup policy and a minimum of 10%. */
async function managed(policy: 'none' | 'below_minimum' | 'always' = 'below_minimum') {
  const w = await world(worlds);
  const mina = await as(w, async (tx) => {
    const m = await person(tx, 'manager', 'Mina');
    await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [w.user, m]);
    await tx.query(`UPDATE company_setting SET managers_enabled = true, approval_markup_policy = $1, min_margin_pct = '{"FCL": 10}'`, [policy]);
    return m;
  });
  return { w, mina };
}
const requests = (tx: Tx, rfqId: string) => tx.query(`SELECT kind, status, cancelled_why, terms_hash, manager_id, decision_reason, subject_id FROM approval_request WHERE rfq_id = $1 ORDER BY requested_at, status, kind`, [rfqId]).then((r) => r.rows);
/** Presses "Send" as far as the checks go: the claim is never reached here (no mailbox), so nothing can be sent; what matters is whether the approval check stopped it. */
async function trySend(tx: Tx, w: World, rfqId: string, messageId: string) {
  await tx.query(`UPDATE rfq SET customer_email_confirmed_at = coalesce(customer_email_confirmed_at, now()) WHERE id = $1`, [rfqId]);   // the customer address check comes first and is not what these tests are about
  const v = await draftView(tx, rfqId, messageId, NOW);
  return prepareSend(tx, { rfqId, messageId, userId: w.user, contentHash: v!.hash, now: NOW });
}
const stoppedByApproval = (p: Awaited<ReturnType<typeof trySend>>) => p.kind === 'refused' && p.code === 'waiting_for_approval';

describe('approval is asked only when Managers is on AND the coordinator has a manager', () => {
  it('Managers off: a markup below the minimum is a warning only, the draft goes on, no request, the send is not stopped', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const m = await person(tx, 'manager', 'Mina');
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [w.user, m]);   // a manager is assigned, but the switch is off
      await tx.query(`UPDATE company_setting SET approval_markup_policy = 'always', min_margin_pct = '{"FCL": 10}'`);
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 5 }, deps);
      expect(made.warnings.join()).toMatch(/below/);
      expect(made.approval.needs).toEqual([]);
      expect(await requests(tx, rfq.id)).toEqual([]);
      expect((await draftView(tx, rfq.id, made.messageId, NOW))!.approval).toEqual({ blocked: false, code: null, waitingFor: null, needs: [] });
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, made.messageId))).toBe(false);
    });
  });

  it('Managers on but the coordinator has none: the same, today\'s rules (and credit beyond the allowance is still refused)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET managers_enabled = true, approval_markup_policy = 'always', min_margin_pct = '{"FCL": 10}', payment_terms_enabled = true, payment_terms_max_days = 30`);
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 5, terms: null }, deps);
      expect(await requests(tx, rfq.id)).toEqual([]);
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, made.messageId))).toBe(false);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'credit', days: 60 } }, deps)).rejects.toThrow(/More days than this customer may have/);
    });
  });
});

describe('markup: the Owner\'s policy', () => {
  it('below_minimum: asks only below the minimum; the draft is prepared, the manager is alerted, the send is blocked with the manager\'s name', async () => {
    const { w, mina } = await managed('below_minimum');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const ok = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 10 }, deps);   // exactly at the minimum
      expect(ok.approval.needs).toEqual([]);
      const low = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 6 }, deps);
      expect(low.quotation.hasPdf).toBe(true);
      expect(low.approval.needs).toMatchObject([{ kind: 'markup', code: 'markup_below_minimum', status: 'pending', text: 'markup 6% is below the company minimum 10%' }]);
      expect(low.approval.blocked).toBe(true); expect(low.approval.waitingFor).toBe('Mina');
      const [req] = await requests(tx, rfq.id);
      expect(req).toMatchObject({ kind: 'markup', status: 'pending', manager_id: mina });
      const alert = (await tx.query(`SELECT user_id, kind, text, rfq_id FROM alert WHERE kind = 'approval_needed'`)).rows;
      expect(alert).toEqual([{ user_id: mina, kind: 'approval_needed', rfq_id: rfq.id, text: `${(await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [rfq.id])).rows[0].reference} needs your approval: markup.` }]);
      const dv = await draftView(tx, rfq.id, low.messageId, NOW);
      expect(dv!.approval).toMatchObject({ blocked: true, code: 'waiting_for_approval', waitingFor: 'Mina' });
      const sent = await trySend(tx, w, rfq.id, low.messageId);
      expect(sent).toMatchObject({ kind: 'refused', status: 409, code: 'waiting_for_approval', message: 'Waiting for approval by {name}.', params: { name: 'Mina' } });
      expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [low.messageId])).rows[0].status).toBe('draft');   // never claimed, never sent
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind LIKE 'approval.%'`, [rfq.id])).rows.map((r) => r.kind)).toEqual(['approval.requested']);
      expect((await tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'approval.%'`)).rows.map((r) => r.action)).toEqual(['approval.requested']);
    });
  });

  it('none never asks; always asks for every quotation', async () => {
    const a = await managed('none');
    await as(a.w, async (tx) => { const rfq = await mkRfq(tx, a.w, 'FCL'); await chosen(tx, rfq.id); expect((await draftQuotation(tx, actor(a.w), rfq.id, { ...input, marginPct: 1 }, deps)).approval.needs).toEqual([]); });
    const b = await managed('always');
    await as(b.w, async (tx) => {
      const rfq = await mkRfq(tx, b.w, 'FCL'); await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(b.w), rfq.id, { ...input, marginPct: 40 }, deps);
      expect(made.approval.needs).toMatchObject([{ kind: 'markup', code: 'markup_always', status: 'pending' }]);
      expect(stoppedByApproval(await trySend(tx, b.w, rfq.id, made.messageId))).toBe(true);
    });
  });
});

describe('credit terms: within the allowance nothing; beyond it approval instead of the refusal', () => {
  it('asks only beyond the customer\'s allowance (the company maximum when the customer has none); a markup request and a credit request share one hash and BOTH are needed', async () => {
    const { w, mina } = await managed('below_minimum');
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET payment_terms_enabled = true, payment_terms_standard_days = '{15,30,60}', payment_terms_max_days = 30`);
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      expect((await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'credit', days: 30 } }, deps)).approval.needs).toEqual([]);   // within
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'credit', days: 45 } }, deps)).rejects.toThrow(/standard payment terms/);   // not in the company's list: still refused
      const both = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 4, terms: { kind: 'credit', days: 60 } }, deps);
      expect(both.approval.needs.map((n) => [n.kind, n.status])).toEqual([['markup', 'pending'], ['credit', 'pending']]);
      const rows = (await requests(tx, rfq.id)).filter((r) => r.status === 'pending');
      expect(rows.map((r) => r.kind).sort()).toEqual(['credit', 'markup']);
      expect(new Set(rows.map((r) => String(r.terms_hash).trim())).size).toBe(1);
      // one approved is not enough
      const [markup] = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1 AND kind = 'markup' AND status = 'pending'`, [rfq.id])).rows;
      expect((await decideApproval(tx, { rfqId: rfq.id, requestId: markup.id, userId: mina, decision: 'approve', now: NOW })).kind).toBe('approved');
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, both.messageId))).toBe(true);
      const [credit] = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1 AND kind = 'credit' AND status = 'pending'`, [rfq.id])).rows;
      await decideApproval(tx, { rfqId: rfq.id, requestId: credit.id, userId: mina, decision: 'approve', reason: 'Fine for this customer.', now: NOW });
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, both.messageId))).toBe(false);
      expect((await draftApproval(tx, both.messageId))!.blocked).toBe(false);
    });
  });
});

describe('who decides, and what a decision may be', () => {
  it('only the manager the request is addressed to; not the coordinator, not another manager, not on their own work; a decline needs 10 to 500 characters', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const other = await person(tx, 'manager', 'Mario'), owner = await person(tx, 'owner', 'Olivia'), admin = await person(tx, 'admin', 'Ada');
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const id = (await requests(tx, rfq.id))[0]!; const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id;
      const tryAs = (userId: string, decision: 'approve' | 'decline' = 'approve', reason?: string) => decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId, decision, reason, now: NOW });
      for (const who of [w.user, other, owner, admin]) expect(await tryAs(who), String(who)).toMatchObject({ kind: 'refused' });
      expect(await tryAs(w.user)).toMatchObject({ code: 'own_work', status: 403 });
      expect(await tryAs(other)).toMatchObject({ code: 'not_your_approval', status: 403 });
      // a decline needs a reason of 10 to 500 characters; an approval may carry a note
      expect(await tryAs(mina, 'decline')).toMatchObject({ kind: 'refused', code: 'reason_needed', status: 400 });
      expect(await tryAs(mina, 'decline', 'too short')).toMatchObject({ code: 'reason_needed' });
      expect(await tryAs(mina, 'decline', 'x'.repeat(501))).toMatchObject({ code: 'reason_needed' });
      expect(await tryAs(mina, 'approve', 'x'.repeat(501))).toMatchObject({ code: 'note_too_long' });
      expect((await requests(tx, rfq.id))[0]!.status).toBe('pending');
      expect(id.status).toBe('pending');
      // the manager's own work: an RFQ the manager created is theirs, so they cannot approve it
      await tx.query(`UPDATE rfq SET created_by_id = $2 WHERE id = $1`, [rfq.id, mina]);
      expect(await tryAs(mina)).toMatchObject({ code: 'own_work' });
      await tx.query(`UPDATE rfq SET created_by_id = NULL WHERE id = $1`, [rfq.id]);
      expect(await tryAs(mina, 'decline', 'The markup is too thin for this lane.')).toMatchObject({ kind: 'declined' });
      expect(await tryAs(mina)).toMatchObject({ code: 'not_pending', status: 409 });   // decided once
      const row = (await requests(tx, rfq.id))[0]!;
      expect(row).toMatchObject({ status: 'declined', decision_reason: 'The markup is too thin for this lane.' });
      const kinds = (await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind LIKE 'approval.%' ORDER BY id`, [rfq.id])).rows.map((r) => r.kind);
      expect(kinds).toEqual(['approval.requested', 'approval.declined']);
      expect((await tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'approval.%' ORDER BY id`)).rows.map((r) => r.action)).toEqual(['approval.requested', 'approval.declined']);
      expect((await tx.query(`SELECT user_id, text FROM alert WHERE kind = 'approval_decided'`)).rows).toMatchObject([{ user_id: w.user }]);
    });
  });

  it('a declined quotation stays blocked as it is and is not asked again; changing the terms asks again; approving lets the person press Send (it never sends)', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const first = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id;
      await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'decline', reason: 'Please go to fourteen percent.', now: NOW });
      expect(await draftApproval(tx, first.messageId)).toMatchObject({ blocked: true, code: 'approval_declined' });
      expect(await trySend(tx, w, rfq.id, first.messageId)).toMatchObject({ kind: 'refused', code: 'waiting_for_approval', message: expect.stringMatching(/declined/) });
      expect((await ensureApprovals(tx, { quoteId: first.quotation.id, actor: actor(w), now: NOW })).requested).toBe(0);   // asking again with the same terms changes nothing
      const second = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 14 }, deps);   // changed terms: a new hash and a new request
      const rows = await requests(tx, rfq.id);
      expect(rows.map((r) => r.status)).toEqual(['declined', 'pending']);
      const rid2 = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1 AND status = 'pending'`, [rfq.id])).rows[0].id;
      await decideApproval(tx, { rfqId: rfq.id, requestId: rid2, userId: mina, decision: 'approve', reason: 'Good.', now: NOW });
      const sent = await trySend(tx, w, rfq.id, second.messageId);
      expect(stoppedByApproval(sent)).toBe(false);
      expect(sent).toMatchObject({ kind: 'refused', code: 'no_mailbox' });   // past the approval check, stopped by the next one (no mailbox in this test): approval alone sends nothing
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status IN ('sent', 'sending')`)).rows[0].n).toBe(0);
    });
  });
});

describe('the approval is tied to the commercial terms', () => {
  it('any change cancels it: a new version, a withdrawn quotation, and a change made in the database behind the app\'s back', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const a = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1 AND status = 'pending'`, [rfq.id])).rows[0].id;
      await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'approve', now: NOW });
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, a.messageId))).toBe(false);
      // changed behind the app's back: the hash is computed again at send, so the old approval no longer counts, a new request is made, and the send stops
      await tx.query(`UPDATE customer_quote SET sell_amount = sell_amount + 1 WHERE id = $1`, [a.quotation.id]);
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, a.messageId))).toBe(true);
      expect((await requests(tx, rfq.id)).map((r) => [r.status, r.cancelled_why])).toEqual([['cancelled', 'terms changed'], ['pending', null]]);
      // a new version cancels the pending one
      const b = await reviseQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 13 }, deps).catch(() => null) ?? await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 13 }, deps);
      expect((await requests(tx, rfq.id)).map((r) => `${r.status}:${r.cancelled_why}`).sort()).toEqual(['cancelled:quotation replaced', 'cancelled:terms changed', 'pending:null']);
      // withdrawn: its request is cancelled
      await withdrawQuotation(tx, actor(w), rfq.id);
      expect((await requests(tx, rfq.id)).filter((r) => r.status === 'pending')).toEqual([]);
      expect(b.quotation.version).toBe(2);
    });
  });

  it('decide refuses when the terms changed after the request ("read again"), and cancels it', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const a = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id;
      await tx.query(`UPDATE customer_quote SET valid_until = valid_until - 1 WHERE id = $1`, [a.quotation.id]);
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'approve', now: NOW })).toMatchObject({ kind: 'refused', status: 409, code: 'terms_changed' });
      expect((await requests(tx, rfq.id))[0]).toMatchObject({ status: 'cancelled', cancelled_why: 'terms changed' });
    });
  });

  it('the hash is stable for the same terms and changes with each field', () => {
    const base = { optionId: 'o', cost: '1000.00', currency: 'USD', markupPct: '12.00', sell: 1120, paymentTerms: null, validUntil: '2026-11-19', partnerQuoteIds: ['b', 'a'] };
    expect(commercialHash(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(commercialHash({ ...base, cost: 1000, markupPct: 12, partnerQuoteIds: ['a', 'b'] })).toBe(commercialHash(base));
    for (const change of [{ optionId: 'p' }, { cost: 1001 }, { currency: 'EUR' }, { markupPct: 12.5 }, { sell: 1121 }, { paymentTerms: { kind: 'advance' } }, { validUntil: '2026-11-20' }, { partnerQuoteIds: ['a'] }]) expect(commercialHash({ ...base, ...change }), JSON.stringify(change)).not.toBe(commercialHash(base));
    expect(commercialHash({ ...base, paymentTerms: { kind: 'credit', days: 30 } })).not.toBe(commercialHash({ ...base, paymentTerms: { kind: 'credit', days: 45 } }));
  });
});

describe('the manager, the switch and the RFQ move: what happens to a pending request (ROLES.md 7.7)', () => {
  async function pending() {
    const s = await managed('always');
    const rfq = await as(s.w, async (tx) => { const r = await mkRfq(tx, s.w, 'FCL'); await chosen(tx, r.id); await draftQuotation(tx, actor(s.w), r.id, input, deps); return r; });
    return { ...s, rfq };
  }
  it('Managers switched off: cancelled; the coordinator proceeds under the no-manager rules and the send is not stopped', async () => {
    const { w, rfq } = await pending();
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET managers_enabled = false`);
      expect(await reconcileApprovals(tx, { actor: 'user:admin', now: NOW })).toMatchObject({ cancelled: 1 });
      expect((await requests(tx, rfq.id))[0]).toMatchObject({ status: 'cancelled', cancelled_why: 'managers switched off' });
      const m = (await tx.query(`SELECT message_id FROM customer_quote WHERE rfq_id = $1`, [rfq.id])).rows[0].message_id;
      expect(stoppedByApproval(await trySend(tx, w, rfq.id, m))).toBe(false);
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind = 'approval.cancelled'`, [rfq.id])).rowCount).toBe(1);
    });
  });
  it('the manager removed: cancelled; changed: moved to the new manager with one new alert (the old request keeps its history)', async () => {
    const { w, rfq, mina } = await pending();
    await as(w, async (tx) => {
      const mario = await person(tx, 'manager', 'Mario');
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [w.user, mario]);
      expect(await reconcileApprovals(tx, { actor: 'user:admin', now: NOW })).toMatchObject({ moved: 1, cancelled: 0 });
      expect((await requests(tx, rfq.id))[0]).toMatchObject({ status: 'pending', manager_id: mario });
      expect((await tx.query(`SELECT user_id FROM alert WHERE kind = 'approval_needed' ORDER BY created_at`)).rows.map((r) => r.user_id)).toEqual([mina, mario]);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id;
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'approve', now: NOW })).toMatchObject({ code: 'not_your_approval' });   // the old manager can no longer decide
      await tx.query(`UPDATE app_user SET manager_id = NULL WHERE id = $1`, [w.user]);
      expect(await reconcileApprovals(tx, { actor: 'user:admin', now: NOW })).toMatchObject({ cancelled: 1 });
      expect((await requests(tx, rfq.id))[0]).toMatchObject({ status: 'cancelled', cancelled_why: 'manager removed' });
    });
  });
  it('passed on to a coordinator with another manager: cancelled and asked again of the new manager', async () => {
    const { w, rfq, mina } = await pending();
    await as(w, async (tx) => {
      const omar = await person(tx, 'coordinator', 'Omar'), mario = await person(tx, 'manager', 'Mario');
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [omar, mario]);
      await tx.query(`UPDATE rfq SET assignee_id = $2, passed_from_id = $3 WHERE id = $1`, [rfq.id, omar, w.user]);
      expect(await reconcileApprovals(tx, { actor: 'user:sara', now: NOW })).toMatchObject({ cancelled: 1, asked: 1 });
      const rows = await requests(tx, rfq.id);
      expect(rows.map((r) => [r.status, r.cancelled_why, r.manager_id])).toEqual([['cancelled', 'passed on', mina], ['pending', null, mario]]);
    });
  });
  it('the RFQ went to unassigned (a deactivated coordinator): cancelled', async () => {
    const { w, rfq } = await pending();
    await as(w, async (tx) => {
      await tx.query(`UPDATE rfq SET assignee_id = NULL WHERE id = $1`, [rfq.id]);
      expect(await reconcileApprovals(tx, { now: NOW })).toMatchObject({ cancelled: 1 });
      expect((await requests(tx, rfq.id))[0]!.cancelled_why).toBe('rfq unassigned');
    });
  });
});

describe('approval_withdrawn: the coordinator is told when a pending request they wait on no longer stands, never for their own click', () => {
  async function pending() {
    const s = await managed('always');
    const made = await as(s.w, async (tx) => { const r = await mkRfq(tx, s.w, 'FCL'); await chosen(tx, r.id); const m = await draftQuotation(tx, actor(s.w), r.id, input, deps); return { rfq: r, made: m }; });
    return { ...s, ...made };
  }
  const told = (tx: Tx) => tx.query(`SELECT user_id, text FROM alert WHERE kind = 'approval_withdrawn' ORDER BY created_at`).then((r) => r.rows as Array<{ user_id: string; text: string }>);
  it('Managers switched off, the manager removed (or deactivated): the holder is told once, with the reason in fixed words', async () => {
    const { w, rfq } = await pending();
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET managers_enabled = false`);
      await reconcileApprovals(tx, { actor: 'user:admin', now: NOW });
      expect(await told(tx)).toEqual([{ user_id: w.user, text: `${rfq.reference}: the approval request no longer stands: Managers were switched off.` }]);
    });
    const b = await pending();
    await as(b.w, async (tx) => {
      await tx.query(`UPDATE app_user SET manager_id = NULL WHERE id = $1`, [b.w.user]);
      await reconcileApprovals(tx, { actor: 'user:admin', now: NOW });
      await reconcileApprovals(tx, { actor: 'user:admin', now: NOW });   // run again: nothing left to cancel, no second alert
      expect(await told(tx)).toEqual([{ user_id: b.w.user, text: `${b.rfq.reference}: the approval request no longer stands: your manager was removed.` }]);
    });
  });
  it('passed on: the NEW holder is told (and asked again of their manager); the earlier holder is not', async () => {
    const { w, rfq } = await pending();
    await as(w, async (tx) => {
      const omar = await person(tx, 'coordinator', 'Omar'), mario = await person(tx, 'manager', 'Mario');
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [omar, mario]);
      await tx.query(`UPDATE rfq SET assignee_id = $2, passed_from_id = $3 WHERE id = $1`, [rfq.id, omar, w.user]);
      await reconcileApprovals(tx, { actor: 'user:admin', now: NOW });
      expect((await told(tx)).map((a) => a.user_id)).toEqual([omar]);
    });
  });
  it('an RFQ nobody holds: nobody is told', async () => {
    const { w, rfq } = await pending();
    await as(w, async (tx) => { await tx.query(`UPDATE rfq SET assignee_id = NULL WHERE id = $1`, [rfq.id]); await reconcileApprovals(tx, { now: NOW }); expect(await told(tx)).toEqual([]); });
  });
  it('the manager finding the terms changed tells the holder; the holder\'s own change of terms, own withdrawal, and an approved request cancelled do not', async () => {
    const own = await pending();
    await as(own.w, async (tx) => {
      await reviseQuotation(tx, actor(own.w), own.rfq.id, { ...input, marginPct: 13 }, deps).catch(() => null);
      await withdrawQuotation(tx, actor(own.w), own.rfq.id);
      expect(await told(tx)).toEqual([]);
    });
    const w2 = await pending();
    await as(w2.w, async (tx) => {
      await withdrawApproval(tx, { rfqId: w2.rfq.id, requestId: (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [w2.rfq.id])).rows[0].id, userId: w2.w.user, now: NOW });
      expect(await told(tx)).toEqual([]);   // their own click
    });
    const m = await pending();
    await as(m.w, async (tx) => {
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [m.rfq.id])).rows[0].id;
      await tx.query(`UPDATE customer_quote SET valid_until = valid_until - 1 WHERE id = $1`, [m.made.quotation.id]);
      expect(await decideApproval(tx, { rfqId: m.rfq.id, requestId: rid, userId: m.mina, decision: 'approve', now: NOW })).toMatchObject({ code: 'terms_changed' });
      expect(await told(tx)).toEqual([{ user_id: m.w.user, text: `${m.rfq.reference}: the approval request no longer stands: the terms changed.` }]);
      expect((await tx.query(`SELECT 1 FROM alert WHERE kind = 'approval_withdrawn' AND user_id = $1`, [m.mina])).rowCount).toBe(0);   // never the manager
    });
  });
});

describe('the one reminder, in working hours only', () => {
  it('after approval_wait_hours of WORKING time, once; none outside working time, none after approval; nothing is approved or declined by waiting', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      await workWeek(tx);   // Sunday to Thursday, 08:00 to 17:00 in Qatar (05:00 to 14:00 UTC)
      await tx.query(`UPDATE company_setting SET approval_wait_hours = 4`);
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const at = new Date('2026-11-15T05:30:00Z');   // a Sunday, 08:30 in Doha
      await draftQuotation(tx, actor(w), rfq.id, input, { ...deps, now: at });
      await tx.query(`UPDATE approval_request SET requested_at = $2 WHERE rfq_id = $1`, [rfq.id, at]);
      expect(await remindApprovals(tx, new Date('2026-11-15T08:00:00Z'))).toBe(0);   // 2.5 working hours
      expect(await remindApprovals(tx, new Date('2026-11-15T09:29:00Z'))).toBe(0);   // 3 h 59 min
      expect(await remindApprovals(tx, new Date('2026-11-15T14:30:00Z'))).toBe(0);   // enough time has passed (4 working hours are gone by 12:30) but 17:30 in Doha is out of working time: no
      expect(await remindApprovals(tx, new Date('2026-11-15T09:31:00Z'))).toBe(1);
      expect(await remindApprovals(tx, new Date('2026-11-15T09:32:00Z'))).toBe(0);   // never twice
      expect(await remindApprovals(tx, new Date('2026-11-16T07:00:00Z'))).toBe(0);
      const alerts = (await tx.query(`SELECT user_id, kind, text FROM alert WHERE kind = 'approval_reminder'`)).rows;
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({ user_id: mina });
      expect(alerts[0].text).toMatch(/has waited 4 working hours for your approval\.$/);
      expect((await requests(tx, rfq.id))[0]!.status).toBe('pending');   // no auto-approve, no auto-decline
      expect((await tx.query(`SELECT automatic FROM timeline_event WHERE kind = 'approval.reminded'`)).rows).toEqual([{ automatic: true }]);
    });
  });
  it('a Friday is not working time: no reminder', async () => {
    const { w } = await managed('always');
    await as(w, async (tx) => {
      await workWeek(tx);
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      await draftQuotation(tx, actor(w), rfq.id, input, deps);
      await tx.query(`UPDATE approval_request SET requested_at = '2026-11-12T05:00:00Z' WHERE rfq_id = $1`, [rfq.id]);
      expect(await remindApprovals(tx, new Date('2026-11-13T08:00:00Z'))).toBe(0);   // Friday 11:00 in Doha
    });
  });
});

describe('the coordinator withdraws a pending request; the manager can only decide', () => {
  it('only the coordinator who holds the RFQ withdraws their pending request; the quotation stays a draft; a Send does not ask again; the manager is told; the history says so', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      const other = await person(tx, 'coordinator', 'Omar');
      // nobody else: not the manager, not another coordinator
      expect(await withdrawApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina })).toMatchObject({ kind: 'refused', status: 403, code: 'not_yours_to_withdraw' });
      expect(await withdrawApproval(tx, { rfqId: rfq.id, requestId: rid, userId: other })).toMatchObject({ kind: 'refused', status: 403 });
      expect(await withdrawApproval(tx, { rfqId: rfq.id, requestId: randomUUID(), userId: w.user })).toEqual({ kind: 'not_found' });
      expect((await requests(tx, rfq.id))[0]!.status).toBe('pending');
      // the coordinator does
      expect(await withdrawApproval(tx, { rfqId: rfq.id, requestId: rid, userId: w.user, now: NOW })).toMatchObject({ kind: 'withdrawn', id: rid });
      expect(await requests(tx, rfq.id)).toMatchObject([{ status: 'cancelled', cancelled_why: 'withdrawn' }]);
      expect(await withdrawApproval(tx, { rfqId: rfq.id, requestId: rid, userId: w.user })).toMatchObject({ kind: 'refused', status: 409, code: 'not_pending' });
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'approve', now: NOW })).toMatchObject({ kind: 'refused', code: 'not_pending' });
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [made.quotation.id])).rows[0].status).toBe('draft');   // still a draft, nothing sent
      // pressing Send does not ask again behind the coordinator's back: the draft says the manager has not been asked
      expect(await draftApproval(tx, made.messageId)).toMatchObject({ blocked: true, code: 'approval_not_asked' });
      expect(await trySend(tx, w, rfq.id, made.messageId)).toMatchObject({ kind: 'refused', code: 'waiting_for_approval' });
      expect((await requests(tx, rfq.id)).map((r) => r.status)).toEqual(['cancelled']);
      expect((await ensureApprovals(tx, { quoteId: made.quotation.id, actor: actor(w), now: NOW })).requested).toBe(0);
      // the history: timeline, audit (a business event), one alert to the manager
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind LIKE 'approval.%' ORDER BY id`, [rfq.id])).rows.map((r) => r.kind)).toEqual(['approval.requested', 'approval.withdrawn']);
      expect((await tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'approval.%' ORDER BY id`)).rows.map((r) => r.action)).toEqual(['approval.requested', 'approval.withdrawn']);
      expect((await tx.query(`SELECT user_id, text FROM alert WHERE kind = 'approval_withdrawn'`)).rows).toEqual([]);   // quiet: a withdrawn request no longer waits on the manager
      // asking on purpose asks again, with no note
      expect((await askApprovalAgain(tx, { quoteId: made.quotation.id, actor: actor(w), now: NOW })).requested).toBe(1);
      expect((await requests(tx, rfq.id)).map((r) => r.status).sort()).toEqual(['cancelled', 'pending']);
    });
  });

  it('there is nothing a manager can call to end a request but a decision (no cancel or withdraw by anyone but the coordinator)', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      // the manager's one door: decideApproval. A manager who tries the coordinator's door is refused, whatever they are.
      expect(await withdrawApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina })).toMatchObject({ kind: 'refused', code: 'not_yours_to_withdraw' });
      expect((await requests(tx, rfq.id))[0]!.status).toBe('pending');
      const engine = await import('../src/approval/index.ts');
      expect(Object.keys(engine).filter((k) => /cancel/i.test(k)).sort()).toEqual(['cancelForQuotation']);   // the quotation's own replace/withdraw, never a person's act on a request
    });
  });
});

describe('after a decline the coordinator may ask again, with a note, whether or not the terms changed', () => {
  it('a note of 10 to 500 characters is required; the new request carries it and points at the declined one, whose reason stays', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const first = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'decline', reason: 'Please go to fourteen percent.', now: NOW });
      // no note, a short one, a long one: refused, nothing asked
      for (const note of [undefined, '', '   ', 'too short', 'n'.repeat(501)]) await expect(askApprovalAgain(tx, { quoteId: first.quotation.id, actor: actor(w), note, now: NOW }), String(note)).rejects.toMatchObject({ code: 'invalid' });
      expect((await requests(tx, rfq.id)).map((r) => r.status)).toEqual(['declined']);
      // with a note, on the SAME terms
      const note = 'The customer is new; please look at it again.';
      expect((await askApprovalAgain(tx, { quoteId: first.quotation.id, actor: actor(w), note, now: new Date(NOW.getTime() + 60_000) })).requested).toBe(1);
      const rows = await requests(tx, rfq.id);
      expect(rows.map((r) => r.status).sort()).toEqual(['declined', 'pending']);
      expect(rows.find((r) => r.status === 'declined')).toMatchObject({ decision_reason: 'Please go to fourteen percent.' });   // the earlier reason is untouched
      const st = await approvalState(tx, rfq.id, mina);
      expect(st.requests.map((r) => r.status)).toEqual(['pending', 'declined']);
      expect(st.requests[0]!.snapshot).toMatchObject({ askNote: note, askedAgainOf: rid });
      expect(st.requests[1]).toMatchObject({ status: 'declined', reason: 'Please go to fourteen percent.' });
      expect(st.needs[0]).toMatchObject({ status: 'pending' }); expect(st.declined).toBe(false);
      expect(await draftApproval(tx, first.messageId)).toMatchObject({ blocked: true, code: 'waiting_for_approval' });
      // a Send alone never asks again after a decline (only the coordinator's note does)
      const again = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 14 }, deps);   // other terms: a new draft, asked as before with no note
      expect((await requests(tx, rfq.id)).map((r) => r.status).filter((x) => x === 'pending')).toHaveLength(1);
      expect(again.quotation.id).not.toBe(first.quotation.id);
      expect((await tx.query(`SELECT data->>'again' AS again FROM audit_entry WHERE action = 'approval.requested' ORDER BY id`)).rows.map((r) => r.again)).toEqual([null, 'true', null]);
      expect((await tx.query(`SELECT data->>'again' AS again FROM timeline_event WHERE kind = 'approval.requested' ORDER BY id`)).rows.map((r) => r.again)).toEqual([null, 'true', null]);
    });
  });

  it('after a decline the note is required when the terms changed on the same quotation too: a declined request on the quotation is enough', async () => {
    const { w, mina } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'decline', reason: 'Please go to fourteen percent.', now: NOW });
      await tx.query(`UPDATE customer_quote SET margin_pct = 14, sell_amount = round(cost_amount * 1.14, 2) WHERE id = $1`, [made.quotation.id]);   // the terms changed under the same draft: a new hash
      await expect(askApprovalAgain(tx, { quoteId: made.quotation.id, actor: actor(w), now: NOW })).rejects.toMatchObject({ code: 'invalid' });
      expect((await askApprovalAgain(tx, { quoteId: made.quotation.id, actor: actor(w), note: 'Raised to fourteen percent as you asked.', now: NOW })).requested).toBe(1);
      expect((await requests(tx, rfq.id)).map((r) => r.status).sort()).toEqual(['declined', 'pending']);
    });
  });
});

describe('the engine call for skipping the partner protection document (screens come later)', () => {
  it('asks the manager for kind protection_skip on a subject; no manager answers no_manager and writes nothing; decide works the same way', async () => {
    const { w, mina } = await managed('none');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const leg = randomUUID(), hash = 'a'.repeat(64);
      const r = await requestApproval(tx, { rfqId: rfq.id, kind: 'protection_skip', subjectId: leg, hash, snapshot: { partner: 'Seaway Lines', reason: 'urgent' }, actor: actor(w), now: NOW });
      expect(r.kind).toBe('requested');
      expect((await requestApproval(tx, { rfqId: rfq.id, kind: 'protection_skip', subjectId: leg, hash, snapshot: {}, actor: actor(w), now: NOW })).kind).toBe('kept');
      // a request stands while it is the booking leg's own current one (round 2.3, migration 0065): until the leg points at it, nobody can decide it
      expect((await approvalState(tx, rfq.id, mina)).requests).toMatchObject([{ kind: 'protection_skip', status: 'pending', canDecide: false }]);
      const partner = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), 'Seaway Lines', 'seaway lines', 'shipping_line', 'CN', ARRAY['r@seaway.test'], 'en', 'test') RETURNING id`)).rows[0].id as string;
      await tx.query(`INSERT INTO booking_leg (id, tenant_id, rfq_id, partner_id, skip_approval_id) VALUES ($1, app_current_tenant(), $2, $3, (SELECT id FROM approval_request WHERE rfq_id = $2))`, [leg, rfq.id, partner]);
      const st = await approvalState(tx, rfq.id, mina);
      expect(st.requests).toMatchObject([{ kind: 'protection_skip', status: 'pending', canDecide: true }]);
      const rid = (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows[0].id;
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: rid, userId: mina, decision: 'decline', reason: 'Send it to the partner first.', now: NOW })).toMatchObject({ kind: 'declined' });
      expect((await tx.query(`SELECT text FROM alert WHERE kind = 'approval_needed'`)).rows[0].text).toMatch(/needs your approval: skipping the protection document\.$/);
      // a coordinator with no manager: nothing is asked, nothing is written
      await tx.query(`UPDATE app_user SET manager_id = NULL WHERE id = $1`, [w.user]);
      const rfq2 = await mkRfq(tx, w, 'FCL');
      expect(await requestApproval(tx, { rfqId: rfq2.id, kind: 'protection_skip', subjectId: randomUUID(), hash, snapshot: {}, actor: actor(w), now: NOW })).toEqual({ kind: 'no_manager' });
      expect((await tx.query(`SELECT 1 FROM approval_request WHERE rfq_id = $1`, [rfq2.id])).rowCount).toBe(0);
    });
  });
  it('the table keeps history: the app role cannot delete a request', async () => {
    const { w } = await managed('always');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL'); await chosen(tx, rfq.id);
      await draftQuotation(tx, actor(w), rfq.id, input, deps);
      await expect(tx.query(`DELETE FROM approval_request`)).rejects.toThrow(/permission denied/);
    });
  });
});
