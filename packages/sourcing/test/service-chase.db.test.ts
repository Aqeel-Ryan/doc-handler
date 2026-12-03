import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chaseTick, CHASE_LAST_WAIT_HOURS, MAX_UNANSWERED_REMINDERS, pasteReply, partnersStillHolding, startSourcing, withdrawPartnerDrafts } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, CUSTOMER_STRINGS, FakeStore, fakeScanner, H, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const at = (hours: number) => new Date(NOW.getTime() + hours * H);

/** An RFQ whose request to one partner a person sent at NOW. The company waits 48 hours by default. */
async function sent(tx: Tx, w: World, name = 'Han River') {
  const rfq = await mkRfq(tx, w, 'FCL');
  const partner = await mkPartner(tx, { name, emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
  const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
  const requestId = drafted.find((d) => d.partnerId === partner)!.messageId;
  await markSent(tx, requestId, NOW);
  return { rfq, partner, requestId };
}
const reminders = (tx: Tx, rfqId: string) => tx.query(`SELECT * FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_reminder' ORDER BY created_at, id`, [rfqId]).then((r) => r.rows);

describe('chasing a partner who has not answered', () => {
  it('reminder 1 after the company\'s wait, reminder 2 72 hours after the last, then chase_exhausted ONCE; each reminder is a draft, never sent', async () => {
    expect(CHASE_LAST_WAIT_HOURS).toBe(72);
    expect(MAX_UNANSWERED_REMINDERS).toBe(2);
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await sent(tx, w);
      expect(await chaseTick(tx, at(47))).toMatchObject({ reminded: 0, exhausted: 0 });          // not yet: 48 hours is the wait
      expect(await reminders(tx, s.rfq.id)).toHaveLength(0);

      const t1 = at(49);
      expect(await chaseTick(tx, t1)).toMatchObject({ reminded: 1, exhausted: 0, actions: [`reminder 1 drafted: ${s.rfq.reference} / Han River`] });
      let rs = await reminders(tx, s.rfq.id);
      expect(rs).toHaveLength(1);
      const first = rs[0]!;
      expect(rs[0]).toMatchObject({ kind: 'partner_reminder', status: 'draft', recipient_basis: 'partner', to_addrs: ['rates@han.example'], partner_id: s.partner, language: 'en', sent_at: null, created_by: 'system:sourcing' });
      expect(rs[0]!.subject).toContain(s.rfq.reference);
      expect(rs[0]!.body).toContain('Han River');
      const req = (await tx.query(`SELECT reminders_sent, last_reminder_at FROM rfq_message WHERE id = $1`, [s.requestId])).rows[0]!;
      expect(req.reminders_sent).toBe(1);
      expect(new Date(req.last_reminder_at).toISOString()).toBe(t1.toISOString());
      expect((await tx.query(`SELECT kind, text FROM alert WHERE rfq_id = $1 AND text LIKE 'RFQ%reminder%'`, [s.rfq.id])).rows[0]).toMatchObject({ kind: 'draft_ready' });

      // the reminder waits for a person: nothing more is drafted however long it takes
      expect(await chaseTick(tx, at(300))).toMatchObject({ reminded: 0, exhausted: 0 });
      expect(await reminders(tx, s.rfq.id)).toHaveLength(1);

      await markSent(tx, first.id, t1);                                                          // a person sends reminder 1
      expect(await chaseTick(tx, at(49 + 71))).toMatchObject({ reminded: 0 });                    // 71 hours: too soon
      const t2 = at(49 + 73);
      expect(await chaseTick(tx, t2)).toMatchObject({ reminded: 1, exhausted: 0 });
      rs = await reminders(tx, s.rfq.id);
      expect(rs).toHaveLength(2);
      const second = rs.find((r) => r.id !== first.id)!;
      expect(second.body).toMatch(/even if it is a decline/);                                     // the second one is firmer
      expect((await tx.query(`SELECT reminders_sent FROM rfq_message WHERE id = $1`, [s.requestId])).rows[0]!.reminders_sent).toBe(2);

      await markSent(tx, second.id, t2);
      expect(await chaseTick(tx, at(49 + 73 + 71))).toMatchObject({ reminded: 0, exhausted: 0 });
      const t3 = at(49 + 73 + 73);
      expect(await chaseTick(tx, t3)).toMatchObject({ reminded: 0, exhausted: 1 });
      // once: more ticks do nothing, and there is no third reminder
      expect(await chaseTick(tx, at(2000))).toMatchObject({ reminded: 0, exhausted: 0 });
      expect(await reminders(tx, s.rfq.id)).toHaveLength(2);
      const al = (await tx.query(`SELECT user_id, kind, text FROM alert WHERE rfq_id = $1 AND kind = 'chase_exhausted'`, [s.rfq.id])).rows;
      expect(al).toEqual([{ user_id: w.user, kind: 'chase_exhausted', text: `${s.rfq.reference}: Han River has not answered after 2 reminders. Please call.` }]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'chase.exhausted'`, [s.rfq.id])).rows[0]!.n).toBe(1);
      expect((await tx.query(`SELECT chase_stopped_at FROM rfq_message WHERE id = $1`, [s.requestId])).rows[0]!.chase_stopped_at).not.toBeNull();
      // nothing in the whole run was sent by this code: the only sent rows are the ones the test marked
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status = 'sent'`)).rows[0]!.n).toBe(3);
    });
  });

  it('the company\'s own wait is used (a 24-hour wait chases after a day)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 24`);
      const s = await sent(tx, w);
      expect((await chaseTick(tx, at(23))).reminded).toBe(0);
      expect((await chaseTick(tx, at(25))).reminded).toBe(1);
      expect(s.rfq.id).toBeTruthy();
    });
  });

  it('a reply stops it: no reminder, no exhausted alert; an unsent reminder draft is withdrawn', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await sent(tx, w);
      await chaseTick(tx, at(49));
      expect(await reminders(tx, s.rfq.id)).toHaveLength(1);
      await pasteReply(tx, `user:${w.user}`, s.rfq.id, s.partner, 'USD 1850 per 40HC', { readReply: readerReturning(quoteRead()), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: at(50) });
      expect((await reminders(tx, s.rfq.id)).map((r) => r.status)).toEqual(['cancelled']);
      expect(await chaseTick(tx, at(500))).toMatchObject({ reminded: 0, exhausted: 0 });
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE kind = 'chase_exhausted'`)).rows[0]!.n).toBe(0);
    });
  });

  it('only the partners that have not answered are chased; a request still a draft is not chased', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const a = await mkPartner(tx, { name: 'Quiet', routes: [route('CN', 'QA')] });
      const b = await mkPartner(tx, { name: 'Answered', routes: [route('CN', 'QA')] });
      await mkPartner(tx, { name: 'Unsent', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      for (const d of drafted.filter((x) => x.partnerName !== 'Unsent')) await markSent(tx, d.messageId, NOW);
      await pasteReply(tx, 'user:x', rfq.id, b, 'we decline', { readReply: readerReturning({ kind: 'declined', reason: null, read_by: 'rules' }), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: at(10) });
      const r = await chaseTick(tx, at(60));
      expect(r.actions).toEqual([`reminder 1 drafted: ${rfq.reference} / Quiet`]);
      expect((await reminders(tx, rfq.id)).map((m) => m.partner_id)).toEqual([a]);
    });
  });

  it('a reminder never names the customer (English and Arabic)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { name: 'English', routes: [route('CN', 'QA')] });
      await mkPartner(tx, { name: 'عربي', language: 'ar', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      for (const d of drafted) await markSent(tx, d.messageId, NOW);
      await chaseTick(tx, at(49));
      const rs = await reminders(tx, rfq.id);
      expect(rs).toHaveLength(2);
      expect(rs.map((r) => r.language).sort()).toEqual(['ar', 'en']);
      for (const r of rs) {
        expect(r.body).toContain(rfq.reference);
        for (const x of CUSTOMER_STRINGS) expect(`${r.subject}\n${r.body}`.toLowerCase(), x).not.toContain(x.toLowerCase());
      }
      expect(rs.find((r) => r.language === 'ar')!.body).toMatch(/[؀-ۿ]{3,}/);
    });
  });

  it('only RFQs that are open and still sourcing are chased: paused, cancelled, closed and compare are left alone', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await sent(tx, w);
      for (const patch of ["status = 'paused'", "status = 'cancelled'", "status = 'expired'", "stage = 'compare'", "stage = 'closed'"]) {
        await tx.query(`UPDATE rfq SET ${patch} WHERE id = $1`, [s.rfq.id]);
        expect((await chaseTick(tx, at(100))).reminded, patch).toBe(0);
        await tx.query(`UPDATE rfq SET status = 'open', stage = 'sourcing' WHERE id = $1`, [s.rfq.id]);
      }
      expect((await chaseTick(tx, at(100))).reminded).toBe(1);
    });
  });

  it('cancelling withdraws every unsent draft to partners and lists who still holds a request', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { name: 'Sent One', routes: [route('CN', 'QA')] });
      await mkPartner(tx, { name: 'Draft Two', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      await markSent(tx, drafted.find((d) => d.partnerName === 'Sent One')!.messageId, NOW);
      await chaseTick(tx, at(49));                                                                  // a reminder draft for Sent One
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status = 'draft'`)).rows[0]!.n).toBe(2);
      await tx.query(`UPDATE rfq SET status = 'cancelled' WHERE id = $1`, [rfq.id]);
      expect(await withdrawPartnerDrafts(tx, rfq.id, `user:${w.user}`)).toBe(2);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status = 'draft'`)).rows[0]!.n).toBe(0);
      expect((await partnersStillHolding(tx, rfq.id)).map((p) => p.name)).toEqual(['Sent One']);
      expect((await tx.query(`SELECT actor, data FROM timeline_event WHERE kind = 'sourcing.drafts_withdrawn'`)).rows).toEqual([{ actor: `user:${w.user}`, data: { count: 2 } }]);
      expect((await chaseTick(tx, at(500))).reminded).toBe(0);
    });
  });
});

describe('chasing never crosses companies', () => {
  it('a tick in one company drafts nothing for another\'s late partner', async () => {
    const a = await world(worlds, 'Company A'), b = await world(worlds, 'Company B');
    const s = await as(a, (tx) => sent(tx, a));
    await as(b, async (tx) => { expect(await chaseTick(tx, at(200))).toMatchObject({ reminded: 0, exhausted: 0, actions: [] }); });
    await as(a, async (tx) => { expect(await reminders(tx, s.rfq.id)).toHaveLength(0); expect((await chaseTick(tx, at(200))).reminded).toBe(1); });
    await as(b, async (tx) => { expect(await partnersStillHolding(tx, s.rfq.id)).toEqual([]); expect(await withdrawPartnerDrafts(tx, s.rfq.id, 'user:b')).toBe(0); });
  });
});
