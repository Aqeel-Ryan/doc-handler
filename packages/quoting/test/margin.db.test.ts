import { afterAll, describe, expect, it } from 'vitest';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import type { Tx } from '@spot/db';
import { createMarginRule, deleteMarginRule, listMarginRules, marginPreview, minimumMarginWarning, QuotingError, reorderMarginRules, suggestMargin, updateMarginRule } from '../src/service/index.ts';

const worlds: string[] = [];
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const a = (w: World) => `user:${w.user}`;
const ready = addPlaces();

describe('margin suggestion: the first enabled rule by position, else the company default', () => {
  it('matches mode, origin country, destination country and customer; skips disabled; falls back to the default (12)', async () => {
    await ready;
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');   // CN -> QA, FCL
      const cust = (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.customer_id as string;
      // a new company has NO default markup, and MARSA supplies none: nothing is suggested
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toEqual({ pct: null, source: 'none', defaultPct: null, mode: 'FCL' });
      expect(await marginPreview(tx, rfq.id)).toMatchObject({ suggestion: { pct: null, source: 'none' }, price: null, result: null, below: false });
      await tx.query(`UPDATE company_setting SET default_margin_pct = 12`);   // the Owner sets a default
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 12, source: 'default', mode: 'FCL' });
      const air = await createMarginRule(tx, a(w), { mode: 'AIR', marginPct: 20 });
      const off = await createMarginRule(tx, a(w), { mode: 'FCL', marginPct: 5, enabled: false });
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ source: 'default' });   // AIR does not match, the FCL rule is off
      const china = await createMarginRule(tx, a(w), { mode: 'FCL', originCountry: 'cn', destCountry: 'QA', marginPct: 9.5, note: 'China FCL' });
      const s = await suggestMargin(tx, { rfqId: rfq.id });
      expect(s).toMatchObject({ pct: 9.5, source: 'rule', ruleId: china.id, note: 'China FCL', defaultPct: 12 });
      const mine = await createMarginRule(tx, a(w), { customerId: cust, marginPct: 7 });
      expect((await suggestMargin(tx, { rfqId: rfq.id })).ruleId).toBe(china.id);   // order decides
      await reorderMarginRules(tx, a(w), [mine.id, air.id, off.id, china.id]);
      expect(await suggestMargin(tx, { rfqId: rfq.id })).toMatchObject({ pct: 7, ruleId: mine.id });
      await updateMarginRule(tx, a(w), mine.id, { enabled: false });
      expect((await suggestMargin(tx, { rfqId: rfq.id })).ruleId).toBe(china.id);
      await deleteMarginRule(tx, a(w), china.id);
      expect((await suggestMargin(tx, { rfqId: rfq.id })).source).toBe('default');
      const list = await listMarginRules(tx);
      expect(list.map((r) => r.position)).toEqual([1, 2, 3]);
      expect(list.find((r) => r.id === mine.id)).toMatchObject({ customerName: expect.any(String), enabled: false });
      expect((await tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'margin_rule.%'`)).rowCount).toBe(7);
    });
  });
  it('refuses a margin outside 0..100, a bad country or mode, a missing customer, a bad reorder', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await expect(createMarginRule(tx, a(w), { marginPct: 100 })).rejects.toBeInstanceOf(QuotingError);
      await expect(createMarginRule(tx, a(w), { marginPct: -1 })).rejects.toThrow(/percent/);
      await expect(createMarginRule(tx, a(w), {})).rejects.toThrow(/Give the markup on cost/);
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

describe('the minimum-margin warning is a warning, per mode, off by default', () => {
  it('warns under the minimum of that mode only', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      expect(await minimumMarginWarning(tx, 'FCL', 1)).toBeNull();
      await tx.query(`UPDATE company_setting SET min_margin_pct = '{"FCL": 10, "AIR": null}'`);
      expect(await minimumMarginWarning(tx, 'FCL', 8)).toBe('A markup on cost of 8% is below the company’s minimum of 10% for FCL. You can still go on.');
      expect(await minimumMarginWarning(tx, 'FCL', 10)).toBeNull();
      expect(await minimumMarginWarning(tx, 'AIR', 1)).toBeNull();
      expect(await minimumMarginWarning(tx, 'LCL', 1)).toBeNull();
    });
  });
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
      await tx.query(`UPDATE company_setting SET min_margin_pct = '{"FCL": 15}', default_margin_pct = 12`);
      expect(await marginPreview(tx, rfq.id)).toMatchObject({ cost: { amount: 1000, currency: 'USD' }, price: 1120, minimum: 15, below: true, suggestion: { pct: 12, source: 'default' } });
    });
  });
});
