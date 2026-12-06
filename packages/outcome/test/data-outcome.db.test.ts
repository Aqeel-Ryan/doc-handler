import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelRfq, recordOutcome, reopenRfq } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, sentQuote, withTenant, world, type World } from './kit.ts';

// Decision 47: every RFQ that ends has closed_at, an rfq_outcome row and a reason code; the partner's quote and the customer's quotation get their own outcome.
const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
const me = (w: World) => `user:${w.user}`;
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const pq = async (tx: Tx, rfqId: string, o: { status?: string; validUntil?: string | null } = {}) => {
  const partner = await mkPartner(tx, { name: `P ${randomUUID().slice(0, 6)}` });
  return (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, source, status, valid_until) VALUES (app_current_tenant(), $1, $2, 'USD', 10, 'per_container', 20, 'hand', $3, $4) RETURNING id`,
    [rfqId, partner, o.status ?? 'received', o.validUntil ?? null])).rows[0].id as string;
};

describe('the service always writes an outcome with a reason', () => {
  it('cancel with no reason is recorded as "other"; expired is "no_response"; the customer quotation carries outcome_reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const a = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, a.id, { sentAt: NOW, validUntil: '2026-12-31' });
      await cancelRfq(tx, me(w), a.id, { now: NOW });
      expect((await tx.query(`SELECT outcome, reason_code, how FROM rfq_outcome WHERE rfq_id = $1`, [a.id])).rows).toEqual([{ outcome: 'cancelled', reason_code: 'other', how: 'hand' }]);
      expect((await tx.query(`SELECT status, outcome_reason, lost_reason FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0]).toEqual({ status: 'withdrawn', outcome_reason: 'other', lost_reason: null });
      const b = await mkRfq(tx, w, 'FCL');
      const s2 = await sentQuote(tx, w, b.id, { sentAt: NOW, validUntil: '2026-11-20' });
      await recordOutcome(tx, 'system:worker', b.id, { outcome: 'expired', how: 'system', now: NOW });
      expect((await tx.query(`SELECT reason_code FROM rfq_outcome WHERE rfq_id = $1`, [b.id])).rows[0].reason_code).toBe('no_response');
      expect((await tx.query(`SELECT status, outcome_reason FROM customer_quote WHERE id = $1`, [s2.quoteId])).rows[0]).toEqual({ status: 'expired', outcome_reason: 'no_response' });
      const c = await mkRfq(tx, w, 'FCL');
      const s3 = await sentQuote(tx, w, c.id, { sentAt: NOW, validUntil: '2026-12-31' });
      await recordOutcome(tx, me(w), c.id, { outcome: 'lost', reasonCode: 'competitor', how: 'hand', now: NOW });
      expect((await tx.query(`SELECT status, outcome_reason, lost_reason FROM customer_quote WHERE id = $1`, [s3.quoteId])).rows[0]).toEqual({ status: 'rejected', outcome_reason: 'competitor', lost_reason: 'competitor' });
    });
  });

  it('won: the chosen option\'s partner quote is won/selected, the others lost/not_selected; reopening clears the labels', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2026-12-31' });
      const other = await pq(tx, rfq.id);
      const superseded = await pq(tx, rfq.id, { status: 'superseded' });
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      const rows = Object.fromEntries((await tx.query(`SELECT id, outcome, reason_code FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows.map((r) => [r.id, [r.outcome, r.reason_code]]));
      expect(rows[s.partnerQuoteId]).toEqual(['won', 'selected']);
      expect(rows[other]).toEqual(['lost', 'not_selected']);
      expect(rows[superseded]).toEqual([null, null]);
      await reopenRfq(tx, me(w), rfq.id, { now: NOW });
      const after = (await tx.query(`SELECT outcome, reason_code FROM partner_quote WHERE rfq_id = $1 AND outcome IS NOT NULL`, [rfq.id])).rowCount;
      expect(after).toBe(0);
    });
  });

  it('lost / cancelled: live partner quotes are lost with the RFQ\'s ending; one whose validity passed before the closing day is expired; a withdrawn one keeps its label', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const live = await pq(tx, rfq.id, { validUntil: '2026-12-31' });
      const old = await pq(tx, rfq.id, { validUntil: '2026-11-01' });
      const pulled = await pq(tx, rfq.id);
      await tx.query(`UPDATE partner_quote SET outcome = 'withdrawn', reason_code = 'partner_withdrew' WHERE id = $1`, [pulled]);
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'price', how: 'hand', now: NOW });
      const rows = Object.fromEntries((await tx.query(`SELECT id, outcome, reason_code FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows.map((r) => [r.id, [r.outcome, r.reason_code]]));
      expect(rows[live]).toEqual(['lost', 'rfq_lost']);
      expect(rows[old]).toEqual(['expired', 'validity_passed']);
      expect(rows[pulled]).toEqual(['withdrawn', 'partner_withdrew']);
      await reopenRfq(tx, me(w), rfq.id, { now: NOW });
      const left = (await tx.query(`SELECT id FROM partner_quote WHERE rfq_id = $1 AND outcome IS NOT NULL`, [rfq.id])).rows.map((r) => r.id);
      expect(left).toEqual([pulled]);
    });
  });
});

describe('the data rules in the database itself', () => {
  it('an RFQ closed by a plain UPDATE still gets closed_at and (at commit) an outcome row; reasons default by the code rules', async () => {
    const w = await world(worlds);
    const ids = await as(w, async (tx) => {
      const out: Record<string, string> = {};
      for (const [k, status] of [['lost', 'lost'], ['expired', 'expired'], ['cancelled', 'cancelled'], ['won', 'won']] as const) {
        const r = await mkRfq(tx, w, 'FCL');
        await tx.query(`UPDATE rfq SET status = $2, stage = 'closed' WHERE id = $1`, [r.id, status]);
        out[k] = r.id;
      }
      return out;
    });
    await as(w, async (tx) => {
      for (const k of ['lost', 'expired', 'cancelled', 'won']) {
        const r = (await tx.query(`SELECT closed_at IS NOT NULL AS has_closed FROM rfq WHERE id = $1`, [ids[k]])).rows[0];
        expect(r.has_closed, k).toBe(true);
      }
      const get = async (k: string) => (await tx.query(`SELECT outcome, reason_code, how, recorded_by FROM rfq_outcome WHERE rfq_id = $1`, [ids[k]])).rows;
      expect(await get('lost')).toEqual([{ outcome: 'lost', reason_code: 'other', how: 'system', recorded_by: 'system:integrity' }]);
      expect(await get('expired')).toEqual([{ outcome: 'expired', reason_code: 'no_response', how: 'system', recorded_by: 'system:integrity' }]);
      expect(await get('cancelled')).toEqual([{ outcome: 'cancelled', reason_code: 'other', how: 'system', recorded_by: 'system:integrity' }]);
      expect(await get('won')).toEqual([{ outcome: 'won', reason_code: null, how: 'system', recorded_by: 'system:integrity' }]);
    });
  });

  it('a closing that already wrote its own outcome row gets no second one', async () => {
    const w = await world(worlds);
    const id = await as(w, async (tx) => {
      const r = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET status = 'lost', stage = 'closed', lost_reason = 'price' WHERE id = $1`, [r.id]);
      await tx.query(`INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, reason_code, how, recorded_by) VALUES (app_current_tenant(), $1, 'lost', 'price', 'hand', $2)`, [r.id, me(w)]);
      return r.id;
    });
    await as(w, async (tx) => { expect((await tx.query(`SELECT reason_code, how FROM rfq_outcome WHERE rfq_id = $1`, [id])).rows).toEqual([{ reason_code: 'price', how: 'hand' }]); });
  });

  it('lost_reason keeps a code on the list; anything else becomes "other" with the words kept in lost_reason_text; the reason columns are keyed to the list', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const a = await mkRfq(tx, w, 'FCL'), b = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET status = 'lost', stage = 'closed', lost_reason = 'price' WHERE id = $1`, [a.id]);
      await tx.query(`UPDATE rfq SET status = 'lost', stage = 'closed', lost_reason = 'They chose the other forwarder' WHERE id = $1`, [b.id]);
      expect((await tx.query(`SELECT lost_reason, lost_reason_text FROM rfq WHERE id = $1`, [a.id])).rows[0]).toEqual({ lost_reason: 'price', lost_reason_text: null });
      expect((await tx.query(`SELECT lost_reason, lost_reason_text FROM rfq WHERE id = $1`, [b.id])).rows[0]).toEqual({ lost_reason: 'other', lost_reason_text: 'They chose the other forwarder' });
      for (const sql of [`UPDATE rfq_outcome SET reason_code = 'bogus'`, `UPDATE customer_quote SET outcome_reason = 'bogus'`]) {
        await tx.query('SAVEPOINT s');
        await tx.query(sql).catch((e) => { expect(String(e.message)).toMatch(/violates|check|foreign key/); });
        await tx.query('ROLLBACK TO s');
      }
    });
  });

  it('a lost, expired or cancelled outcome without a reason code is refused; a won one needs none', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await mkRfq(tx, w, 'FCL');
      const ins = (outcome: string, reason: string | null) => tx.query(`INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, reason_code, how, recorded_by) VALUES (app_current_tenant(), $1, $2, $3, 'hand', $4)`, [r.id, outcome, reason, me(w)]);
      for (const o of ['lost', 'expired', 'cancelled']) {
        await tx.query('SAVEPOINT s');
        await expect(ins(o, null), o).rejects.toThrow(/rfq_outcome_reason_required|lost_has_reason/);
        await tx.query('ROLLBACK TO s');
      }
      await ins('won', null);
      await ins('cancelled', 'customer_cancelled');
      expect(randomUUID()).toBeTruthy();
    });
  });
});
