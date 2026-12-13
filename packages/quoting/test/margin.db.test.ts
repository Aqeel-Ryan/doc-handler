import { afterAll, describe, expect, it } from 'vitest';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { MemoryObjectStore } from '@spot/storage';
import type { Tx } from '@spot/db';
import { recordSent } from '../src/send/index.ts';
import { editCustomerMargin, getPersonalDefaultMargin, listCustomerMargins, removeCustomerMargin, setPersonalDefaultMargin, createMarginRule, deleteMarginRule, listMarginRules, marginPreview, QuotingError, reorderMarginRules, suggestMargin, rememberQuotedMargin, updateMarginRule } from '../src/service/index.ts';

const worlds: string[] = [];
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const a = (w: World) => `user:${w.user}`;
const ready = addPlaces();

describe('margin suggestion (decision 77): this coordinator\'s customer-and-lane memory, then the customer on any lane, then the personal default, then the company default, else nothing', () => {
  it('follows that order and never reads another coordinator\'s memory', async () => {
    await ready;
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');   // CN -> QA, FCL
      const cust = (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.customer_id as string;
      const lane = (await tx.query(`SELECT mode, coalesce(origin_locode, '') AS o, coalesce(dest_locode, '') AS d FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!;
      // a new company: nothing is remembered, no default: MARSA supplies no figure of its own
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: null, source: 'none', defaultPct: null, mode: 'FCL' });
      expect(await marginPreview(tx, rfq.id)).toMatchObject({ suggestion: { pct: null, source: 'none' }, price: null, result: null, below: false });
      await tx.query(`UPDATE company_setting SET default_margin_pct = 12`);   // the retired company default, still read when it is set
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 12, source: 'company_default' });
      await tx.query(`UPDATE app_user SET default_margin_pct = 9.5 WHERE id = $1`, [w.user]);
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 9.5, source: 'personal_default', defaultPct: 12 });
      // a margin remembered for the customer on ANOTHER lane
      await tx.query(`INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how) VALUES (app_current_tenant(), $1, $2, 'AIR', 'CNSHA', 'QADOH', 7, 'quoted')`, [cust, w.user]);
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 7, source: 'customer' });
      // the same lane wins over the other lane
      await tx.query(`INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 15, 'edited')`, [cust, w.user, lane.mode, lane.o, lane.d]);
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 15, source: 'customer_lane' });
      // the most recent of the customer's other lanes is the second choice
      await tx.query(`DELETE FROM customer_margin WHERE mode = $1`, [lane.mode]);
      await tx.query(`INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how, updated_at) VALUES (app_current_tenant(), $1, $2, 'LCL', 'CNNGB', 'QADOH', 4, 'quoted', now() + interval '1 minute')`, [cust, w.user]);
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 4, source: 'customer' });
      // another coordinator's memory is never read for this RFQ
      const other = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), 'other-' || gen_random_uuid() || '@x.test', 'Other', 'coordinator', 'oth' || substr(gen_random_uuid()::text, 1, 6)) RETURNING id`)).rows[0]!.id as string;
      await tx.query(`INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 33, 'quoted')`, [cust, other, lane.mode, lane.o, lane.d]);
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 4, source: 'customer' });
      // the margin rules no longer take part
      await createMarginRule(tx, a(w), { mode: 'FCL', marginPct: 99 });
      expect((await suggestMargin(tx, { rfqId: rfq.id })).pct).toBe(4);
    });
  });
  it('remembers the margin quoted when a quotation is SENT, for the sender, the customer and the lane (upsert, set_how quoted), and not before', async () => {
    await ready;
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      expect((await tx.query(`SELECT 1 FROM customer_margin`)).rowCount).toBe(0);
      await rememberQuotedMargin(tx, { rfqId: rfq.id, userId: w.user, marginPct: 11.5 });
      await rememberQuotedMargin(tx, { rfqId: rfq.id, userId: w.user, marginPct: 13 });
      const rows = (await tx.query(`SELECT user_id, mode, margin_pct, set_how FROM customer_margin`)).rows;
      expect(rows).toEqual([{ user_id: w.user, mode: 'FCL', margin_pct: 13, set_how: 'quoted' }]);
      expect((await suggestMargin(tx, { rfqId: rfq.id })).source).toBe('customer_lane');
    });
  });
  it('the real send step writes it: a draft or a pending approval writes nothing, the SENT quotation writes the margin quoted', async () => {
    await ready;
    const w = await world(worlds);
    const { draftQuotation } = await import('../src/service/index.ts');
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const oid = (await tx.query(
        `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
         VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzalcoatl Shipping Partner'], 'USD', 1000, true, true, '2027-02-01', 20, 'direct') RETURNING id`, [rfq.id])).rows[0].id as string;
      await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfq.id, oid]);
      const made = await draftQuotation(tx, a(w), rfq.id, { validUntil: '2099-12-31', marginPct: 11.5, language: 'en', showRouting: false }, { store: new MemoryObjectStore(), render: async () => new TextEncoder().encode('%PDF-1.4 test pdf'), now: NOW });
      expect((await tx.query(`SELECT 1 FROM customer_margin`)).rowCount).toBe(0);   // a draft remembers nothing
      await recordSent(tx, { messageId: made.messageId, rfqId: rfq.id, userId: w.user, kind: 'quotation', to: ['buyer@customer.example'], hash: 'h', providerMessageId: null, rfcMessageId: '<q1@spot.test>', rfcMessageIdHash: 'a'.repeat(64), now: NOW });
      const rows = (await tx.query(`SELECT user_id, mode, margin_pct, set_how FROM customer_margin`)).rows;
      expect(rows).toEqual([{ user_id: w.user, mode: 'FCL', margin_pct: 11.5, set_how: 'quoted' }]);
      expect((await suggestMargin(tx, { rfqId: rfq.id })).source).toBe('customer_lane');
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action LIKE 'margin.%'`)).rowCount).toBe(0);
    });
  });
  it('an RFQ with no customer remembers nothing', async () => {
    await ready;
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL', { withCustomer: false });
      await rememberQuotedMargin(tx, { rfqId: rfq.id, userId: w.user, marginPct: 10 });
      expect((await tx.query(`SELECT 1 FROM customer_margin`)).rowCount).toBe(0);
    });
  });
});

describe('a coordinator\'s own margin memory: list, edit, remove and the personal default', () => {
  it('works only on the person\'s own rows, validates 0 to under 100, and the audit entries carry no figure', async () => {
    await ready;
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const cust = (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.customer_id as string;
      const other = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), 'o-' || gen_random_uuid() || '@x.test', 'Other', 'coordinator', 'oth' || substr(gen_random_uuid()::text, 1, 6)) RETURNING id`)).rows[0]!.id as string;
      await rememberQuotedMargin(tx, { rfqId: rfq.id, userId: w.user, marginPct: 10 });
      await rememberQuotedMargin(tx, { rfqId: rfq.id, userId: other, marginPct: 30 });
      const mine = await listCustomerMargins(tx, w.user, cust);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ mode: 'FCL', marginPct: 10, setHow: 'quoted' });
      expect((await listCustomerMargins(tx, other, cust))[0]!.marginPct).toBe(30);
      const edited = await editCustomerMargin(tx, w.user, cust, mine[0]!.id, 8.5);
      expect(edited).toMatchObject({ marginPct: 8.5, setHow: 'edited' });
      await expect(editCustomerMargin(tx, w.user, cust, mine[0]!.id, 100)).rejects.toThrow(/from 0 up to/);
      await expect(editCustomerMargin(tx, w.user, cust, mine[0]!.id, -1)).rejects.toBeInstanceOf(QuotingError);
      const theirs = (await listCustomerMargins(tx, other, cust))[0]!;
      await expect(editCustomerMargin(tx, w.user, cust, theirs.id, 5)).rejects.toThrow(/could not be found/);   // another person's row is invisible
      await expect(removeCustomerMargin(tx, w.user, cust, theirs.id)).rejects.toThrow(/could not be found/);
      expect((await suggestMargin(tx, { rfqId: rfq.id })).pct).toBe(8.5);   // an edit is what is suggested next
      await removeCustomerMargin(tx, w.user, cust, mine[0]!.id);
      expect(await listCustomerMargins(tx, w.user, cust)).toEqual([]);
      expect(await getPersonalDefaultMargin(tx, w.user)).toBeNull();
      expect(await setPersonalDefaultMargin(tx, w.user, 12.345)).toBe(12.35);
      await expect(setPersonalDefaultMargin(tx, w.user, 100)).rejects.toBeInstanceOf(QuotingError);
      await expect(setPersonalDefaultMargin(tx, w.user, 'x')).rejects.toBeInstanceOf(QuotingError);
      expect(await setPersonalDefaultMargin(tx, w.user, null)).toBeNull();
      const audits = (await tx.query(`SELECT action, data FROM audit_entry WHERE action LIKE 'margin.%' ORDER BY id`)).rows;
      expect(audits.map((x) => x.action)).toEqual(['margin.customer_edited', 'margin.customer_removed', 'margin.default_set', 'margin.default_set']);
      expect(JSON.stringify(audits)).not.toMatch(/8\.5|12\.3/);
    });
  });
});

describe('the margin rules (retired from every screen, kept dormant)', () => {
  it('refuses a margin outside 0..100, a bad country or mode, a missing customer, a bad reorder', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await expect(createMarginRule(tx, a(w), { marginPct: 100 })).rejects.toBeInstanceOf(QuotingError);
      await expect(createMarginRule(tx, a(w), { marginPct: -1 })).rejects.toThrow(/percent/);
      await expect(createMarginRule(tx, a(w), {})).rejects.toThrow(/Give the margin on cost/);
      await expect(createMarginRule(tx, a(w), { marginPct: 5, originCountry: 'QAT' })).rejects.toThrow(/two letters/);
      await expect(createMarginRule(tx, a(w), { marginPct: 5, mode: 'SEA' })).rejects.toThrow(/mode/);
      await expect(createMarginRule(tx, a(w), { marginPct: 5, customerId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/customer/);
      const r = await createMarginRule(tx, a(w), { marginPct: 5 });
      await expect(reorderMarginRules(tx, a(w), [r.id, r.id])).rejects.toThrow(/exactly once/);
      await expect(updateMarginRule(tx, a(w), '00000000-0000-4000-8000-000000000000', { marginPct: 5 })).rejects.toThrow(/could not be found/);
    });
  });
  it('rules are one company’s own', async () => {
    const w1 = await world(worlds), w2 = await world(worlds);
    await as(w1, (tx) => createMarginRule(tx, a(w1), { marginPct: 30 }));
    await as(w2, async (tx) => expect(await listMarginRules(tx)).toEqual([]));
  });
});

describe('the preview', () => {
  it('the preview shows the cost of the chosen option and the price at the suggested margin, only for showing', async () => {
    await ready;
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL', { extra: { incoterm: null } });
      expect((await marginPreview(tx, rfq.id)).cost).toBeNull();
      const p = await mkPartner(tx, {});
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id;
      await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount) VALUES (app_current_tenant(), $1, $2, $3, 'USD', 1000, 'lump_sum', 1000)`, [rfq.id, lane, p]);
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      const { runComparison } = await import('../src/service/index.ts');
      const { chooseWithCoverage: chooseOption } = await import('./choose-kit.ts');
      await runComparison(tx, a(w), rfq.id);
      const opt = (await tx.query(`SELECT id FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [rfq.id])).rows[0]!.id;
      await chooseOption(tx, a(w), rfq.id, opt, []);
      await tx.query(`UPDATE company_setting SET default_margin_pct = 12`);
      expect(await marginPreview(tx, rfq.id)).toMatchObject({ cost: { amount: 1000, currency: 'USD' }, price: 1120, minimum: null, below: false, suggestion: { pct: 12, source: 'company_default' } });
    });
  });
});
