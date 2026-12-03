import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerDb } from '../../../tools/dev/testkit.ts';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import type { Tx } from '@spot/db';
import { chooseOption as chooseRaw, convertCompany, enterRate, fxWarnings, getComparison, listRates, rateFor, runComparison } from '../src/service/index.ts';

/** These tests are not about the coverage question (see coverage-confirm.db.test.ts): their quotes do not state where the rate stops, so they answer Yes. */
const chooseOption = (tx: Tx, actor: string, rfqId: string, optionId: string, ack: string[] = [], o: { now?: Date } = {}) => chooseRaw(tx, actor, rfqId, optionId, ack, { coverage: { answer: 'yes' }, ...o });


const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => { await cleanup(worlds); });
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const D = (n: number) => new Date(NOW.getTime() - n * 3_600_000);   // n hours before NOW (an entry time)
const seed = (tx: Tx, w: World, base: string, quote: string, rate: number, asOf: string, enteredAt = '2026-11-01T00:00:00Z') =>
  tx.query(`INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by, entered_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [base, quote, rate, asOf, w.user, enteredAt]);

async function compareWith(tx: Tx, w: World, currency: string, total = 1000) {
  const rfq = await mkRfq(tx, w, 'FCL', { extra: { incoterm: null } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id;
  await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, charges, warnings, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'lump_sum', $5, 30, '2027-01-31', '[]', '[]', 'received', 'read', 'likely', $6)`, [rfq.id, lane, await mkPartner(tx, {}), currency, total, D(1).toISOString()]);
  await runComparison(tx, actor(w), rfq.id, { now: NOW });
  const o = (await tx.query(`SELECT * FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [rfq.id])).rows[0]!;
  return { rfq, o };
}

describe('entering rates', () => {
  it('enters, keeps who and when, and a later entry for the same day wins while history is kept', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const a = await enterRate(tx, actor(w), { base: 'usd', quote: 'qar', rate: 3.6, asOf: '2026-11-10', note: 'QCB 10 Nov' }, { now: new Date('2026-11-10T09:00:00Z') });
      expect(a).toMatchObject({ base: 'USD', quote: 'QAR', rate: 3.6, asOf: '2026-11-10', enteredBy: 'Sara Coordinator', note: 'QCB 10 Nov' });
      await enterRate(tx, actor(w), { base: 'USD', quote: 'QAR', rate: 3.64, asOf: '2026-11-10' }, { now: new Date('2026-11-10T10:00:00Z') });
      await enterRate(tx, actor(w), { base: 'USD', quote: 'QAR', rate: 3.65, asOf: '2026-11-05' }, { now: new Date('2026-11-10T11:00:00Z') });
      const l = await listRates(tx, { now: NOW });
      expect(l.latest).toHaveLength(1);
      expect(l.latest[0]).toMatchObject({ rate: 3.64, asOf: '2026-11-10', ageDays: 2, stale: false });
      expect(l.history).toHaveLength(3);
      expect(l.history.find((h) => h.rate === 3.6)!.replaced).toBe(true);
      expect(l.currencies.some((c) => c.code === 'QAR')).toBe(true);
      expect(l.maxAgeDays).toBe(7);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'fx.entered'`)).rowCount).toBe(3);
      expect((await rateFor(tx, 'QAR', 'USD', '2026-11-12', { now: NOW }))!.rate).toBeCloseTo(1 / 3.64, 8);
      expect((await rateFor(tx, 'USD', 'QAR', '2026-11-08', { now: NOW }))!.rate).toBe(3.65);   // the rate in force on that day
      expect(await rateFor(tx, 'USD', 'EUR', '2026-11-12', { now: NOW })).toBeNull();
      expect((await convertCompany(tx, 100, 'USD', 'QAR', { now: NOW }))!.amount).toBeCloseTo(364, 6);
    });
  });
  it('the app role can never change or delete a rate', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => { await enterRate(tx, actor(w), { base: 'USD', quote: 'QAR', rate: 3.64, asOf: '2026-11-10' }, { now: NOW }); });
    await expect(as(w, (tx) => tx.query(`UPDATE fx_rate SET rate = 9`))).rejects.toThrow(/permission denied/);
    await expect(as(w, (tx) => tx.query(`DELETE FROM fx_rate`))).rejects.toThrow(/permission denied/);
  });
  it('refuses what is not sane', async () => {
    const w = await world(worlds);
    const bad = (i: Record<string, unknown>, re: RegExp) => as(w, (tx) => enterRate(tx, actor(w), { base: 'USD', quote: 'QAR', rate: 3.64, asOf: '2026-11-10', ...i } as never, { now: NOW })).then(() => { throw new Error('accepted'); }, (e: Error) => expect(e.message).toMatch(re));
    await bad({ rate: 0 }, /more than zero/);
    await bad({ rate: -1 }, /more than zero/);
    await bad({ rate: Number.NaN }, /more than zero/);
    await bad({ rate: 2e6 }, /not sane/);
    await bad({ rate: 1e-12 }, /too small/);
    await bad({ quote: 'USD' }, /different/);
    await bad({ quote: 'QA' }, /3-letter/);
    await bad({ quote: 'ZZZ' }, /not one Spot knows/);
    await bad({ asOf: '2026-11-13' }, /future/);
    await bad({ asOf: '2026-02-30' }, /as a date/);
    await bad({ asOf: 'yesterday' }, /as a date/);
    await bad({ note: 'x'.repeat(201) }, /too long/);
    await expect(as(w, (tx) => enterRate(tx, 'system:x', { base: 'USD', quote: 'QAR', rate: 1, asOf: '2026-11-10' }, { now: NOW }))).rejects.toThrow(/person/);
    expect((await as(w, (tx) => listRates(tx, { now: NOW }))).history).toHaveLength(0);
  });
  it('another company never sees or uses a rate', async () => {
    const a = await world(worlds), b = await world(worlds);
    await as(a, (tx) => enterRate(tx, actor(a), { base: 'USD', quote: 'QAR', rate: 3.64, asOf: '2026-11-10' }, { now: NOW }));
    await as(b, async (tx) => {
      expect((await listRates(tx, { now: NOW })).latest).toHaveLength(0);
      expect(await convertCompany(tx, 100, 'USD', 'QAR', { now: NOW })).toBeNull();
      const { o } = await compareWith(tx, b, 'QAR');
      expect(o.price).toBeNull();
    });
  });
});

describe('compare uses the company rates', () => {
  it('ignores the old global ref_fx_rate', async () => {
    const w = await world(worlds);
    await ownerDb().query(`INSERT INTO ref_fx_rate (base, quote, rate, valid_from, source) VALUES ('QAR','USD',0.5,'2026-01-01','test-fx') ON CONFLICT DO NOTHING`);
    try {
      await as(w, async (tx) => {
        const { o } = await compareWith(tx, w, 'QAR');
        expect(o.price).toBeNull();
        expect(o.incomplete_reasons[0]).toMatchObject({ code: 'no_rate', component: 'freight' });
        expect(o.rank).toBeNull();
      });
    } finally { await ownerDb().query(`DELETE FROM ref_fx_rate WHERE source = 'test-fx'`); }
  });
  it('a fresh rate: ranked, records the rate it used, no warning', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await seed(tx, w, 'QAR', 'USD', 0.275, '2026-11-12');
      const { o, rfq } = await compareWith(tx, w, 'QAR', 3640);
      expect(Number(o.price)).toBeCloseTo(1001, 6);
      expect(o.rank).toBe(1);
      expect(o.components.fx).toEqual([{ base: 'QAR', quote: 'USD', rate: 0.275, as_of: '2026-11-12', entered_by: 'Sara Coordinator', age_days: 0, stale: false }]);
      expect(o.warnings.filter((x: { code: string }) => x.code === 'fx_stale')).toHaveLength(0);
      const view = await getComparison(tx, rfq.id);
      expect(view.options[0]!.components.fx).toHaveLength(1);
    });
  });
  it('exactly 7 days old: no warning; 8 days: a non-blocking warning stored on the option, in the comparison and on the quotation draft', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await seed(tx, w, 'QAR', 'USD', 0.275, '2026-11-05');   // 7 days before NOW (2026-11-12)
      const { o } = await compareWith(tx, w, 'QAR', 3640);
      expect(o.warnings.some((x: { code: string }) => x.code === 'fx_stale')).toBe(false);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      await seed(tx, w2, 'QAR', 'USD', 0.275, '2026-11-04');   // 8 days
      const { o, rfq } = await compareWith(tx, w2, 'QAR', 3640);
      const warn = o.warnings.find((x: { code: string }) => x.code === 'fx_stale');
      expect(warn).toMatchObject({ code: 'fx_stale', from: 'compare', text: 'Exchange rate QAR to USD is 8 days old (limit 7): check it.', params: { pairs: 'QAR>USD', oldest_as_of: '2026-11-04', max_age_days: '7' } });
      // it still ranks, and it is still the suggestion (nothing blocks)
      expect(o).toMatchObject({ complete: true, eligible: true, suggested: true, rank: 1 });
      expect((await getComparison(tx, rfq.id)).options[0]!.warnings.some((x) => x.code === 'fx_stale')).toBe(true);
      // chosen: the quotation draft carries it
      await chooseOption(tx, actor(w2), rfq.id, o.id, []);
      const fw = await fxWarnings(tx, o.id, { now: NOW });
      expect(fw).toHaveLength(1);
      expect(fw[0]!.code).toBe('fx_stale');
      // later the limit moves: a wider limit clears it for the draft
      await tx.query(`UPDATE company_setting SET fx_max_age_days = 30`);
      expect(await fxWarnings(tx, o.id, { now: NOW })).toHaveLength(0);
    });
  });
  it('the limit is the company\'s own, and via USD a stale leg warns', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET fx_max_age_days = 3, quote_currency = 'QAR'`);
      await seed(tx, w, 'EUR', 'USD', 1.1, '2026-11-01');
      await seed(tx, w, 'USD', 'QAR', 3.64, '2026-11-12');
      const { o } = await compareWith(tx, w, 'EUR', 1000);
      expect(Number(o.price)).toBeCloseTo(4004, 4);
      expect(o.components.fx.map((r: { base: string; stale: boolean }) => `${r.base}:${r.stale}`)).toEqual(['EUR:true', 'USD:false']);
      expect(o.warnings.find((x: { code: string }) => x.code === 'fx_stale').params).toMatchObject({ pairs: 'EUR>USD', oldest_as_of: '2026-11-01', max_age_days: '3' });
    });
  });
  it('no rate still means not ranked, as before', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { o } = await compareWith(tx, w, 'SEK');
      expect(o).toMatchObject({ price: null, rank: null, suggested: false, complete: false });
      expect(o.incomplete_reasons[0]).toMatchObject({ code: 'no_rate' });
      expect(o.components.fx).toEqual([]);
    });
  });
});
