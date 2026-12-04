import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import { confirmImageQuote, listQuotes } from '@spot/sourcing/service';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, totalFor, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { getComparison, runComparison } from '../src/service/index.ts';
import { reasonText } from '../src/reasons.ts';
import { chooseWithCoverage as chooseOption } from './choose-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;

async function setup(tx: Tx, w: World) {
  const rfq = await mkRfq(tx, w, 'FCL', { extra: { incoterm: null } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id;
  const q = async (name: string, total: number, image: boolean) => {
    const p = await mkPartner(tx, { name });
    return (await tx.query(
      `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, status, source, confidence, received_at, read_from_image, image_files)
       VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', 'received', 'read', $5, $6, $7, '[]') RETURNING id`,
      [rfq.id, lane, p, total, image ? 'unsure' : 'likely', new Date(NOW.getTime() - 3_600_000).toISOString(), image]).then((r) => r.rows[0]!.id as string));
  };
  return { rfq, cheapImage: await q('Photo Partner', 800, true), dearText: await q('Text Partner', 1000, false) };
}
const option = async (tx: Tx, rfqId: string, name: string) => (await getComparison(tx, rfqId)).options.find((o) => o.partners[0] === name)!;

describe('a quote read from an image in the comparison', () => {
  it('is ineligible (image_unconfirmed), never the suggestion, and choosing it is refused with the reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      await runComparison(tx, actor(w), s.rfq.id, { now: NOW });
      const img = await option(tx, s.rfq.id, 'Photo Partner');
      expect(img).toMatchObject({ eligible: false, suggested: false });
      expect(img.ineligible.map((x) => x.code)).toContain('image_unconfirmed');
      expect(img.ineligibleReason).toMatch(/Read from an image: confirm the figures/);
      expect((await option(tx, s.rfq.id, 'Text Partner')).suggested).toBe(true);   // the dearer text quote is the suggestion
      await expect(chooseOption(tx, actor(w), s.rfq.id, img.id)).rejects.toMatchObject({ code: 'refused', message: expect.stringMatching(/not eligible.*confirm the figures/) });
      expect(reasonText('image_unconfirmed', {}, 'ar')).toMatch(/صورة/);
    });
  });
  it('after a person confirms (who and when recorded) it is an ordinary eligible quote that can be chosen and is cheapest-suggested', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await confirmImageQuote(tx, actor(w), s.cheapImage, undefined, { totalFor, rfqId: s.rfq.id, now: NOW });
      expect(r).toMatchObject({ corrected: false, changed: [] });
      const q = (await listQuotes(tx, s.rfq.id)).find((x) => x.id === s.cheapImage)!;
      expect(q).toMatchObject({ read_from_image: true, image_confirmed_by: w.user, image_confirmed_by_name: 'Sara Coordinator', image_corrected: false });
      expect(q.image_confirmed_at).toEqual(NOW);
      const tl = (await tx.query(`SELECT actor, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'quote.image_confirmed'`, [s.rfq.id])).rows;
      expect(tl).toEqual([{ actor: actor(w), data: { quote_id: s.cheapImage, partner_id: expect.any(String), corrected: false } }]);
      await runComparison(tx, actor(w), s.rfq.id, { now: NOW });
      const img = await option(tx, s.rfq.id, 'Photo Partner');
      expect(img).toMatchObject({ eligible: true, suggested: true });
      await expect(chooseOption(tx, actor(w), s.rfq.id, img.id)).resolves.toBeTruthy();
    });
  });
  it('a correction goes through the same validation as correctQuote and is flagged; a second confirmation is a conflict', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      await expect(confirmImageQuote(tx, actor(w), s.cheapImage, { unit_amount: -5 } as never, { totalFor })).rejects.toMatchObject({ code: 'invalid' });
      expect((await listQuotes(tx, s.rfq.id)).find((x) => x.id === s.cheapImage)!.image_confirmed_by).toBeNull();   // a refused correction confirms nothing
      const r = await confirmImageQuote(tx, actor(w), s.cheapImage, { unit_amount: 850, carrier: 'COSCO' }, { totalFor, now: NOW });
      expect(r).toMatchObject({ corrected: true, changed: expect.arrayContaining(['unit_amount', 'carrier']) });
      const q = (await listQuotes(tx, s.rfq.id)).find((x) => x.id === s.cheapImage)!;
      expect(q).toMatchObject({ unit_amount: 850, carrier: 'COSCO', image_corrected: true, image_confirmed_by: w.user });
      expect((await tx.query(`SELECT data FROM timeline_event WHERE kind = 'quote.image_confirmed'`)).rows[0]!.data).toMatchObject({ corrected: true, fields: expect.arrayContaining(['unit_amount']) });
      await expect(confirmImageQuote(tx, actor(w), s.cheapImage, undefined, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
    });
  });
  it('only a person confirms: a system actor is refused, and a quote that was not read from an image has nothing to confirm', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      await expect(confirmImageQuote(tx, 'system:sourcing', s.cheapImage, undefined, { totalFor })).rejects.toMatchObject({ code: 'refused' });
      await expect(confirmImageQuote(tx, 'system:worker', s.cheapImage, undefined, { totalFor })).rejects.toMatchObject({ code: 'refused' });
      await expect(confirmImageQuote(tx, actor(w), s.dearText, undefined, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
      await expect(confirmImageQuote(tx, actor(w), s.cheapImage, undefined, { totalFor, rfqId: '00000000-0000-0000-0000-000000000000' })).rejects.toMatchObject({ code: 'not_found' });
    });
  });
  it('another company cannot confirm it (not found)', async () => {
    const a = await world(worlds, 'Img A'), b = await world(worlds, 'Img B');
    const s = await as(a, (tx) => setup(tx, a));
    await as(b, async (tx) => { await expect(confirmImageQuote(tx, actor(b), s.cheapImage, undefined, { totalFor })).rejects.toMatchObject({ code: 'not_found' }); });
  });
});
