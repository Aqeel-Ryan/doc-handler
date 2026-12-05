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
const NO_HOLDER = { extra: { assignment: { assigneeId: null, how: null, note: null } } };
/** An RFQ of `who`, taken in at `created`, and what happened to it. */
async function seed(tx: Tx, w: World, who: string, o: { created?: Date; sender?: string | null; quotedAfter?: number; markup?: number; below?: boolean; status?: string; lost?: string; partners?: Array<{ id: string; replyAfter: number | null; twice?: boolean }> }) {
  const r = await mkRfq(tx, w, 'FCL', NO_HOLDER);   // made unassigned: no recorded holder history, so the report falls back to the current assignee
  await tx.query(`UPDATE rfq SET assignee_id = $2, created_at = $3 WHERE id = $1`, [r.id, who, o.created ?? NOW]);
  if (o.quotedAfter != null) {
    await sentQuote(tx, w, r.id, { sentAt: at(o.quotedAfter), validUntil: '2027-01-31', markup: o.markup ?? 12 });
    const sender = o.sender === undefined ? who : o.sender;   // the person who SENT it (the report credits the sender, not the holder)
    await tx.query(`UPDATE rfq_message SET created_by = $2 WHERE rfq_id = $1 AND kind = 'quotation'`, [r.id, sender ? `user:${sender}` : 'system:test']);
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
      const loose = await seed(tx, w, w.user, { quotedAfter: 1, markup: 70, sender: null }); await tx.query(`UPDATE rfq SET assignee_id = NULL, unclaimed_alerted_at = now() WHERE id = $1`, [loose.id]);   // (already alerted: the worker test counts unclaimed RFQs of every company)
      await seed(tx, w, omar, { quotedAfter: 1, markup: 20, status: 'won' });
      await seed(tx, w, omar, {});
      const rep = await ownerReports(tx, RANGE);
      expect(rep.hours).toBe('working_and_calendar');
      expect(rep.range).toMatchObject({ from: '2026-11-12', to: '2026-11-12' });
      const sara = rep.people.find((p) => p.id === w.user)!, om = rep.people.find((p) => p.id === omar)!;
      expect(sara.handled).toBe(6);                                                         // every RFQ she held (the fall-back: the current assignee)
      expect(sara.timeToQuote).toEqual({ count: 4, medianHours: 5, medianCalendarHours: 5 });   // 2, 4, 6, 9 hours: median (4 + 6) / 2 (round-the-clock calendar: both kinds of hour agree)
      expect(sara.win).toEqual({ won: 1, lost: 2, decided: 3, expired: 1, ratePct: 33.3 });   // the expired one is not a decision
      expect(sara.lostReasons).toEqual([{ code: 'price', count: 1 }, { code: 'timing', count: 1 }]);
      expect(sara.markup).toEqual({ count: 4, averagePct: 10.5, belowMinimum: 1 });         // 12, 8, 10, 12
      expect(sara.partnerResponse).toEqual({ asked: 3, replied: 2, replyRatePct: 66.7, medianHours: 4, medianCalendarHours: 4 });   // A on two RFQs (3 h, 5 h), B on one (no answer)
      expect(om).toMatchObject({ handled: 2, timeToQuote: { count: 1, medianHours: 1 }, win: { won: 1, lost: 0, decided: 1, ratePct: 100 }, markup: { count: 1, averagePct: 20, belowMinimum: 0 } });
      expect(om.partnerResponse).toEqual({ asked: 0, replied: 0, replyRatePct: null, medianHours: null, medianCalendarHours: null });
      expect(rep.total).toMatchObject({ handled: 8, timeToQuote: { count: 5, medianHours: 4 }, win: { won: 2, lost: 2, decided: 4, ratePct: 50 }, markup: { count: 5, averagePct: 12.4, belowMinimum: 1 } });
      expect(rep.partners).toEqual([
        { name: 'Alpha Lines', asked: 2, replied: 2, replyRatePct: 100, medianHours: 4, medianCalendarHours: 4 },
        { name: 'Bravo Lines', asked: 1, replied: 0, replyRatePct: 0, medianHours: null, medianCalendarHours: null },
      ]);
      // a wider range takes in the neighbours
      const wide = await ownerReports(tx, { from: '2026-11-11', to: '2026-11-13' });
      expect(wide.people.find((p) => p.id === w.user)!.handled).toBe(8);
      expect((await ownerReports(tx, { from: '2026-11-20', to: '2026-11-21' })).total).toMatchObject({ handled: 0, win: { decided: 0, ratePct: null }, markup: { count: 0, averagePct: null } });
    });
  });

  it('time to quote counts WORKING hours: Thursday 15:00 to Sunday 10:00 in Doha is four hours, not sixty-seven', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      const r = await seed(tx, w, w.user, { created: new Date('2026-11-12T12:00:00Z') });
      await sentQuote(tx, w, r.id, { sentAt: new Date('2026-11-15T07:00:00Z'), validUntil: '2027-01-31' });
      const rep = await ownerReports(tx, RANGE);
      expect(rep.total.timeToQuote).toEqual({ count: 1, medianHours: 4, medianCalendarHours: 67 });   // Thursday 15:00 to Sunday 10:00 is 67 clock hours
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
    expect(ra.total).toMatchObject({ handled: 1, win: { won: 1, lost: 0 }, markup: { count: 1, averagePct: 10 } });
    expect(ra.people.map((p) => p.name).sort()).toEqual(['Olive', 'Sara Coordinator']);   // the coordinator and the also-coordinator Owner; not the manager, the Admin or the plain Owner
    expect(ra.partners).toEqual([]);
    expect(JSON.stringify(ra)).not.toMatch(/Bee Only/);
    expect(rb.total).toMatchObject({ handled: 5, win: { lost: 5 }, lostReasons: [{ code: 'price', count: 5 }] });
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

  it('each act is credited to the person who did it: a pass-on RFQ gives the quotation to its sender and the close to its holder, and the history is read from the timeline', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const omar = await person(tx, 'Omar');
      const pe = await mkPartner(tx, { name: 'Pass Lines', routes: [route('CN', 'QA')] });
      /** One holding entry on the timeline, `h` hours after NOW. */
      const hold = (rfqId: string, kind: string, data: Record<string, string>, h: number) => tx.query(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data, at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [rfqId, `user:${w.user}`, kind, JSON.stringify(data), at(h)]);
      const fresh = async (assignee: string) => {
        const r = await mkRfq(tx, w, 'FCL', NO_HOLDER);
        await tx.query(`UPDATE rfq SET assignee_id = $2, created_at = $3 WHERE id = $1`, [r.id, assignee, NOW]);
        return r.id;
      };
      const sentBy = async (rfqId: string, who: string, h: number, markup: number) => {
        await sentQuote(tx, w, rfqId, { sentAt: at(h), validUntil: '2027-01-31', markup });
        await tx.query(`UPDATE rfq_message SET created_by = $2, approved_by = $3 WHERE rfq_id = $1 AND kind = 'quotation'`, [rfqId, `user:${who}`, who]);
      };
      const close = (rfqId: string, status: string, h: number, lost: string | null) => tx.query(`UPDATE rfq SET status = $2, stage = 'closed', closed_at = $3, lost_reason = $4 WHERE id = $1`, [rfqId, status, at(h), lost]);

      // X: Sara had it, asked a partner at +0.5 h, passed it on to Omar at +1 h; Omar sent the quotation (+5 h, markup 14) and won it (+8 h)
      const X = await fresh(omar);
      await hold(X, 'rfq.assigned', { to: w.user, how: 'created' }, 0); await hold(X, 'rfq.passed_on', { from: w.user, to: omar }, 1);
      const askX = (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, created_by, sent_at) VALUES (app_current_tenant(), $1, 'partner_request', 'sent', 'partner', ARRAY['p@x.example'], 's', 'b', $2, $3, $4) RETURNING id`, [X, pe, `user:${w.user}`, at(0.5)])).rows[0].id as string;
      await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, request_id, body, received_at) VALUES (app_current_tenant(), $1, $2, $3, 'x', $4)`, [X, pe, askX, at(2.5)]);
      await sentBy(X, omar, 5, 14); await close(X, 'won', 8, null);
      // Y: Omar had it, passed it to Sara at +2 h; Sara sent the quotation (+6 h, markup 10) and lost it (+9 h, price)
      const Y = await fresh(w.user);
      await hold(Y, 'rfq.assigned', { to: omar, how: 'created' }, 0); await hold(Y, 'rfq.passed_on', { from: omar, to: w.user }, 2);
      await sentBy(Y, w.user, 6, 10); await close(Y, 'lost', 9, 'price');
      // Z: Sara claimed it and sent the quotation (+3 h, markup 12), passed it on to Omar at +4 h; it expired in Omar's hands (+10 h)
      const Z = await fresh(omar);
      await hold(Z, 'rfq.claimed', { by: w.user }, 0); await hold(Z, 'rfq.passed_on', { from: w.user, to: omar }, 4);
      await sentBy(Z, w.user, 3, 12); await close(Z, 'expired', 10, null);
      // W: given back (its person was turned off) at +1 h; nobody held it when it closed, so the close is credited to nobody
      const W = await fresh(w.user);
      await hold(W, 'rfq.assigned', { to: w.user, how: 'created' }, 0); await hold(W, 'rfq.released', { from: w.user }, 1);
      await tx.query(`UPDATE rfq SET assignee_id = NULL, unclaimed_alerted_at = now() WHERE id = $1`, [W]); await close(W, 'cancelled', 5, null);

      const rep = await ownerReports(tx, RANGE);
      const sara = rep.people.find((p) => p.id === w.user)!, om = rep.people.find((p) => p.id === omar)!;
      // RFQs handled: once for each RFQ ever held, whoever holds it now
      expect(sara.handled).toBe(4);   // X, Y, Z, W
      expect(om.handled).toBe(3);     // X, Y, Z
      expect(rep.total.handled).toBe(4);
      // time to quote and markup: to whoever SENT the quotation
      expect(sara.timeToQuote).toEqual({ count: 2, medianHours: 4.5, medianCalendarHours: 4.5 });   // Y (6 h) and Z (3 h)
      expect(sara.markup).toEqual({ count: 2, averagePct: 11, belowMinimum: 0 });
      expect(om.timeToQuote).toEqual({ count: 1, medianHours: 5, medianCalendarHours: 5 });         // X
      expect(om.markup).toEqual({ count: 1, averagePct: 14, belowMinimum: 0 });
      // won, lost and expired: to whoever HELD the RFQ when it closed
      expect(om.win).toEqual({ won: 1, lost: 0, decided: 1, expired: 1, ratePct: 100 });             // X won, Z expired in Omar's hands
      expect(sara.win).toEqual({ won: 0, lost: 1, decided: 1, expired: 0, ratePct: 0 });             // Y lost in Sara's hands
      expect(sara.lostReasons).toEqual([{ code: 'price', count: 1 }]); expect(om.lostReasons).toEqual([]);
      // a partner request: to whoever sent it (Sara, although Omar holds X now)
      expect(sara.partnerResponse).toEqual({ asked: 1, replied: 1, replyRatePct: 100, medianHours: 2, medianCalendarHours: 2 });
      expect(om.partnerResponse.asked).toBe(0);
      // the company row is the sum of what could be credited
      expect(rep.total).toMatchObject({ timeToQuote: { count: 3 }, markup: { count: 3 }, win: { won: 1, lost: 1, expired: 1 } });
    });
  });

  it('time to quote and partner response show both kinds of hour: Thursday 15:00 to Sunday 10:00 is 4 working hours and 67 calendar hours', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      const p = await mkPartner(tx, { name: 'Both Lines', routes: [route('CN', 'QA')] });
      const r = await seed(tx, w, w.user, { created: new Date('2026-11-12T12:00:00Z'), partners: [{ id: p, replyAfter: 4 }] });
      await tx.query(`UPDATE rfq_message SET sent_at = $2 WHERE rfq_id = $1 AND kind = 'partner_request'`, [r.id, new Date('2026-11-12T12:00:00Z')]);
      await tx.query(`UPDATE partner_reply SET received_at = $2 WHERE rfq_id = $1`, [r.id, new Date('2026-11-15T07:00:00Z')]);
      await sentQuote(tx, w, r.id, { sentAt: new Date('2026-11-15T07:00:00Z'), validUntil: '2027-01-31' });
      const rep = await ownerReports(tx, RANGE);
      expect(rep.total.timeToQuote).toEqual({ count: 1, medianHours: 4, medianCalendarHours: 67 });
      expect(rep.total.partnerResponse).toMatchObject({ asked: 1, replied: 1, medianHours: 4, medianCalendarHours: 67 });
      expect(rep.partners[0]).toMatchObject({ medianHours: 4, medianCalendarHours: 67 });
    });
  });

  it('sanctions matches opened, cleared and confirmed in the range are counted (company-wide, and per reviewer), as counts only', async () => {
    const w = await world(worlds), other = await world(worlds, 'Sanctions Count Other Co');
    const hit = async (tx: Tx, o: { created: Date; status?: string; decidedAt?: Date; by?: string }) => {
      const list = (await tx.query(`INSERT INTO sanction_list (tenant_id, name, format, file_sha256, entry_count, imported_by) VALUES (app_current_tenant(), $1, 'csv', $2, 1, 'system:test') RETURNING id`, [`L${Math.random()}`, 'a'.repeat(64)])).rows[0].id as string;
      const subject = (await tx.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
      const scr = (await tx.query(`INSERT INTO sanction_screening (tenant_id, subject_kind, subject_id, trigger, parties_hash, threshold, result) VALUES (app_current_tenant(), 'customer', $1, 'manual', $2, 0.85, 'hits') RETURNING id`, [subject, 'b'.repeat(64)])).rows[0].id as string;
      await tx.query(`INSERT INTO sanction_hit (tenant_id, screening_id, subject_kind, subject_id, party_role, party_name, list_id, entry_name, entry_hash, score, fingerprint, status, decided_by, decided_at, note, created_at)
                      VALUES (app_current_tenant(), $1, 'customer', $2, 'customer', 'X', $3, 'Y', $4, 0.9, $5, $6, $7, $8, $9, $10)`,
        [scr, subject, list, 'c'.repeat(64), `${Math.random()}`.padEnd(64, '0'), o.status ?? 'open', o.by ?? null, o.decidedAt ?? null, o.status && o.status !== 'open' ? 'a reason, in words' : null, o.created]);
    };
    await as(w, async (tx) => {
      const omar = await person(tx, 'Omar');
      await hit(tx, { created: NOW });                                                                                   // opened, still open
      await hit(tx, { created: NOW, status: 'not_same', by: w.user, decidedAt: at(1) });                                 // opened and cleared by Sara
      await hit(tx, { created: NOW, status: 'not_same', by: omar, decidedAt: at(2) });                                   // opened and cleared by Omar
      await hit(tx, { created: NOW, status: 'confirmed', by: w.user, decidedAt: at(3) });                                // opened and confirmed by Sara
      await hit(tx, { created: new Date('2026-11-01T09:00:00Z'), status: 'confirmed', by: omar, decidedAt: at(4) });     // opened before the range, confirmed in it
      await hit(tx, { created: new Date('2026-11-01T09:00:00Z'), status: 'not_same', by: omar, decidedAt: new Date('2026-11-02T09:00:00Z') });   // all before the range
      const rep = await ownerReports(tx, RANGE);
      expect(rep.sanctions).toEqual({ opened: 4, cleared: 2, confirmed: 2 });
      expect(rep.people.find((p) => p.id === w.user)!.sanctions).toEqual({ cleared: 1, confirmed: 1 });
      expect(rep.people.find((p) => p.id === omar)!.sanctions).toEqual({ cleared: 1, confirmed: 1 });
      expect(rep.total.sanctions).toEqual({ cleared: 2, confirmed: 2 });
      expect(Object.keys(rep.sanctions).sort()).toEqual(['cleared', 'confirmed', 'opened']);   // counts only
    });
    await as(other, async (tx) => { expect((await ownerReports(tx, RANGE)).sanctions).toEqual({ opened: 0, cleared: 0, confirmed: 0 }); });   // another company's matches are never counted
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
