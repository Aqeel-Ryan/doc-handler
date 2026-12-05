import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { afterSalesTenant, MAX_CUSTOMER_REMINDERS, recordOutcome } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, H, mkRfq, NOW, sentQuote, withTenant, workWeek, world, type World } from './kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const at = (h: number) => new Date(NOW.getTime() + h * H);
const reminders = (tx: Tx, rfqId: string) => tx.query(`SELECT * FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_reminder' ORDER BY created_at, id`, [rfqId]).then((r) => r.rows);
const alerts = (tx: Tx, rfqId: string, kind: string) => tx.query(`SELECT text FROM alert WHERE rfq_id = $1 AND kind = $2`, [rfqId, kind]).then((r) => r.rows);

describe('after sales: expiry, reminders (drafts only)', () => {
  it('an expiring quotation is counted once when validity is within 2 days, and raises NO alert (nobody is waiting on the person)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2026-11-14' });
      expect((await afterSalesTenant(tx, at(1))).expiring).toBe(1);
      expect((await afterSalesTenant(tx, at(2))).expiring).toBe(0);
      expect(await alerts(tx, rfq.id, 'quote_expiring')).toHaveLength(0);   // quiet by default
      expect((await tx.query(`SELECT expiry_alerted_at FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].expiry_alerted_at).not.toBeNull();
      const far = await mkRfq(tx, w, 'FCL');
      await sentQuote(tx, w, far.id, { sentAt: NOW, validUntil: '2026-12-31' });
      await afterSalesTenant(tx, at(1));
      expect(await alerts(tx, far.id, 'quote_expiring')).toHaveLength(0);
    });
  });

  it('reminder 1 after the wait, reminder 2 72 working hours after the first, never a third; drafts only, with no cost or markup', async () => {
    expect(MAX_CUSTOMER_REMINDERS).toBe(2);
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2099-12-31', cost: 1000, markup: 12, partnerName: 'Han River Lines' });
      const sentBefore = (await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status = 'sent'`)).rows[0].n;
      expect((await afterSalesTenant(tx, at(47))).reminded).toBe(0);
      const t1 = at(49);
      expect((await afterSalesTenant(tx, t1)).reminded).toBe(1);
      let rs = await reminders(tx, rfq.id);
      expect(rs).toHaveLength(1);
      expect(rs[0]).toMatchObject({ status: 'draft', recipient_basis: 'customer', to_addrs: ['buyer@zebrafinch.example'], in_reply_to: '<q1@spot.test>', language: 'en', created_by: 'system:aftersales', sent_at: null });
      expect(rs[0].references_ids).toContain('<q1@spot.test>');
      const text = `${rs[0].subject}\n${rs[0].body}`;
      expect(text).toContain(rfq.reference);
      for (const secret of ['1000', '1,000', '1120', '1,120', '12%', 'markup', 'cost', 'Han River', 'margin']) expect(text.toLowerCase(), secret).not.toContain(secret.toLowerCase());
      expect((await alerts(tx, rfq.id, 'draft_ready'))).toHaveLength(1);
      // a draft waits for a person: nothing more however long it takes
      expect((await afterSalesTenant(tx, at(400))).reminded).toBe(0);
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [rs[0].id, t1]);   // a person sent it
      expect((await afterSalesTenant(tx, new Date(t1.getTime() + 71 * H))).reminded).toBe(0);
      const t2 = new Date(t1.getTime() + 73 * H);
      expect((await afterSalesTenant(tx, t2)).reminded).toBe(1);
      rs = await reminders(tx, rfq.id);
      expect(rs).toHaveLength(2);
      // both rows were made in one transaction (same created_at): pick the draft by its status, not by position
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [rs.find((r) => r.status === 'draft')!.id, t2]);
      expect((await afterSalesTenant(tx, at(2000))).reminded).toBe(0);
      expect((await tx.query(`SELECT reminders_sent FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].reminders_sent).toBe(2);
      // the worker itself sent nothing: the only sent mails are the quotation and the two a person "sent" above
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status = 'sent'`)).rows[0].n).toBe(sentBefore + 2);
    });
  });

  it('an Arabic quotation gets an Arabic reminder; none for a closed or paused RFQ or after the customer wrote back', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const ar = await mkRfq(tx, w, 'FCL'); await sentQuote(tx, w, ar.id, { sentAt: NOW, validUntil: '2099-12-31', language: 'ar' });
      const closed = await mkRfq(tx, w, 'FCL'); await sentQuote(tx, w, closed.id, { sentAt: NOW, validUntil: '2099-12-31' });
      const paused = await mkRfq(tx, w, 'FCL'); await sentQuote(tx, w, paused.id, { sentAt: NOW, validUntil: '2099-12-31' });
      const spoke = await mkRfq(tx, w, 'FCL'); await sentQuote(tx, w, spoke.id, { sentAt: NOW, validUntil: '2099-12-31' });
      await recordOutcome(tx, `user:${w.user}`, closed.id, { outcome: 'lost', reasonCode: 'price', how: 'hand', now: NOW });
      await tx.query(`UPDATE rfq SET status = 'paused' WHERE id = $1`, [paused.id]);
      await tx.query(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by, created_at) VALUES (app_current_tenant(), $1, 'question', 'rules', $2)`, [spoke.id, at(10)]);
      expect((await afterSalesTenant(tx, at(60))).reminded).toBe(1);
      expect(await reminders(tx, closed.id)).toHaveLength(0);
      expect(await reminders(tx, paused.id)).toHaveLength(0);
      expect(await reminders(tx, spoke.id)).toHaveLength(0);
      const r = (await reminders(tx, ar.id))[0];
      expect(r.language).toBe('ar');
      expect(r.body).toMatch(/[؀-ۿ]/);
    });
  });

  it('no reminder on a day off or outside working hours; it comes at the next working moment', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);                                           // Sunday to Thursday, 08:00 to 17:00 in Qatar
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 9`);
      const rfq = await mkRfq(tx, w, 'FCL');
      const sent = new Date('2026-11-08T05:00:00Z');                // Sunday 08:00 in Qatar: nine working hours end at 17:00
      await sentQuote(tx, w, rfq.id, { sentAt: sent, validUntil: '2099-12-31' });
      expect((await afterSalesTenant(tx, new Date('2026-11-08T13:00:00Z'))).reminded).toBe(0);   // 16:00, not yet
      expect((await afterSalesTenant(tx, new Date('2026-11-13T06:00:00Z'))).reminded).toBe(0);   // Friday: a day off
      expect((await afterSalesTenant(tx, new Date('2026-11-14T06:00:00Z'))).reminded).toBe(0);   // Saturday
      expect((await afterSalesTenant(tx, new Date('2026-11-15T02:00:00Z'))).reminded).toBe(0);   // Sunday 05:00: before opening
      expect((await afterSalesTenant(tx, new Date('2026-11-15T06:00:00Z'))).reminded).toBe(1);   // Sunday 09:00
    });
  });

  it('when the validity passes with no answer the RFQ is closed as expired and the person is alerted', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: new Date('2026-11-01T08:00:00Z'), validUntil: '2026-11-10' });
      const r = await afterSalesTenant(tx, NOW);
      expect(r).toMatchObject({ expired: 1, reminded: 0 });
      expect((await tx.query(`SELECT status, stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ status: 'expired', stage: 'closed' });
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].status).toBe('expired');
      expect((await tx.query(`SELECT outcome, how, recorded_by FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows[0]).toEqual({ outcome: 'expired', how: 'system', recorded_by: 'system:aftersales' });
      expect(await alerts(tx, rfq.id, 'rfq_expired')).toHaveLength(0);   // the RFQ closed itself: no alert
      expect(await reminders(tx, rfq.id)).toHaveLength(0);
      expect((await afterSalesTenant(tx, at(1)))).toMatchObject({ expired: 0 });
    });
  });
});
