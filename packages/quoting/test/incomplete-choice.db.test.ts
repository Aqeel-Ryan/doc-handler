import { personSaysNotIncluded } from './dest-answer-kit.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterQuoteByHand, correctQuote } from '@spot/sourcing/service';
import { MemoryObjectStore } from '@spot/storage';
import { extractText } from '@spot/filetext';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, totalFor, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import type { Mode } from '@spot/sourcing';
import type { Tx } from '@spot/db';
import { draftQuotation, getComparison, quotationHtml, runComparison, QuotingError } from '../src/service/index.ts';
import { chooseWithCoverage as chooseOption } from './choose-kit.ts';
import { chromePath, pdfEngineAvailable, renderQuotePdf, closePdfEngine } from '../src/pdf/index.ts';
import { markupResult } from '../src/margin/price.ts';

/** These tests are not about the coverage question (see coverage-confirm.db.test.ts): their quotes do not state where the rate stops, so they answer Yes. */


const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => { await cleanup(worlds); });
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const store = new MemoryObjectStore();
const render = async () => new TextEncoder().encode('%PDF-1.4 test pdf');
const deps = { store, render, now: NOW };

async function rfqAt(tx: Tx, w: World, mode: Mode, extra: Record<string, unknown> = {}) {
  const rfq = await mkRfq(tx, w, mode, { extra: { incoterm: null, ...extra } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
/** A read quote (source 'read') priced as a lump sum. */
async function readQuote(tx: Tx, rfqId: string, partnerId: string, total: number, o: { valid?: string; charges?: unknown[]; routing?: string | null } = {}) {
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  const id = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, charges, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, $5, $6, $7, 'received', 'read', 'likely', $8) RETURNING id`,
    [rfqId, lane, partnerId, total, o.valid ?? '2027-01-31', o.routing ?? null, JSON.stringify(o.charges ?? []), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0]!.id as string;
  await personSaysNotIncluded(tx, rfqId, id);   // round 5.0: not about the destination-charges question (dest-answer-kit.ts)
}
const options = (tx: Tx, rfqId: string) => tx.query(`SELECT * FROM quote_option WHERE rfq_id = $1 AND status = 'current' ORDER BY price NULLS LAST, id`, [rfqId]).then((r) => r.rows);
const hand = { currency: 'USD', unit_amount: 1000, unit: 'lump_sum' as const, valid_until: '2027-01-31', transit_days: 30 };
const handDeps = { totalFor, now: NOW };

describe('an incomplete option can be chosen, only with the acknowledgement', () => {
  async function fobFreightOnly(tx: Tx, w: World) {
    const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
    const [a, b] = [await mkPartner(tx, { name: 'Freight Only' }), await mkPartner(tx, { name: 'Full Lines' })];
    await readQuote(tx, rfq.id, a, 800);
    await readQuote(tx, rfq.id, b, 1000, { charges: [{ section: 'destination', label: 'THC', currency: 'USD', amount: 300, basis: 'flat', total: 300 }] });
    await runComparison(tx, actor(w), rfq.id, { now: NOW });
    const rows = await options(tx, rfq.id);
    return { rfq, inc: rows.find((r) => r.partner_names[0] === 'Freight Only')!, ok: rows.find((r) => r.partner_names[0] === 'Full Lines')! };
  }

  it('an incomplete option is never the suggestion and never ranked above a complete one, however cheap', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { inc, ok } = await fobFreightOnly(tx, w);
      expect(Number(inc.price)).toBeLessThan(Number(ok.price));
      expect(inc).toMatchObject({ complete: false, suggested: false, rank: null, eligible: true });
      expect(ok).toMatchObject({ complete: true, suggested: true, rank: 1 });
      const view = await getComparison(tx, ok.rfq_id);
      expect(view.options.map((o) => o.partners[0])).toEqual(['Full Lines', 'Freight Only']);   // the complete one first
      expect(view.options.find((o) => !o.complete)).toMatchObject({ choosable: true, unpriced: [{ component: 'destination', text: 'Destination charges are not priced' }] });
    });
  });

  it('choosing without the acknowledgement is refused (422 refused) with the list of what is not priced; nothing is chosen', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, inc } = await fobFreightOnly(tx, w);
      const err = await chooseOption(tx, actor(w), rfq.id, inc.id).catch((e) => e);
      expect(err).toBeInstanceOf(QuotingError);
      expect(err).toMatchObject({ code: 'refused', params: { missing: ['destination'], unpriced: [{ component: 'destination', text: 'Destination charges are not priced' }] } });
      expect(err.message).toMatch(/acknowledge that destination charges are not priced/);
      await expect(chooseOption(tx, actor(w), rfq.id, inc.id, ['origin'])).rejects.toMatchObject({ code: 'refused' });
      await expect(chooseOption(tx, actor(w), rfq.id, inc.id, [])).rejects.toMatchObject({ code: 'refused' });
      expect((await tx.query(`SELECT chosen_option_id, chosen_ack FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ chosen_option_id: null, chosen_ack: null });
    });
  });

  it('after the acknowledgement it is chosen at its priced cost; the acknowledgement is stored and the timeline says who and what', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, inc } = await fobFreightOnly(tx, w);
      const res = await chooseOption(tx, actor(w), rfq.id, inc.id, ['destination'], { now: NOW });
      expect(res).toMatchObject({ price: 800, acknowledged: ['destination'], changed: true });
      const row = (await tx.query(`SELECT chosen_option_id, chosen_ack, stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!;
      expect(row.stage).toBe('quote');
      expect(row.chosen_ack).toMatchObject({ by: actor(w), at: NOW.toISOString(), option_id: inc.id, components: ['destination'], reasons: ['part_missing:destination'] });
      const ev = (await tx.query(`SELECT actor, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.acknowledged'`, [rfq.id])).rows;
      expect(ev).toHaveLength(1);
      expect(ev[0]!.actor).toBe(actor(w));
      expect(ev[0]!.data).toMatchObject({ components: ['destination'], by: actor(w), option_id: inc.id });
      expect((await getComparison(tx, rfq.id)).acknowledgement).toMatchObject({ by: actor(w), components: ['destination'] });
      // component names and reason codes both count; choosing a complete option clears the acknowledgement
      await chooseOption(tx, actor(w), rfq.id, inc.id, ['part_missing']);
      const ok = (await options(tx, rfq.id)).find((r) => r.complete)!;
      await chooseOption(tx, actor(w), rfq.id, ok.id);
      expect((await tx.query(`SELECT chosen_ack FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_ack).toBeNull();
    });
  });

  it('an ineligible option cannot be chosen, even with the acknowledgement (expired, via a hub under direct-only, routing not stated under direct-only, leaves early, arrives late)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer', readyDate: '2026-12-20', neededBy: '2027-01-10' });
      await tx.query(`UPDATE rfq SET transshipment_pref = 'direct_only' WHERE id = $1`, [rfq.id]);
      const names = ['Expired', 'ViaHub', 'NotStated', 'Early', 'Late'];
      const ps = await Promise.all(names.map((n) => mkPartner(tx, { name: n })));
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id;
      const mk = (p: string, o: { valid?: string; routing?: string | null; etd?: string | null; transit?: number }) => tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, etd, valid_until, routing, status, source, received_at)
         VALUES (app_current_tenant(), $1, $2, $3, 'USD', 800, 'lump_sum', 800, $4, $5, $6, $7, 'received', 'read', $8)`, [rfq.id, lane, p, o.transit ?? 20, o.etd ?? null, o.valid ?? '2027-02-01', o.routing === undefined ? 'direct' : o.routing, new Date(NOW.getTime() - 3_600_000).toISOString()]);
      await mk(ps[0]!, { valid: '2026-11-01' }); await mk(ps[1]!, { routing: 'via_hub' }); await mk(ps[2]!, { routing: null });
      await mk(ps[3]!, { etd: '2026-12-01' }); await mk(ps[4]!, { etd: '2026-12-25', transit: 40 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      expect(rows).toHaveLength(5);
      for (const r of rows) {
        expect(r).toMatchObject({ complete: false, eligible: false });
        await expect(chooseOption(tx, actor(w), rfq.id, r.id, ['destination', 'part_missing'])).rejects.toMatchObject({ code: 'refused', message: expect.stringMatching(/not eligible/) });
      }
      expect((await getComparison(tx, rfq.id)).options.every((o) => !o.choosable)).toBe(true);
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).toBeNull();
    });
  });

  it('an option whose freight cannot be priced, or EXW for a seller, cannot be chosen with any acknowledgement', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'EXW', customerRole: 'seller' });
      await readQuote(tx, rfq.id, await mkPartner(tx, { name: 'P' }), 800);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      await expect(chooseOption(tx, actor(w), rfq.id, o.id, ['origin', 'destination', 'freight', 'ask_what_to_price', 'all'])).rejects.toMatchObject({ code: 'refused' });
    });
  });

  it('a comparison run again keeps the acknowledged choice only while every unpriced component is still acknowledged', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, inc } = await fobFreightOnly(tx, w);
      await chooseOption(tx, actor(w), rfq.id, inc.id, ['destination'], { now: NOW });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const again = (await options(tx, rfq.id)).find((r) => !r.complete)!;
      expect((await tx.query(`SELECT chosen_option_id, chosen_ack FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toMatchObject({ chosen_option_id: again.id, chosen_ack: { components: ['destination'] } });
      // the RFQ becomes an EXW import: the origin is unpriced too, and it was not acknowledged: the choice goes
      await tx.query(`UPDATE rfq SET incoterm = 'EXW' WHERE id = $1`, [rfq.id]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await tx.query(`SELECT chosen_option_id, chosen_ack FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ chosen_option_id: null, chosen_ack: null });
    });
  });
});

describe('the quotation from an incomplete option states what is not included, in English and Arabic', async () => {
  const available = chromePath() ? await pdfEngineAvailable() : false;
  async function chosenIncomplete(tx: Tx, w: World, language: 'en' | 'ar' | 'both', acked = ['destination']) {
    const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
    await readQuote(tx, rfq.id, await mkPartner(tx, { name: 'Quetzalcoatl Freight Only' }), 1000);
    await runComparison(tx, actor(w), rfq.id, { now: NOW });
    const inc = (await options(tx, rfq.id))[0]!;
    await chooseOption(tx, actor(w), rfq.id, inc.id, acked, { now: NOW });
    const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 12, language, showRouting: false }, deps);
    return { rfq, made };
  }

  it('sell = the priced cost plus the markup as usual; the exclusion is stored and stated in the mail and the PDF page, in each language', async () => {
    for (const language of ['en', 'ar', 'both'] as const) {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const { rfq, made } = await chosenIncomplete(tx, w, language);
        expect(made.quotation).toMatchObject({ cost: 1000, marginPct: 12, sell: 1120, profit: 120, marginOfSellPct: 10.71, exclusions: [{ component: 'destination', code: 'not_included' }] });
        expect(markupResult(1000, 12).sell).toBe(made.quotation.sell);
        const stored = (await tx.query(`SELECT exclusions FROM customer_quote WHERE rfq_id = $1`, [rfq.id])).rows[0]!.exclusions;
        expect(stored).toEqual([{ component: 'destination', code: 'not_included' }]);
        const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0]!.body as string;
        const html = await quotationHtml(tx, made.quotation.id);
        if (language !== 'ar') { expect(body).toContain('Destination charges not included'); expect(html).toContain('Destination charges not included'); }
        if (language !== 'en') { expect(body).toContain('رسوم الوجهة غير مشمولة'); expect(html).toContain('رسوم الوجهة غير مشمولة'); }
        if (language === 'en') { expect(body).not.toContain('رسوم'); expect(html).not.toContain('رسوم الوجهة'); }
        if (language === 'ar') { expect(body).not.toContain('Destination charges not included'); expect(html).not.toContain('Destination charges not included'); }
        expect(body).not.toMatch(/origin charges/i);
        expect(body).not.toMatch(/Quetzalcoatl|1,000\.00|markup|margin|10\.71/i);   // still no cost, markup or partner in the mail
      });
    }
  });

  it('a complete option has no exclusion line anywhere', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      await readQuote(tx, rfq.id, await mkPartner(tx, { name: 'Full' }), 1000, { charges: [{ section: 'destination', label: 'THC', currency: 'USD', amount: 300, basis: 'flat', total: 300 }] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await chooseOption(tx, actor(w), rfq.id, (await options(tx, rfq.id))[0]!.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 10, language: 'both', showRouting: false }, deps);
      expect(made.quotation.exclusions).toEqual([]);
      const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0]!.body as string;
      expect(body).not.toMatch(/not included|غير مشمول|Please note/);
      expect(await quotationHtml(tx, made.quotation.id)).not.toMatch(/not included|غير مشمول/);
    });
  });

  it('a company wording with no {{exclusions}} still states them (appended)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`INSERT INTO email_template (tenant_id, kind, language, subject, body) VALUES (app_current_tenant(), 'quotation', 'en', 'Our price {{reference}}', 'Price {{price}} until {{valid_until}}.')`);
      const { made } = await chosenIncomplete(tx, w, 'en');
      const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0]!.body as string;
      expect(body).toMatch(/^Price USD 1,120\.00 until .*\.\n\nPlease note:\n- Destination charges not included$/);
    });
  });

  it('is refused when what is not priced was not acknowledged (the choice made some other way) and when the option can never be quoted', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq } = await chosenIncomplete(tx, w, 'en');
      await tx.query(`UPDATE rfq SET chosen_ack = NULL WHERE id = $1`, [rfq.id]);
      await expect(draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 12, language: 'en', showRouting: false }, deps)).rejects.toThrow(/not acknowledged/);
      await tx.query(`UPDATE rfq SET chosen_ack = '{"components": ["origin"]}' WHERE id = $1`, [rfq.id]);
      await expect(draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 12, language: 'en', showRouting: false }, deps)).rejects.toThrow(/not acknowledged/);
    });
  });

  it('walks every component state: the PDF page and the mail never claim a component that was not priced', async () => {
    // EXW buyer needs origin, freight and destination: every subset of what is priced
    const states = [[], ['origin'], ['destination'], ['origin', 'destination']] as const;
    const want: Record<string, string[]> = { '': ['origin', 'destination'], origin: ['destination'], destination: ['origin'], 'origin,destination': [] };
    for (const priced of states) {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'EXW', customerRole: 'buyer' });
        const charges = priced.map((s) => ({ section: s, label: `${s} charge`, currency: 'USD', amount: 100, basis: 'flat', total: 100 }));
        await readQuote(tx, rfq.id, await mkPartner(tx, { name: 'P' }), 1000, { charges });
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        const o = (await options(tx, rfq.id))[0]!;
        const missing = want[priced.join(',')]!;
        expect(o.complete).toBe(missing.length === 0);
        if (missing.length) await chooseOption(tx, actor(w), rfq.id, o.id, missing); else await chooseOption(tx, actor(w), rfq.id, o.id);
        const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 10, language: 'both', showRouting: false }, deps);
        expect(made.quotation.exclusions.map((e) => e.component)).toEqual(missing);
        const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0]!.body as string;
        const html = await quotationHtml(tx, made.quotation.id);
        const text = `${body}\n${html.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')}`;
        for (const [c, en, ar] of [['origin', 'Origin charges not included', 'رسوم المنشأ غير مشمولة'], ['destination', 'Destination charges not included', 'رسوم الوجهة غير مشمولة']] as const) {
          expect(text.includes(en), `${priced.join('+') || 'nothing'}: ${c} en`).toBe(missing.includes(c));
          expect(text.includes(ar), `${priced.join('+') || 'nothing'}: ${c} ar`).toBe(missing.includes(c));
        }
        // nothing is ever stated as INCLUDED: with the exclusion phrases taken out, no word about inclusion is left
        expect(text.replace(/not included/gi, ' ').replace(/غير مشمول[ةه]?/g, ' ')).not.toMatch(/\bincluded\b|\bincludes\b|\binclusive\b|شامل|مشمول/i);
      });
    }
  });

  const run = available ? it : it.skip;
  run('the real PDF of an incomplete option says the destination is not included (English; the Arabic page has Arabic text and no English sentence)', async () => {
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      await readQuote(tx, rfq.id, await mkPartner(tx, { name: 'P' }), 1000);
      await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      await chooseOption(tx, actor(w2), rfq.id, (await options(tx, rfq.id))[0]!.id, ['destination']);
      for (const language of ['en', 'ar', 'both'] as const) {
        const made = await draftQuotation(tx, actor(w2), rfq.id, { validUntil: '2099-12-31', marginPct: 12, language, showRouting: false }, { store, render: renderQuotePdf, now: NOW });
        const key = (await tx.query(`SELECT pdf_key FROM customer_quote WHERE id = $1`, [made.quotation.id])).rows[0]!.pdf_key as string;
        const text = ((await extractText({ filename: 'q.pdf', mime: 'application/pdf', bytes: await store.get(key) })) as { text?: string }).text ?? '';
        expect(text).toContain('1,120.00');
        if (language === 'ar') expect(text).not.toContain('Destination charges not included'); else expect(text.replace(/\s+/g, ' ')).toContain('Destination charges not included');
        if (language !== 'en') expect(text).toMatch(/[\u0600-\u06FF\uFB50-\uFEFF]/);
      }
    });
    await closePdfEngine();
  });
});

describe('owner 2026-12-08: a charge whose quantity the RFQ does not state makes the option incomplete; the quotation states it as not included', () => {
  const handling = { section: 'destination', label: 'Handling', currency: 'USD', amount: 8, basis: 'per_pallet' };
  async function palletOption(tx: Tx, w: World) {
    const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
    await readQuote(tx, rfq.id, await mkPartner(tx, { name: 'Zanzibar Pallets' }), 1000, { charges: [{ section: 'destination', label: 'THC', currency: 'USD', amount: 300, basis: 'flat', total: 300 }, handling] });
    await runComparison(tx, actor(w), rfq.id, { now: NOW });
    return { rfq, o: (await options(tx, rfq.id))[0]! };
  }
  it('choosing it needs the acknowledgement (the item "charges" or its code); refused without, with the charges listed', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, o } = await palletOption(tx, w);
      expect(o).toMatchObject({ complete: false, rank: null, suggested: false });
      const err = await chooseOption(tx, actor(w), rfq.id, o.id).catch((e) => e);
      expect(err).toMatchObject({ code: 'refused', params: { missing: ['charges'], unpriced: [{ component: 'charges', codes: ['charge_qty_missing'], text: 'Charges whose quantity the RFQ does not state are not priced: Handling (destination)', charges: [{ label: 'Handling', section: 'destination' }] }] } });
      expect(err.message).toMatch(/acknowledge that charges whose quantity the RFQ does not state are not priced: Handling \(destination\)\. It will be stated as not included/);
      await expect(chooseOption(tx, actor(w), rfq.id, o.id, ['destination'])).rejects.toMatchObject({ code: 'refused' });
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, ['charges'], { now: NOW });
      expect(res).toMatchObject({ price: 1300, acknowledged: ['charges'] });
      expect((await tx.query(`SELECT chosen_ack FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_ack).toMatchObject({ components: ['charges'], reasons: ['charge_qty_missing:charges'], charges: [{ label: 'Handling', section: 'destination' }] });
      await chooseOption(tx, actor(w), rfq.id, o.id, ['charge_qty_missing'], { now: NOW });   // the code counts too
      // a comparison run again keeps the acknowledged choice while the same charge is still unpriced
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).not.toBeNull();
    });
  });
  it('the quotation states each such charge as not included, in the mail and the PDF page, in English and Arabic; the priced components are not claimed missing', async () => {
    for (const language of ['en', 'ar', 'both'] as const) {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const { rfq, o } = await palletOption(tx, w);
        await chooseOption(tx, actor(w), rfq.id, o.id, ['charges'], { now: NOW });
        const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 10, language, showRouting: false }, deps);
        expect(made.quotation.exclusions).toEqual([{ component: 'charges', code: 'charge_not_included', label: 'Handling', section: 'destination' }]);
        expect(made.quotation.sell).toBe(1430);
        const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0]!.body as string;
        const html = await quotationHtml(tx, made.quotation.id);
        if (language !== 'ar') { expect(body).toContain('- Handling not included (its quantity was not stated)'); expect(html).toContain('Handling not included (its quantity was not stated)'); }
        if (language !== 'en') { expect(body).toContain('- Handling غير مشمولة (لم تُذكر كميتها)'); expect(html).toContain('Handling غير مشمولة (لم تُذكر كميتها)'); }
        expect(body).not.toMatch(/Destination charges not included|رسوم الوجهة غير مشمولة/);
        expect(body).not.toMatch(/Zanzibar/);
      });
    }
  });
  it('a line a person typed under freight with no quantity counts (it is added to the freight); entering the count on the RFQ makes the option complete with no exclusion', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'CFR', customerRole: 'seller' });
      const p = await mkPartner(tx, { name: 'Phone Partner' });
      await enterQuoteByHand(tx, actor(w), rfq.id, p, { ...hand, covers: { origin: true, freight: true, destination: false }, hand_charges: [{ section: 'freight', label: 'Pallet fee', amount: 5, currency: 'USD', basis: 'per_pallet' }] } as never, handDeps);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o).toMatchObject({ complete: false });
      expect(o.incomplete_reasons).toEqual([expect.objectContaining({ code: 'charge_qty_missing', component: 'freight', params: { label: 'Pallet fee', what: 'pallet_count', section: 'freight' } })]);
      await tx.query(`UPDATE rfq_lane SET equipment = equipment || '{"pallets": 10}'::jsonb WHERE rfq_id = $1`, [rfq.id]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const again = (await options(tx, rfq.id))[0]!;
      expect(again).toMatchObject({ complete: true, suggested: true, price: 1050 });
      await chooseOption(tx, actor(w), rfq.id, again.id, [], { now: NOW });
      const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 10, language: 'en', showRouting: false }, deps);
      expect(made.quotation.exclusions).toEqual([]);
    });
  });
});

describe('a hand-entered price says what it covers', () => {
  async function handQuote(tx: Tx, w: World, term: string, role: 'buyer' | 'seller', body: Record<string, unknown>) {
    const rfq = await rfqAt(tx, w, 'FCL', { incoterm: term, customerRole: role });
    const p = await mkPartner(tx, { name: 'Phone Partner' });
    await enterQuoteByHand(tx, actor(w), rfq.id, p, { ...hand, ...body } as never, handDeps);
    await runComparison(tx, actor(w), rfq.id, { now: NOW });
    return { rfq, o: (await options(tx, rfq.id))[0]! };
  }
  it('freight is ticked by default: FOB for a buyer is then incomplete (destination), EXW lacks origin and destination', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, o } = await handQuote(tx, w, 'FOB', 'buyer', {});
      expect((await tx.query(`SELECT covers FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows[0]!.covers).toEqual({ origin: false, freight: true, destination: false });
      expect(o).toMatchObject({ complete: false });
      expect(o.incomplete_reasons.map((r: { component: string }) => r.component)).toEqual(['destination']);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const { o } = await handQuote(tx, w2, 'EXW', 'buyer', {});
      expect(o.incomplete_reasons.map((r: { component: string }) => r.component)).toEqual(['origin', 'destination']);
    });
  });
  it('FOB / buyer: ticking the destination makes it complete at the typed price, not added twice', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { o } = await handQuote(tx, w, 'FOB', 'buyer', { covers: { origin: false, freight: true, destination: true } });
      expect(o).toMatchObject({ complete: true, suggested: true });
      expect(Number(o.price)).toBe(1000);
      expect(o.components.destination).toMatchObject({ state: 'priced', from: 'covered', amount: null });
    });
  });
  it('FOB / buyer: a destination charge line makes it complete and is added to the price', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { o } = await handQuote(tx, w, 'FOB', 'buyer', { hand_charges: [{ section: 'destination', label: 'THC', amount: 250, currency: 'USD', basis: 'flat' }] });
      expect(o).toMatchObject({ complete: true });
      expect(Number(o.price)).toBe(1250);
      expect(o.components.destination).toMatchObject({ state: 'priced', from: 'quote', amount: 250 });
    });
  });
  it('EXW / buyer: complete only with origin and destination both covered (ticks or lines)', async () => {
    const cases: Array<[Record<string, unknown>, boolean, number]> = [
      [{ covers: { origin: true, freight: true, destination: false } }, false, 1000],
      [{ covers: { origin: true, freight: true, destination: true } }, true, 1000],
      [{ covers: { origin: true, freight: true, destination: false }, hand_charges: [{ section: 'destination', label: 'THC', amount: 100, currency: 'USD', basis: 'flat' }] }, true, 1100],
      [{ hand_charges: [{ section: 'origin', label: 'Trucking', amount: 60, currency: 'USD', basis: 'flat' }, { section: 'destination', label: 'THC', amount: 100, currency: 'USD', basis: 'flat' }] }, true, 1160],
    ];
    for (const [body, complete, price] of cases) {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const { o } = await handQuote(tx, w, 'EXW', 'buyer', body);
        expect(o.complete, JSON.stringify(body)).toBe(complete);
        if (complete) expect(Number(o.price)).toBe(price);
      });
    }
  });
  it('CIF for a seller needs origin and freight; CIF for a buyer needs the destination', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      expect((await handQuote(tx, w, 'CIF', 'seller', {})).o.incomplete_reasons.map((r: { component: string }) => r.component)).toEqual(['origin']);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => { expect((await handQuote(tx, w2, 'CIF', 'seller', { covers: { origin: true, freight: true, destination: false } })).o.complete).toBe(true); });
    const w3 = await world(worlds);
    await as(w3, async (tx) => { expect((await handQuote(tx, w3, 'CIF', 'buyer', {})).o.complete).toBe(false); });
    const w4 = await world(worlds);
    await as(w4, async (tx) => { expect((await handQuote(tx, w4, 'CIF', 'buyer', { covers: { origin: false, freight: true, destination: true } })).o.complete).toBe(true); });
  });
  it('freight and other lines a person typed are added to the freight', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { o } = await handQuote(tx, w, 'CIF', 'seller', { covers: { origin: true, freight: true, destination: false }, hand_charges: [{ section: 'other', label: 'Documents', amount: 40, currency: 'USD', basis: 'flat' }, { section: 'freight', label: 'BAF', amount: 60, currency: 'USD', basis: 'flat' }] });
      expect(Number(o.components.freight.amount)).toBe(1100);
      expect(Number(o.price)).toBe(1100);
    });
  });
  it('invalid input is refused: nothing ticked, a bad line', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const p = await mkPartner(tx, {});
      const go = (b: Record<string, unknown>) => enterQuoteByHand(tx, actor(w), rfq.id, p, { ...hand, ...b } as never, handDeps);
      await expect(go({ covers: { origin: false, freight: false, destination: false } })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/Tick at least one/) });
      await expect(go({ hand_charges: [{ section: 'sky', label: 'x', amount: 5, currency: 'USD' }] })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/line 1/) });
      await expect(go({ hand_charges: [{ section: 'origin', label: '', amount: 5, currency: 'USD' }] })).rejects.toMatchObject({ code: 'invalid' });
      await expect(go({ hand_charges: [{ section: 'origin', label: 'x', amount: -5, currency: 'USD' }] })).rejects.toMatchObject({ code: 'invalid' });
      await expect(go({ hand_charges: [{ section: 'origin', label: 'x', amount: 5, currency: 'DOLLARS' }] })).rejects.toMatchObject({ code: 'invalid' });
    });
  });
  it('correcting a quote can change the boxes and the lines; the old values go to the timeline; the comparison follows', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq } = await handQuote(tx, w, 'FOB', 'buyer', {});
      const qid = (await tx.query(`SELECT id FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id as string;
      const res = await correctQuote(tx, actor(w), qid, { covers: { origin: false, freight: true, destination: true }, hand_charges: [{ section: 'origin', label: 'Trucking', amount: 50, currency: 'USD', basis: 'flat' }] }, { totalFor });
      expect(res.changed.sort()).toEqual(['charges', 'covers']);
      const ev = (await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'quote.corrected'`, [rfq.id])).rows[0]!.data;
      expect(ev.was.covers).toEqual({ origin: false, freight: true, destination: false });
      expect(ev.now.covers).toEqual({ origin: false, freight: true, destination: true });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.complete).toBe(true);
      // the same lines again change nothing; replacing the person's lines leaves lines read from a mail alone
      expect((await correctQuote(tx, actor(w), qid, { hand_charges: [{ section: 'origin', label: 'Trucking', amount: 50, currency: 'USD', basis: 'flat' }] }, { totalFor })).changed).toEqual([]);
      expect((await correctQuote(tx, actor(w), qid, { hand_charges: [] }, { totalFor })).changed).toEqual(['charges']);
    });
  });
});
