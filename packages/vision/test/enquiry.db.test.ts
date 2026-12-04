import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPlaces, appDb, cleanup, withTenant, world } from '../../sourcing/test/service-kit.ts';
import { CAP_MESSAGE, imageReadState, makeReadEnquiryImages, makeReadImages, EXTRA_IMAGE_TASK } from '../src/index.ts';
import { enquiryAnswer, fakeReader, jpeg, sheet } from './kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const noon = new Date('2026-11-12T08:00:00Z');
const imgs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}.jpg`, filename: `p${i}.jpg`, mime: 'image/jpeg', bytes: jpeg(i) }));
const seed = (tx: Tx, n: number, task = 'vision-read') => tx.query(`INSERT INTO llm_usage (tenant_id, task, model, status, at) SELECT app_current_tenant(), $1, 'm', 'ok', '2026-11-12T01:00:00Z'::timestamptz FROM generate_series(1, $2)`, [task, n]);

describe('the daily image cap is shared between partner reads and customer enquiry reads', () => {
  it('images spent on a partner reply count against the enquiry read, and the enquiry read counts against the partner reads', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 5`);
      const partner = makeReadImages(fakeReader(sheet()));
      const enquiry = makeReadEnquiryImages(fakeReader(enquiryAnswer()));
      const pr = await partner(tx, imgs(3), { reader: null, today: noon, lane: { mode: 'FCL', equipment: { container_type: '40HC', count: 2 } }, incoterm: 'FOB', cargo: { weightKg: 24000, volumeCbm: 30 } } as never, { now: noon });
      expect(pr.kind).toBe('read');
      expect((await imageReadState(tx, noon)).used).toBe(2);       // the call's own row is written by the usage sink in production: added here
      await seed(tx, 1);
      const capped = await enquiry(tx, imgs(3), { today: noon }, { now: noon });   // 3 used, 2 left, 3 asked
      expect(capped).toMatchObject({ kind: 'capped', message: CAP_MESSAGE.en });
      expect(capped.files.every((f) => f.status !== 'read')).toBe(true);
      const read = await enquiry(tx, imgs(2), { today: noon }, { now: noon });
      expect(read.kind).toBe('read');
      expect((await tx.query(`SELECT count(*)::int AS n FROM llm_usage WHERE task = $1`, [EXTRA_IMAGE_TASK])).rows[0]!.n).toBe(3);   // 2 from the partner read, 1 from this
      await seed(tx, 1);   // the enquiry call's own row (the sink writes it in production): 5 of 5 used
      const again = await makeReadImages(fakeReader(sheet()))(tx, imgs(1), { reader: null, today: noon, lane: { mode: 'FCL', equipment: {} }, incoterm: null, cargo: {} } as never, { now: noon });
      expect(again.kind).toBe('capped');
    });
  });
  it('cap 0 switches reading off with the plain message in the company\'s language; the reader is not called', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 0`);
      const reader = fakeReader(enquiryAnswer());
      const ar = await makeReadEnquiryImages(reader, 'ar')(tx, imgs(1), { today: noon }, { now: noon });
      expect(ar).toMatchObject({ kind: 'capped', message: CAP_MESSAGE.ar });
      expect(reader.tasks).toHaveLength(0);
    });
  });
});
