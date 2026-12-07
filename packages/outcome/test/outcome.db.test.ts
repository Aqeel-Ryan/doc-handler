import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelRfq, handoverCsv, handoverHtml, handoverSheet, noteHandover, outcomeState, pauseRfq, recordOutcome, reopenRfq, resumeRfq } from '../src/service/index.ts';
import { csvCell, LOST_REASON_CODES } from '../src/index.ts';
import { startSourcing } from '@spot/sourcing/service';
import { addPlaces, appDb, cleanup, markSent, mkPartner, mkRfq, NOW, route, sentQuote, withTenant, world, type World } from './kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
const me = (w: World) => `user:${w.user}`;
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const rfqRow = async (tx: Tx, id: string) => (await tx.query(`SELECT * FROM rfq WHERE id = $1`, [id])).rows[0]!;
const draftOf = (tx: Tx, rfqId: string, kind: string) => tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, ARRAY['x@y.example'], 's', 'b', 'user:test') RETURNING id`, [rfqId, kind]).then((r) => r.rows[0].id as string);

describe('outcome', () => {
  it('won: the sent quotation is accepted, the RFQ is closed as won; a closed RFQ cannot be closed again', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2026-12-31' });
      const r = await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      expect(r).toMatchObject({ status: 'won', quoteId: s.quoteId });
      expect(await rfqRow(tx, rfq.id)).toMatchObject({ status: 'won', stage: 'closed' });
      expect((await rfqRow(tx, rfq.id)).won_at).toEqual(NOW);
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].status).toBe('accepted');
      expect((await tx.query(`SELECT outcome, how, recorded_by FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows).toEqual([{ outcome: 'won', how: 'hand', recorded_by: me(w) }]);
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.won'`, [rfq.id])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'rfq.won' AND entity_id = $1`, [rfq.id])).rowCount).toBe(1);
      await expect(recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'price', how: 'hand' })).rejects.toMatchObject({ code: 'conflict' });
    });
  });

  it('lost needs a reason from the list; it withdraws unsent drafts, stops the chase and lists the partners still holding a request', async () => {
    expect(LOST_REASON_CODES).toHaveLength(8);
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const holding = await mkPartner(tx, { name: 'Han River', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, me(w), rfq.id, { now: NOW, partnerIds: [holding] });
      const other = await mkPartner(tx, { name: 'Late Bird' });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const second = (await startSourcing(tx, me(w), rfq.id, { now: NOW, partnerIds: [other] })).drafted[0]!.messageId;   // stays a draft
      const cust = await draftOf(tx, rfq.id, 'customer_questions');
      await expect(recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', how: 'hand' })).rejects.toMatchObject({ code: 'invalid' });
      await expect(recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'bogus' as never, how: 'hand' })).rejects.toMatchObject({ code: 'invalid' });
      expect((await rfqRow(tx, rfq.id)).status).toBe('open');
      const r = await recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'price', reasonNote: 'Cheaper by 5%', how: 'hand', now: NOW });
      expect(r.withdrawn).toEqual({ partner: 1, customer: 1 });
      expect(r.partnersStillHolding.map((p) => p.name)).toEqual(['Han River']);
      for (const id of [second, cust]) expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [id])).rows[0].status).toBe('cancelled');
      expect((await tx.query(`SELECT chase_stopped_at FROM rfq_message WHERE id = $1`, [drafted[0]!.messageId])).rows[0].chase_stopped_at).toEqual(NOW);
      expect(await rfqRow(tx, rfq.id)).toMatchObject({ status: 'lost', stage: 'closed', lost_reason: 'price' });
      expect((await tx.query(`SELECT reason_code, reason_note FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows[0]).toEqual({ reason_code: 'price', reason_note: 'Cheaper by 5%' });
    });
  });

  it('cancelled and expired close the RFQ; a system actor cannot close one as lost or by hand', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const a = await mkRfq(tx, w, 'FCL'), b = await mkRfq(tx, w, 'FCL'), c = await mkRfq(tx, w, 'FCL');
      expect((await cancelRfq(tx, me(w), a.id, { reasonCode: 'customer_cancelled', now: NOW })).status).toBe('cancelled');
      await sentQuote(tx, w, b.id, { sentAt: NOW, validUntil: '2026-11-20' });
      const e = await recordOutcome(tx, 'system:aftersales', b.id, { outcome: 'expired', how: 'system', now: NOW });
      expect(e.status).toBe('expired');
      expect((await tx.query(`SELECT reason_code FROM rfq_outcome WHERE rfq_id = $1`, [b.id])).rows[0].reason_code).toBe('no_response');
      expect((await tx.query(`SELECT status FROM customer_quote WHERE rfq_id = $1`, [b.id])).rows[0].status).toBe('expired');
      await expect(recordOutcome(tx, 'system:x', c.id, { outcome: 'lost', reasonCode: 'price', how: 'system' })).rejects.toMatchObject({ code: 'invalid' });
      await expect(recordOutcome(tx, 'system:x', c.id, { outcome: 'won', how: 'hand' })).rejects.toMatchObject({ code: 'invalid' });
    });
  });

  it('a Won recorded BY MAIL (the customer\'s plain yes) can be reopened by a person, the history is kept, and the reopen says it was a mail acceptance', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2099-12-31' });
      // the worker records the acceptance with the system actor, exactly as the customer-reply hook does
      await recordOutcome(tx, 'system:customer-reply', rfq.id, { outcome: 'won', how: 'mail', quoteId: s.quoteId, now: NOW });
      expect(await rfqRow(tx, rfq.id)).toMatchObject({ status: 'won' });
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].status).toBe('accepted');
      await expect(reopenRfq(tx, 'system:customer-reply', rfq.id)).rejects.toMatchObject({ code: 'invalid' });   // only a person reopens
      const r = await reopenRfq(tx, me(w), rfq.id, { note: 'The yes was for another quotation' });
      expect(r).toMatchObject({ status: 'open', wasOutcome: 'won' });
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].status).toBe('sent');
      const o = (await tx.query(`SELECT outcome, how, recorded_by, reopened_by, quote_id FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows;
      expect(o).toEqual([{ outcome: 'won', how: 'mail', recorded_by: 'system:customer-reply', reopened_by: me(w), quote_id: s.quoteId }]);   // the mail acceptance stays as history
      // and the RFQ can be won again, a second row, the first untouched
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', quoteId: s.quoteId, now: NOW });
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows[0].n).toBe(2);
    });
  });

  it('reopen keeps the outcome row as history, puts the quotation and the chase back, and the timeline says a hand-over was made', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const p = await mkPartner(tx, { name: 'Han River', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, me(w), rfq.id, { now: NOW, partnerIds: [p] });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2099-12-31' });
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      await noteHandover(tx, me(w), rfq.id, 'operations', 'pdf');
      await expect(reopenRfq(tx, 'system:x', rfq.id)).rejects.toMatchObject({ code: 'invalid' });
      const r = await reopenRfq(tx, me(w), rfq.id, { note: 'Customer changed the dates' });
      expect(r).toMatchObject({ status: 'open', stage: 'awaiting', handoverMade: true, wasOutcome: 'won' });
      expect(await rfqRow(tx, rfq.id)).toMatchObject({ status: 'open', won_at: null, closed_at: null });
      const o = (await tx.query(`SELECT outcome, reopened_by FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows;
      expect(o).toEqual([{ outcome: 'won', reopened_by: me(w) }]);
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [s.quoteId])).rows[0].status).toBe('sent');
      expect((await tx.query(`SELECT chase_stopped_at FROM rfq_message WHERE id = $1`, [drafted[0]!.messageId])).rows[0].chase_stopped_at).toBeNull();
      expect((await tx.query(`SELECT data FROM timeline_event WHERE kind = 'rfq.reopened' AND rfq_id = $1`, [rfq.id])).rows[0].data).toMatchObject({ handover_made: true, was: 'won' });
      await expect(reopenRfq(tx, me(w), rfq.id)).rejects.toMatchObject({ code: 'conflict' });
      const st = await outcomeState(tx, rfq.id);
      expect(st.current).toBeNull();
      expect(st.history).toHaveLength(1);
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'timing', how: 'hand' });   // closing again is a new row
      expect((await outcomeState(tx, rfq.id)).history).toHaveLength(2);
    });
  });

  it('pause withdraws drafts and stops the chase; resume (a person) puts it back; a customer cancellation pauses and a person confirms', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const p = await mkPartner(tx, { name: 'Han River', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, me(w), rfq.id, { now: NOW, partnerIds: [p] });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const d = await draftOf(tx, rfq.id, 'customer_reply');
      const r = await pauseRfq(tx, 'system:answers', rfq.id, { source: 'customer_cancellation', now: NOW });
      expect(r).toMatchObject({ status: 'paused', alreadyPaused: false, withdrawn: { partner: 0, customer: 1 } });
      expect(r.partnersStillHolding.map((x) => x.name)).toEqual(['Han River']);
      expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [d])).rows[0].status).toBe('cancelled');
      expect(await rfqRow(tx, rfq.id)).toMatchObject({ status: 'paused', paused_by: 'system:answers', pause_reason: 'The customer asked to cancel.' });
      expect((await pauseRfq(tx, 'system:answers', rfq.id, { source: 'customer_cancellation' })).alreadyPaused).toBe(true);
      await expect(pauseRfq(tx, 'system:x', rfq.id)).rejects.toMatchObject({ code: 'invalid' });
      await expect(resumeRfq(tx, 'system:answers', rfq.id)).rejects.toMatchObject({ code: 'invalid' });
      await resumeRfq(tx, me(w), rfq.id);
      expect(await rfqRow(tx, rfq.id)).toMatchObject({ status: 'open', paused_at: null });
      expect((await tx.query(`SELECT chase_stopped_at FROM rfq_message WHERE id = $1`, [drafted[0]!.messageId])).rows[0].chase_stopped_at).toBeNull();
      await pauseRfq(tx, 'system:answers', rfq.id, { source: 'customer_cancellation' });
      expect((await cancelRfq(tx, me(w), rfq.id, { reasonCode: 'customer_cancelled' })).status).toBe('cancelled');
    });
  });
});

describe('hand-over documents', () => {
  it('operations has no money; accounts has the sell price, the partner rate and the cost and NEVER the markup, profit or margin; only for a won RFQ; the CSV is safe in a spreadsheet', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL', { extra: { goods: '=HYPERLINK("http://evil.example","tiles")' } });
      await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2026-12-31', cost: 1000, markup: 12, partnerName: 'Han River Lines' });
      await expect(handoverSheet(tx, rfq.id)).rejects.toMatchObject({ code: 'conflict' });
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      const s = await handoverSheet(tx, rfq.id);
      expect(s.money).toEqual({ currency: 'USD', cost: 1000, sell: 1120 });
      expect(s.partners).toHaveLength(1);
      expect(s.partners[0]).toMatchObject({ partner: 'Han River Lines', currency: 'USD', unitAmount: 500, total: 1000, carrier: 'MSC' });
      expect(s.customer.name).toBe('Zebrafinch Trading Company');
      expect(s.cargo).toMatchObject({ incoterm: 'FOB', weightKg: 24000 });
      expect(s.lanes[0]).toMatchObject({ mode: 'FCL', origin: 'Shanghai' });
      const ops = handoverCsv('operations', s), acc = handoverCsv('accounts', s);
      for (const csv of [ops, acc]) {
        expect(csv.startsWith('﻿')).toBe(true);
        expect(csv).toContain('Internal: do not send to the customer');
        expect(csv).toContain('Han River Lines');
        for (const line of csv.slice(1).split('\r\n')) expect(/^[=+\-@]/.test(line)).toBe(false);
        for (const c of csv.slice(1).split('\r\n').flatMap((l) => l.split(','))) expect(/^[=+\-@]/.test(c.replace(/^"/, ''))).toBe(false);
        expect(csv).not.toMatch(/Markup|Profit|Margin/i);
      }
      expect(ops).toContain("'=HYPERLINK");   // the goods are on the operations document; a formula is made safe
      // operations: no money of any kind (not the sell price, not a partner's rate or total, not the cost)
      for (const money of ['1,120.00', '1000.00', '1,000.00', '500.00', 'USD', 'Rate', 'Money']) expect(ops, money).not.toContain(money);
      // accounts: the receivable, the payable and the cost, and the terms in words ("Not stated" when none was picked: decision 55)
      expect(acc).toContain('USD 1,120.00'); expect(acc).toContain('USD 500.00'); expect(acc).toContain('USD 1,000.00'); expect(acc).toContain('Not stated');
      const html = handoverHtml('operations', s);
      expect(html).toContain('Internal: do not send to the customer');
      expect(html).toContain('Han River Lines');
      expect(html).not.toContain('<script');
      expect(handoverHtml('accounts', s)).toContain('Hand-over for accounts');
    });
  });
  it('csvCell guards formulas, quotes commas and keeps Arabic', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+9')).toBe("'+9");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@sum')).toBe("'@sum");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('شركة الخليج')).toBe('شركة الخليج');
  });
});

describe('outcome of a revised quotation (decision 53)', () => {
  /** Version 1 was sent and replaced by version 2, which was sent after (a copy of version 1 with its own number, mail and validity). Returns both ids. */
  async function twoVersions(tx: Tx, w: World, rfqId: string, o: { v2Valid: string }) {
    const v1 = await sentQuote(tx, w, rfqId, { sentAt: new Date(NOW.getTime() - 86_400_000), validUntil: '2099-01-01' });
    await tx.query(`UPDATE customer_quote SET status = 'superseded', replaced_by_version = 2, replaced_at = $2 WHERE id = $1`, [v1.quoteId, NOW]);   // what Send does when version 2 goes out
    const v2msg = (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, language, created_by, sent_at) SELECT tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, language, created_by, $2 FROM rfq_message WHERE id = $1 RETURNING id`, [v1.messageId, NOW])).rows[0].id as string;
    const v2 = (await tx.query(
      `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, message_id, created_by, sent_at)
       SELECT tenant_id, rfq_id, 2, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, $3::date, language, 'sent', $2, created_by, $4 FROM customer_quote WHERE id = $1 RETURNING id`, [v1.quoteId, v2msg, o.v2Valid, NOW])).rows[0].id as string;
    return { v1: v1.quoteId, v2 };
  }
  const state = async (tx: Tx, id: string) => (await tx.query(`SELECT status, replaced_by_version FROM customer_quote WHERE id = $1`, [id])).rows[0];

  it('[answered:outcome_on_latest_version] won is recorded against the LATEST version (the earlier keeps its replaced mark); the outcome row points at the latest', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const { v1, v2 } = await twoVersions(tx, w, rfq.id, { v2Valid: '2099-01-01' });
      const r = await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      expect(r.quoteId).toBe(v2);
      expect(await state(tx, v2)).toEqual({ status: 'accepted', replaced_by_version: null });
      expect(await state(tx, v1)).toEqual({ status: 'superseded', replaced_by_version: 2 });
      expect((await tx.query(`SELECT quote_id FROM rfq_outcome WHERE rfq_id = $1`, [rfq.id])).rows[0].quote_id).toBe(v2);
    });
  });

  it('lost and expired go to the latest version; the undo of the outcome brings back the latest, never a replaced one, even when the latest is past its validity', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const { v1, v2 } = await twoVersions(tx, w, rfq.id, { v2Valid: '2026-12-01' });
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'price', how: 'hand', now: NOW });
      expect(await state(tx, v2)).toEqual({ status: 'rejected', replaced_by_version: null });
      expect(await state(tx, v1)).toEqual({ status: 'superseded', replaced_by_version: 2 });
      await reopenRfq(tx, me(w), rfq.id, { now: new Date('2027-03-01T00:00:00Z') });
      // version 2 is past its validity by then; the replaced version 1 (valid until 2099) is NOT revived in its place
      expect(await state(tx, v1)).toEqual({ status: 'superseded', replaced_by_version: 2 });
      expect((await tx.query(`SELECT count(*)::int AS n FROM customer_quote WHERE rfq_id = $1 AND status = 'sent'`, [rfq.id])).rows[0].n).toBe(0);
    });
  });

  it('a revision that is open ends with the RFQ (the outcome closes it)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2099-01-01' });
      await tx.query(`UPDATE rfq SET revision_opened_at = now() WHERE id = $1`, [rfq.id]);
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'lost', reasonCode: 'price', how: 'hand', now: NOW });
      expect((await rfqRow(tx, rfq.id)).revision_opened_at).toBeNull();
    });
  });
});
