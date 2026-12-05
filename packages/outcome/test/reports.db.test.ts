import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultRange, ownerReports, ReportError } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, H, mkPartner, mkRfq, NOW, route, sentQuote, withTenant, workWeek, world, type World } from './kit.ts';

// The Owner's reports: every figure hand-worked on a seeded world, another company's data never counted, and nothing in the answer that points into an RFQ.
const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const at = (h: number) => new Date(NOW.getTime() + h * H);
const RANGE = { from: '2026-11-12', to: '2026-11-12' };   // the company's day (Qatar, UTC+3) that NOW falls in

const person = async (tx: Tx, name: string, role = 'coordinator', extra = ''): Promise<string> =>
  (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle ${extra ? ', also_coordinator' : ''}) VALUES (app_current_tenant(), $1, $2, $3, $4 ${extra ? ', true' : ''}) RETURNING id`, [`${name.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}@x.test`, name, role, name.toLowerCase()])).rows[0].id as string;
/** An RFQ of `who`, taken in at `created`, and what happened to it. */
async function seed(tx: Tx, w: World, who: string, o: { created?: Date; quotedAfter?: number; markup?: number; below?: boolean; status?: string; lost?: string; partners?: Array<{ id: string; replyAfter: number | null; twice?: boolean }> }) {
  const r = await mkRfq(tx, w, 'FCL');
  await tx.query(`UPDATE rfq SET assignee_id = $2, created_at = $3 WHERE id = $1`, [r.id, who, o.created ?? NOW]);
  if (o.quotedAfter != null) {
    await sentQuote(tx, w, r.id, { sentAt: at(o.quotedAfter), validUntil: '2027-01-31', markup: o.markup ?? 12 });
    if (o.below) await tx.query(`UPDATE customer_quote SET below_minimum = true WHERE rfq_id = $1`, [r.id]);
  }
  if (o.status) await tx.query(`UPDATE rfq SET status = $2, stage = 'closed', closed_at = $3, lost_reason = $4 WHERE id = $1`, [r.id, o.status, NOW, o.lost ?? null]);
  for (const p of o.partners ?? []) {
    const ask = async (when: Date) => (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, created_by, sent_at) VALUES (app_current_tenant(), $1, 'partner_request', 'sent', 'partner', ARRAY['p@x.example'], 's', 'b', $2, 'user:t', $3) RETURNING id`, [r.id, p.id, when])).rows[0].id as string;
    const first = await ask(NOW);
    if (p.replyAfter != null) await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, request_id, body, received_at) VALUES (app_current_tenant(), $1, $2, $3, 'x', $4)`, [r.id, p.id, first, at(p.replyAfter)]);
  }
  return r;
}

describe('the Owner\'s reports, hand-worked', () => {
  it('RFQs handled, time to quote, win rate, lost reasons, markup and partner response, per person and for the company', async () => {
    const w = await world(worlds);   // round-the-clock calendar: a working hour is a clock hour here
    await as(w, async (tx) => {
      const omar = await person(tx, 'Omar');
      const A = await mkPartner(tx, { name: 'Alpha Lines', routes: [route('CN', 'QA')] }), B = await mkPartner(tx, { name: 'Bravo Lines', routes: [route('CN', 'QA')] });
      // Sara: six RFQs taken in on the day
      await seed(tx, w, w.user, { quotedAfter: 2, markup: 12, status: 'won', partners: [{ id: A, replyAfter: 3 }] });
      await seed(tx, w, w.user, { quotedAfter: 4, markup: 8, below: true, status: 'lost', lost: 'price', partners: [{ id: A, replyAfter: 5 }] });
      await seed(tx, w, w.user, { quotedAfter: 9, markup: 10, status: 'lost', lost: 'timing', partners: [{ id: B, replyAfter: null }] });
      await seed(tx, w, w.user, { quotedAfter: 6, markup: 12 });                       // quoted, still open
      await seed(tx, w, w.user, {});                                                    // not quoted, open
      await seed(tx, w, w.user, { status: 'expired' });                                 // closed without a quotation: handled, not a decision
      // outside the range, unassigned, and Omar's
      await seed(tx, w, w.user, { created: new Date('2026-11-11T20:30:00Z'), quotedAfter: -1, markup: 50, status: 'won' });   // 23:30 the day before in Doha
      await seed(tx, w, w.user, { created: new Date('2026-11-12T21:30:00Z'), quotedAfter: 14, markup: 50, status: 'won' });   // 00:30 the day after in Doha
      const loose = await seed(tx, w, w.user, { quotedAfter: 1, markup: 70 }); await tx.query(`UPDATE rfq SET assignee_id = NULL, unclaimed_alerted_at = now() WHERE id = $1`, [loose.id]);   // (already alerted: the worker test counts unclaimed RFQs of every company)
      await seed(tx, w, omar, { quotedAfter: 1, markup: 20, status: 'won' });
      await seed(tx, w, omar, {});
      const rep = await ownerReports(tx, RANGE);
      expect(rep.hours).toBe('working');
      expect(rep.range).toMatchObject({ from: '2026-11-12', to: '2026-11-12' });
      const sara = rep.people.find((p) => p.id === w.user)!, om = rep.people.find((p) => p.id === omar)!;
      expect(sara).toMatchObject({ taken: 6, handled: 5 });
      expect(sara.timeToQuote).toEqual({ count: 4, medianHours: 5 });                      // 2, 4, 6, 9 hours: median (4 + 6) / 2
      expect(sara.win).toEqual({ won: 1, lost: 2, decided: 3, ratePct: 33.3 });            // the expired one is not a decision
      expect(sara.lostReasons).toEqual([{ code: 'price', count: 1 }, { code: 'timing', count: 1 }]);
      expect(sara.markup).toEqual({ count: 4, averagePct: 10.5, belowMinimum: 1 });         // 12, 8, 10, 12
      expect(sara.partnerResponse).toEqual({ asked: 3, replied: 2, replyRatePct: 66.7, medianHours: 4 });   // A on two RFQs (3 h, 5 h), B on one (no answer)
      expect(om).toMatchObject({ taken: 2, handled: 1, timeToQuote: { count: 1, medianHours: 1 }, win: { won: 1, lost: 0, decided: 1, ratePct: 100 }, markup: { count: 1, averagePct: 20, belowMinimum: 0 } });
      expect(om.partnerResponse).toEqual({ asked: 0, replied: 0, replyRatePct: null, medianHours: null });
      expect(rep.total).toMatchObject({ taken: 8, handled: 6, timeToQuote: { count: 5, medianHours: 4 }, win: { won: 2, lost: 2, decided: 4, ratePct: 50 }, markup: { count: 5, averagePct: 12.4, belowMinimum: 1 } });
      expect(rep.partners).toEqual([
        { name: 'Alpha Lines', asked: 2, replied: 2, replyRatePct: 100, medianHours: 4 },
        { name: 'Bravo Lines', asked: 1, replied: 0, replyRatePct: 0, medianHours: null },
      ]);
      // a wider range takes in the neighbours
      const wide = await ownerReports(tx, { from: '2026-11-11', to: '2026-11-13' });
      expect(wide.people.find((p) => p.id === w.user)!.taken).toBe(8);
      expect((await ownerReports(tx, { from: '2026-11-20', to: '2026-11-21' })).total).toMatchObject({ taken: 0, handled: 0, win: { decided: 0, ratePct: null }, markup: { count: 0, averagePct: null } });
    });
  });

  it('time to quote counts WORKING hours: Thursday 15:00 to Sunday 10:00 in Doha is four hours, not sixty-seven', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      const r = await seed(tx, w, w.user, { created: new Date('2026-11-12T12:00:00Z') });
      await sentQuote(tx, w, r.id, { sentAt: new Date('2026-11-15T07:00:00Z'), validUntil: '2027-01-31' });
      const rep = await ownerReports(tx, RANGE);
      expect(rep.total.timeToQuote).toEqual({ count: 1, medianHours: 4 });
      await tx.query(`INSERT INTO company_holiday (tenant_id, day) VALUES (app_current_tenant(), '2026-11-15')`);
      expect((await ownerReports(tx, RANGE)).total.timeToQuote.medianHours).toBe(2);   // Sunday is a holiday: only Thursday's two hours remain
    });
  });

  it('another company\'s RFQs, people and partners are never counted (and a person who does not work RFQs is not listed)', async () => {
    const a = await world(worlds, 'Report Co A'), b = await world(worlds, 'Report Co B');
    await as(a, async (tx) => {
      await seed(tx, a, a.user, { quotedAfter: 3, markup: 10, status: 'won' });
      await person(tx, 'Mina', 'manager'); await person(tx, 'Adam', 'admin'); await person(tx, 'Olga', 'owner');
      await person(tx, 'Olive', 'owner', 'also');
    });
    await as(b, async (tx) => {
      const p = await mkPartner(tx, { name: 'Bee Only Lines', routes: [route('CN', 'QA')] });
      for (let i = 0; i < 5; i++) await seed(tx, b, b.user, { quotedAfter: 1, markup: 30, status: 'lost', lost: 'price', partners: [{ id: p, replyAfter: 1 }] });
    });
    const ra = await as(a, (tx) => ownerReports(tx, RANGE)), rb = await as(b, (tx) => ownerReports(tx, RANGE));
    expect(ra.total).toMatchObject({ taken: 1, win: { won: 1, lost: 0 }, markup: { count: 1, averagePct: 10 } });
    expect(ra.people.map((p) => p.name).sort()).toEqual(['Olive', 'Sara Coordinator']);   // the coordinator and the also-coordinator Owner; not the manager, the Admin or the plain Owner
    expect(ra.partners).toEqual([]);
    expect(JSON.stringify(ra)).not.toMatch(/Bee Only/);
    expect(rb.total).toMatchObject({ taken: 5, win: { lost: 5 }, lostReasons: [{ code: 'price', count: 5 }] });
    expect(rb.partners.map((p) => p.name)).toEqual(['Bee Only Lines']);
  });

  it('aggregates only: no RFQ reference, id, customer, address, price of one RFQ or text anywhere in the answer', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const p = await mkPartner(tx, { name: 'Alpha Lines', routes: [route('CN', 'QA')] });
      const rfq = await seed(tx, w, w.user, { quotedAfter: 2, markup: 12, status: 'won', partners: [{ id: p, replyAfter: 2 }] });
      const ref = (await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [rfq.id])).rows[0].reference as string;
      const json = JSON.stringify(await ownerReports(tx, RANGE));
      for (const secret of [ref, rfq.id, 'Zebrafinch', 'Quillon', 'zebrafinch-trading', 'ZF-PO', 'Marigold', 'tiles', '1120', '1000', 'USD']) expect(json, secret).not.toContain(secret);
      const keys = new Set<string>();
      (function walk(x: unknown): void { if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { keys.add(k); walk(v); } })(JSON.parse(json));
      expect([...keys].filter((k) => /rfq|ref|customer|email|price|amount|sell|cost|link|url|subject|body/i.test(k))).toEqual([]);
    });
  });

  it('the range: a default of the last 30 days, and a plain refusal for a bad one', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      expect(await defaultRange(tx, NOW)).toEqual({ from: '2026-10-14', to: '2026-11-12' });
      for (const bad of [{ from: '2026-11-12', to: '2026-11-11' }, { from: 'yesterday', to: '2026-11-11' }, { from: '2025-01-01', to: '2026-11-11' }, { from: '2026-02-30', to: '2026-03-02' }]) {
        await expect(ownerReports(tx, bad), JSON.stringify(bad)).rejects.toBeInstanceOf(ReportError);
      }
    });
  });
});
