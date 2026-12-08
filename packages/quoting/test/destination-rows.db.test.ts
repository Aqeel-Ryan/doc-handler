// Round 5.0 (the owner's order of 9 Dec 2026, with the main session's correction of R1 and S1): one test per row of docs/records/DESTINATION-CHARGES.md, named "[dest-row:<id>]", through the whole flow: the comparison (who prices the destination,
// complete or not, the "Lowest price" mark), the choice (the acknowledgement, a No), and the quotation (its exclusions name exactly what is not priced; a component priced by our tariff is never there).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import { MemoryObjectStore } from '@spot/storage';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { chooseOption, createTariffLine, draftQuotation, getComparison, runComparison } from '../src/service/index.ts';
import { exclusionLines, exclusionText, unpricedItems } from '../src/compare/ack.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM destination_tariff`); }).catch((e) => console.error('CLEANUP', e.message));
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const deps = { store: new MemoryObjectStore(), render: async () => new TextEncoder().encode('%PDF-1.4 test pdf'), now: NOW };
const thc = { locode: 'QAHMD', mode: 'FCL', label: 'Terminal handling', amount: 120, currency: 'USD', basis: 'per_container', validFrom: '2026-01-01', equipmentKey: '40HC' };   // 2 x 40HC: USD 240

/** 2 x 40HC to Hamad (a port). Our customer the buyer under FOB unless said: the destination is ours. With our tariff (USD 240 for this shipment) unless `tariff: false`. */
async function rfqAt(tx: Tx, w: World, o: { tariff?: boolean; incoterm?: string; role?: 'buyer' | 'seller' } = {}) {
  if (o.tariff !== false) await createTariffLine(tx, actor(w), thc);
  const rfq = await mkRfq(tx, w, 'FCL', { extra: { incoterm: o.incoterm ?? 'FOB', customerRole: o.role ?? 'buyer' } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
async function quote(tx: Tx, rfqId: string, name: string, total: number, coverage: unknown, o: { charges?: unknown[]; notes?: string[]; evidence?: Record<string, string> } = {}) {
  const partnerId = await mkPartner(tx, { name });
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  return (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, charge_notes, evidence, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', 'direct', $5, $6, $7, $8, 'received', 'read', 'likely', $9) RETURNING id`,
    [rfqId, lane, partnerId, total, coverage == null ? null : JSON.stringify(coverage), JSON.stringify(o.charges ?? []), JSON.stringify(o.notes ?? []), JSON.stringify(o.evidence ?? {}), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0]!.id as string;
}
const byPartner = async (tx: Tx, rfqId: string, name: string) => (await getComparison(tx, rfqId, { lang: 'en' })).options.find((o) => o.partners[0] === name)!;
const draft = (tx: Tx, w: World, rfqId: string) => draftQuotation(tx, actor(w), rfqId, { validUntil: '2099-12-31', marginPct: 10, language: 'en', showRouting: false }, deps);
/** Choose the option (acknowledging what it does not price, answering the coverage question) and make the quotation: what it states as not included, in English, and its cost. */
async function quoted(tx: Tx, w: World, rfqId: string, name: string, o: { coverage?: { answer: 'yes' } | { answer: 'no'; place: string }; charges?: 'included' | 'not_included' } = {}) {
  const opt = await byPartner(tx, rfqId, name);
  const acks = [...opt.unpriced.filter((u) => !u.ask).map((u) => u.component), ...(o.charges ? [`destination:${o.charges}`] : [])];
  const res = await chooseOption(tx, actor(w), rfqId, opt.id, acks, { now: NOW, coverage: o.coverage ?? { answer: 'yes' } });
  const made = await draft(tx, w, rfqId);
  return { res, cost: made.quotation.cost, exclusions: made.quotation.exclusions, lines: made.quotation.exclusions.map((e) => exclusionText(e, 'en')) };
}

const DOOR = { from: 'port', to: 'door', covers_to: 'Hamad', text: 'door delivery Hamad' };
const P2P = { from: 'port', to: 'port', covers_to: null, text: 'port to port' };
const SHORT = { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true };
const DTHC = [{ section: 'destination', label: 'DTHC', currency: 'USD', amount: 50, basis: 'flat', total: 50 }];
const NOT_INCLUDED = ['Destination charges are NOT included (for the consignee’s account).'];
const INCLUDED = { price: 'USD 900 all in per shipment, DTHC included' };

describe('DESTINATION-CHARGES.md: one test per row (round 5.0)', () => {
  it('[dest-row:N] the destination is not ours (CFR, our customer the seller): nothing priced or stated about it, whatever the partner says and our tariff has', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, { incoterm: 'CFR', role: 'seller' });
      await quote(tx, rfq.id, 'Seller CFR', 1000, P2P, { notes: NOT_INCLUDED, charges: [{ section: 'origin', label: 'OTHC', currency: 'USD', amount: 100, basis: 'flat', total: 100 }] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Seller CFR');
      expect(o).toMatchObject({ complete: true, price: 1100, suggested: true });
      expect(o.components.destination).toMatchObject({ state: 'not_needed' });
      expect((await quoted(tx, w, rfq.id, 'Seller CFR')).exclusions).toEqual([]);
    });
  });

  it('[dest-row:P1] the partner lists destination charges: priced by the partner (its lines), our tariff never added, nothing stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Lines', 800, P2P, { charges: DTHC, notes: NOT_INCLUDED });   // "not included in the rate" beside listed amounts: the amounts price them
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Lines');
      expect(o).toMatchObject({ complete: true, price: 850, suggested: true });
      expect(o.components.destination).toMatchObject({ state: 'priced', from: 'quote', amount: 50 });
      expect(await quoted(tx, w, rfq.id, 'Lines')).toMatchObject({ cost: 850, exclusions: [] });
    });
  });

  it('[dest-row:P2] lines and a stop short: the lines are the charges at the stop; the destination\'s own charges are our tariff (else stated); the delivery is stated; a No on P1 adds only the shown tariff', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Lines Short', 500, SHORT, { charges: DTHC });
      await quote(tx, rfq.id, 'Lines Port', 800, P2P, { charges: DTHC });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Lines Short');
      expect(o).toMatchObject({ complete: false, price: 790, suggested: false, mark: null });
      expect(o.components.destination).toMatchObject({ state: 'priced', from: 'quote', amount: 290 });   // 50 at the stop + our 240 for Hamad's own
      expect(o.components.dest_tariff).toBe(240);
      // P1 (the lines priced at the destination) and a No: they become the charges at the stop; our tariff (240, shown beside the No) is the one move of the cost
      const p1 = await byPartner(tx, rfq.id, 'Lines Port');
      expect(p1).toMatchObject({ complete: true, price: 850 });
      const q = await quoted(tx, w, rfq.id, 'Lines Port', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q.res.price).toBe(1090);
      expect(q).toMatchObject({ cost: 1090, lines: ['Delivery from Jebel Ali to Hamad not included'] });
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2, { tariff: false });
      await quote(tx, rfq.id, 'Lines Short', 500, SHORT, { charges: DTHC });
      await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      const q = await quoted(tx, w2, rfq.id, 'Lines Short', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q).toMatchObject({ cost: 550, lines: ['Destination charges not included', 'Delivery from Jebel Ali to Hamad not included'] });   // never left for the customer to read as included
    });
  });

  /** Rows R and Q: the partner says nothing of the destination charges. Asked by name on choosing; not complete or marked until answered; no answer, no choice; the answer is stored and audited. */
  async function asked(tx: Tx, w: World, rfqId: string, name: string, o: { tariff: boolean; coverage?: unknown }) {
    const opt = await byPartner(tx, rfqId, name);
    expect(opt).toMatchObject({ complete: false, suggested: false, mark: null });
    expect(opt.unpriced).toMatchObject([{ component: 'destination', codes: ['dest_charges_ask'], text: 'The partner’s price does not say whether destination charges at Hamad are included', ask: { dest: 'Hamad', tariff: o.tariff ? '240.00' : null, currency: o.tariff ? 'USD' : null } }]);
    expect(opt.incompleteReasons[0]!.text).toBe('The partner’s price does not say whether destination charges at Hamad are included: say which when you choose it.');
    // the plain "destination" tick is not an answer: refused, nothing chosen
    await tx.query('SAVEPOINT ask');
    await expect(chooseOption(tx, actor(w), rfqId, opt.id, ['destination'], { now: NOW, coverage: { answer: 'yes' } })).rejects.toMatchObject({ code: 'refused', params: { missing: ['destination'] } });
    await tx.query('ROLLBACK TO SAVEPOINT ask');
    return opt;
  }
  const answers = async (tx: Tx, rfqId: string) => ((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]!.coverage_confirmed as Array<{ field?: string; answer: string }>).filter((c) => c.field === 'dest_charges').map((c) => c.answer);

  it('[dest-row:R1] the rate reaches the destination (door), nothing said of the charges, a tariff line: ASKED by name; "Not included" adds our tariff, "Included" keeps the partner\'s price', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      for (const [ans, cost] of [['not_included', 1240], ['included', 1000]] as const) {
        const rfq = await rfqAt(tx, w, { tariff: ans === 'not_included' });   // one tariff line per company (the second RFQ uses the same line)
        await quote(tx, rfq.id, `Door ${ans}`, 1000, DOOR);
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        expect((await asked(tx, w, rfq.id, `Door ${ans}`, { tariff: true })).price).toBe(1000);
        const q = await quoted(tx, w, rfq.id, `Door ${ans}`, { charges: ans });
        expect(q, ans).toMatchObject({ cost, exclusions: [] });
        expect(await answers(tx, rfq.id)).toEqual([ans]);
        expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.dest_charges_confirmed'`, [rfq.id])).rows[0]!.data).toMatchObject({ answer: ans, destination: 'Hamad' });
        expect((await byPartner(tx, rfq.id, `Door ${ans}`)).components.destination).toMatchObject(ans === 'included' ? { state: 'priced', from: 'included' } : { state: 'filled', from: 'tariff', amount: 240 });
      }
    });
  });

  it('[dest-row:R2] reaches, nothing said, no tariff line: ASKED; "Not included" is stated on the quotation; "Included" keeps the partner\'s price', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      for (const [ans, lines] of [['not_included', ['Destination charges not included']], ['included', []]] as const) {
        const rfq = await rfqAt(tx, w, { tariff: false });
        await quote(tx, rfq.id, `Door ${ans}`, 1000, DOOR);
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        await asked(tx, w, rfq.id, `Door ${ans}`, { tariff: false });
        expect(await quoted(tx, w, rfq.id, `Door ${ans}`, { charges: ans }), ans).toMatchObject({ cost: 1000, lines });
      }
    });
  });

  it('[dest-row:I1] the partner says the destination charges are included: priced by the partner, our tariff not added', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Included', 900, P2P, { evidence: INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Included');
      expect(o).toMatchObject({ complete: true, price: 900, suggested: true });
      expect(o.components.destination).toMatchObject({ state: 'priced', from: 'included', amount: null });
      expect(await quoted(tx, w, rfq.id, 'Included')).toMatchObject({ cost: 900, exclusions: [] });
    });
  });

  it('[dest-row:I2] says included and stops short: included means at the stop; the destination\'s own charges are our tariff (else stated); the delivery is stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Included Short', 700, SHORT, { evidence: INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Included Short');
      expect(o).toMatchObject({ complete: false, price: 940, mark: null });
      expect(o.components.destination).toMatchObject({ state: 'priced', from: 'included', amount: 240 });
      const q = await quoted(tx, w, rfq.id, 'Included Short', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q).toMatchObject({ cost: 940, lines: ['Delivery from Jebel Ali to Hamad not included'] });
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2, { tariff: false });
      await quote(tx, rfq.id, 'Included Short', 700, SHORT, { evidence: INCLUDED });
      await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      expect(await quoted(tx, w2, rfq.id, 'Included Short', { coverage: { answer: 'no', place: 'Jebel Ali' } })).toMatchObject({ cost: 700, lines: ['Destination charges not included', 'Delivery from Jebel Ali to Hamad not included'] });
    });
  });

  it('[dest-row:X1] the partner says not included and our tariff has a line: priced by our tariff, never stated as not included (also on a door rate)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Not Incl Door', 1000, DOOR, { notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Not Incl Door');
      expect(o).toMatchObject({ complete: true, price: 1240, suggested: true });
      expect(o.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });
      expect(await quoted(tx, w, rfq.id, 'Not Incl Door')).toMatchObject({ cost: 1240, exclusions: [] });
    });
  });

  it('[dest-row:X2] the partner says not included and our tariff has no line: incomplete, never marked; stated as not included', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, { tariff: false });
      await quote(tx, rfq.id, 'Not Incl', 1000, DOOR, { notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Not Incl');
      expect(o).toMatchObject({ complete: false, price: 1000, suggested: false, mark: null });
      expect(await quoted(tx, w, rfq.id, 'Not Incl')).toMatchObject({ cost: 1000, lines: ['Destination charges not included'] });
    });
  });

  it('[dest-row:E1] port to port where the destination is the port, a tariff line: the words do not say whether the port\'s charges are included: ASKED by name, as R1 and Q1', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      for (const [ans, cost] of [['not_included', 840], ['included', 600]] as const) {
        const rfq = await rfqAt(tx, w, { tariff: ans === 'not_included' });   // one tariff line per company (the second RFQ uses the same line)
        await quote(tx, rfq.id, `Port ${ans}`, 600, P2P);
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        expect((await asked(tx, w, rfq.id, `Port ${ans}`, { tariff: true })).price).toBe(600);
        expect(await quoted(tx, w, rfq.id, `Port ${ans}`, { charges: ans }), ans).toMatchObject({ cost, exclusions: [] });
        expect(await answers(tx, rfq.id)).toEqual([ans]);
        expect((await byPartner(tx, rfq.id, `Port ${ans}`)).components.destination).toMatchObject(ans === 'included' ? { state: 'priced', from: 'included' } : { state: 'filled', from: 'tariff', amount: 240 });
      }
    });
  });

  it('[dest-row:E2] port to port where the destination is the port, no tariff line: ASKED like R2 and Q2 (the words do not settle the port charges either way); "Not included" is stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      for (const [ans, lines] of [['not_included', ['Destination charges not included']], ['included', []]] as const) {
        const rfq = await rfqAt(tx, w, { tariff: false });
        await quote(tx, rfq.id, `Port ${ans}`, 600, P2P);
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        await asked(tx, w, rfq.id, `Port ${ans}`, { tariff: false });
        expect(await quoted(tx, w, rfq.id, `Port ${ans}`, { charges: ans }), ans).toMatchObject({ cost: 600, lines });
      }
    });
  });

  it('[dest-row:S1] stops short, nothing said, a tariff line: our tariff keeps the destination\'s charges; only the delivery is stated; a No never moves the cost (owner item 2 of round 4.0)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Short', 500, SHORT);
      await quote(tx, rfq.id, 'Silent', 700, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const s1 = await byPartner(tx, rfq.id, 'Short');
      expect(s1).toMatchObject({ complete: false, price: 740, mark: null });
      expect(s1.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });
      expect(s1.unpriced[0]).toMatchObject({ component: 'destination', text: 'Delivery from Jebel Ali to Hamad is not priced' });
      // the not-stated rate (Q1) is asked; "Not included: add our tariff (USD 240.00)" with a No to the coverage at the same time: the tariff (shown) is the one move of the cost, only the delivery is stated
      expect(await byPartner(tx, rfq.id, 'Silent')).toMatchObject({ complete: false, price: 700 });
      const q = await quoted(tx, w, rfq.id, 'Silent', { coverage: { answer: 'no', place: 'Jebel Ali' }, charges: 'not_included' });
      expect(q.res.price).toBe(940);
      expect(q.cost).toBe(940);
      expect(q.exclusions).toEqual([{ component: 'destination', code: 'delivery_not_included', from: 'Jebel Ali', to: 'Hamad' }]);
      expect(q.lines).toEqual(['Delivery from Jebel Ali to Hamad not included']);   // never "Destination charges not included": our tariff priced them
    });
  });

  it('[dest-row:S2] stops short, nothing said, no tariff line: "Destination charges not included" and the delivery', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, { tariff: false });
      await quote(tx, rfq.id, 'Short', 500, SHORT);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(await byPartner(tx, rfq.id, 'Short')).toMatchObject({ complete: false, price: 500, mark: null });
      const q = await quoted(tx, w, rfq.id, 'Short', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q).toMatchObject({ cost: 500, lines: ['Destination charges not included', 'Delivery from Jebel Ali to Hamad not included'] });
    });
  });

  it('[dest-row:S3] stops short, the partner says destination charges are not included, a tariff line: our tariff for the destination; the charges at the stop and the delivery stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Short Excl', 500, SHORT, { notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Short Excl');
      expect(o).toMatchObject({ complete: false, price: 740, mark: null });
      expect(o.incompleteReasons.map((r) => r.code).sort()).toEqual(['stop_charges_excluded', 'stops_short']);
      const q = await quoted(tx, w, rfq.id, 'Short Excl', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q).toMatchObject({ cost: 740, lines: ['Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included'] });
    });
      // third W3 review: a stop with NO name ("delivery not included", no place): its own words, never the plain destination wording; our tariff stays in the cost for the destination's own charges
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2);
      await quote(tx, rfq.id, 'Unnamed Excl', 500, { from: null, to: null, covers_to: null, text: 'delivery not included' }, { notes: NOT_INCLUDED });
      await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Unnamed Excl');
      expect(o).toMatchObject({ complete: false, price: 740 });
      expect(o.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });
      const q = await quoted(tx, w2, rfq.id, 'Unnamed Excl', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q.cost).toBe(740);
      expect(q.lines).toEqual(['Destination charges where the rate stops not included', 'Delivery to Hamad not included']);   // already short by its own words: the No adds nothing
      expect(q.lines).not.toContain('Destination charges not included');   // our tariff priced the destination's own charges
    });
    const w3 = await world(worlds);
    await as(w3, async (tx) => {
      const rfq = await rfqAt(tx, w3);
      await quote(tx, rfq.id, 'Unnamed Excl', 500, { from: null, to: null, covers_to: null, text: 'delivery not included' }, { notes: NOT_INCLUDED });
      await runComparison(tx, actor(w3), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Unnamed Excl');
      expect(o.unpriced[0]!.text).toBe('Destination charges where the rate stops are not priced; Delivery to Hamad is not priced');
      // chosen without naming a place (the rate already stops short): the words stay those of the unnamed stop
      const res = await chooseOption(tx, actor(w3), rfq.id, o.id, ['destination'], { now: NOW, coverage: { answer: 'yes' } });
      const made = await draft(tx, w3, rfq.id);
      expect(res.price).toBe(740);
      expect(made.quotation.cost).toBe(740);
      expect(made.quotation.exclusions.map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges where the rate stops not included', 'Delivery to Hamad not included']);
    });
  });

  it('[dest-row:S4] stops short, says not included, no tariff line: the destination\'s charges, the charges at the stop and the delivery stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, { tariff: false });
      await quote(tx, rfq.id, 'Short Excl', 500, SHORT, { notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(await byPartner(tx, rfq.id, 'Short Excl')).toMatchObject({ complete: false, price: 500, mark: null });
      const q = await quoted(tx, w, rfq.id, 'Short Excl', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q).toMatchObject({ cost: 500, lines: ['Destination charges not included', 'Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included'] });
    });
  });

  it('[dest-row:Q1] coverage not stated, a tariff line: ASKED by name (and the coverage question); "Not included" adds our tariff; then "Lowest price, coverage not confirmed" until a person\'s Yes', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Silent', 700, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await asked(tx, w, rfq.id, 'Silent', { tariff: true });
      expect(o.coverageQuestion).toMatchObject({ needed: true, questions: [{ preAnswer: 'yes' }] });
      const q = await quoted(tx, w, rfq.id, 'Silent', { coverage: { answer: 'yes' }, charges: 'not_included' });
      expect(q).toMatchObject({ cost: 940, exclusions: [] });
      expect(await byPartner(tx, rfq.id, 'Silent')).toMatchObject({ complete: true, price: 940, mark: { code: 'lowest_price' } });
    });
  });

  it('[dest-row:Q2] coverage not stated, no tariff line: ASKED; "Not included" is stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, { tariff: false });
      await quote(tx, rfq.id, 'Silent', 700, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(await asked(tx, w, rfq.id, 'Silent', { tariff: false })).toMatchObject({ price: 700, coverageQuestion: { needed: true } });
      expect(await quoted(tx, w, rfq.id, 'Silent', { coverage: { answer: 'yes' }, charges: 'not_included' })).toMatchObject({ cost: 700, lines: ['Destination charges not included'] });
    });
  });

  it('[dest-row:C1] the partner\'s words differ (included and not included): asked (the reason shows it); never our tariff; stated as not included once acknowledged', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Both', 900, P2P, { evidence: INCLUDED, notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Both');
      expect(o).toMatchObject({ complete: false, price: 900, mark: null });
      expect(o.incompleteReasons).toMatchObject([{ code: 'dest_words_differ', component: 'destination', text: expect.stringMatching(/The partner’s words on the destination charges differ/) }]);
      expect(o.unpriced).toMatchObject([{ component: 'destination', codes: ['dest_words_differ'] }]);
      expect(await quoted(tx, w, rfq.id, 'Both')).toMatchObject({ cost: 900, lines: ['Destination charges not included'] });
    });
  });

  it('[dest-row:C2] the words differ and the rate stops short: asked for the charges at the stop; the destination\'s own charges are our tariff (else stated); the delivery stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Both Short', 600, SHORT, { evidence: INCLUDED, notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Both Short');
      expect(o).toMatchObject({ complete: false, price: 840, mark: null });
      expect(o.incompleteReasons.map((r) => r.code).sort()).toEqual(['dest_words_differ', 'stops_short']);
      const q = await quoted(tx, w, rfq.id, 'Both Short', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(q).toMatchObject({ cost: 840, lines: ['Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included'] });
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2, { tariff: false });
      await quote(tx, rfq.id, 'Both Short', 600, SHORT, { evidence: INCLUDED, notes: NOT_INCLUDED });
      await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      expect(await quoted(tx, w2, rfq.id, 'Both Short', { coverage: { answer: 'no', place: 'Jebel Ali' } })).toMatchObject({ cost: 600, lines: ['Destination charges not included', 'Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included'] });
    });
  });

  it('[dest-row:C2] unnamed stop: the words differ and the rate says "delivery not included" with no place: "Destination charges where the rate stops not included", our tariff in the cost', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Unnamed Both', 600, { from: null, to: null, covers_to: null, text: 'delivery not included' }, { evidence: INCLUDED, notes: NOT_INCLUDED });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Unnamed Both');
      expect(o).toMatchObject({ complete: false, price: 840 });
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, ['destination'], { now: NOW, coverage: { answer: 'yes' } });
      const made = await draft(tx, w, rfq.id);
      expect([res.price, made.quotation.cost]).toEqual([840, 840]);
      expect(made.quotation.exclusions.map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges where the rate stops not included', 'Delivery to Hamad not included']);
    });
  });

  it('"Included" and a No in one press (Q1 answered -> I2): the cost moves by exactly our tariff, shown; C1 and a No (-> C2): the same', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Silent', 700, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const q = await quoted(tx, w, rfq.id, 'Silent', { coverage: { answer: 'no', place: 'Jebel Ali' }, charges: 'included' });
      expect([q.res.price, q.cost]).toEqual([940, 940]);   // included at the stop; our 240 for Hamad's own charges
      expect(q.lines).toEqual(['Delivery from Jebel Ali to Hamad not included']);
      expect(await answers(tx, rfq.id)).toEqual(['included']);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2);
      await quote(tx, rfq.id, 'Both', 900, P2P, { evidence: INCLUDED, notes: NOT_INCLUDED });
      await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      expect(await byPartner(tx, rfq.id, 'Both')).toMatchObject({ price: 900 });   // C1: nothing of the destination priced, asked
      const q = await quoted(tx, w2, rfq.id, 'Both', { coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect([q.res.price, q.cost]).toEqual([1140, 1140]);   // C2: our tariff for Hamad's own charges, shown beside the No
      expect(q.lines).toEqual(['Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included']);
    });
  });

  // fourth W3 review: the server side of apps/web/test/no-preview.unit.test.ts: each No transition gives exactly the lines and the cost move the screen shows beside the No (the same values)
  const D = 'Delivery from Jebel Ali to Hamad not included', S = 'Destination charges at Jebel Ali not included', N = 'Destination charges not included';
  const NO_CASES: Array<[string, { tariff: boolean; coverage: unknown; charges?: unknown[]; notes?: string[]; evidence?: Record<string, string>; ans?: 'included' | 'not_included' }, string[], number]> = [
    ['P1-P2', { tariff: true, coverage: P2P, charges: DTHC }, [D], 240],
    ['P1-P2-no-tariff', { tariff: false, coverage: P2P, charges: DTHC }, [N, D], 0],
    ['I1-I2', { tariff: true, coverage: P2P, evidence: INCLUDED }, [D], 240],
    ['C1-C2', { tariff: true, coverage: P2P, evidence: INCLUDED, notes: NOT_INCLUDED }, [S, D], 240],
    ['C1-C2-no-tariff', { tariff: false, coverage: P2P, evidence: INCLUDED, notes: NOT_INCLUDED }, [N, S, D], 0],
    ['X1-S3', { tariff: true, coverage: P2P, notes: NOT_INCLUDED }, [S, D], 0],
    ['X2-S4', { tariff: false, coverage: P2P, notes: NOT_INCLUDED }, [N, S, D], 0],
    ['Q1-included-I2', { tariff: true, coverage: null, ans: 'included' }, [D], 240],
    ['Q1-not-included-S1', { tariff: true, coverage: null, ans: 'not_included' }, [D], 240],   // the 240 is the answer's own "add our tariff" (shown with the answer), not the No's
    ['Q2-not-included-S2', { tariff: false, coverage: null, ans: 'not_included' }, [N, D], 0],
  ];
  for (const [id, c, lines, move] of NO_CASES) {
    it(`the No preview: [no-preview:${id}] the quotation states exactly the lines shown beside the No, and the cost moves by the amount shown`, async () => {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await rfqAt(tx, w, { tariff: c.tariff });
        await quote(tx, rfq.id, 'Partner', 1000, c.coverage, { charges: c.charges, notes: c.notes, evidence: c.evidence });
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        const before = await byPartner(tx, rfq.id, 'Partner');
        const q = await quoted(tx, w, rfq.id, 'Partner', { coverage: { answer: 'no', place: 'Jebel Ali' }, ...(c.ans ? { charges: c.ans } : {}) });
        expect(q.lines, id).toEqual(lines);
        expect(Math.round((q.cost - before.price!) * 100) / 100, id).toBe(move);
      });
    });
  }

  it('a lane with neither a destination name nor a locode: the delivery line is "Delivery to the destination not included", never dropped', () => {
    const items = unpricedItems([{ code: 'stops_short', component: 'destination', params: { dest: '' } }]).items;
    expect(exclusionLines(items).map((e) => exclusionText(e, 'en'))).toEqual(['Delivery to the destination not included']);
  });

  it('the charges question takes ONE answer: "included" and "not included" posted together is refused, nothing chosen or stored', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Silent', 700, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Silent');
      await expect(chooseOption(tx, actor(w), rfq.id, o.id, ['destination:included', 'destination:not_included'], { now: NOW, coverage: { answer: 'yes' } })).rejects.toMatchObject({ code: 'invalid', params: { question: 'dest_charges' } });
      expect(await answers(tx, rfq.id)).toEqual([]);
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).toBeNull();
    });
  });
});
