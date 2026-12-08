// Round 4.0: the reading checks on image-read figures, through the reply service and the view the price step reads (withImageChecks), with a database.
// LEARNING.md section 8 test 8 (a holding identity moves the rate to "Confirmed by arithmetic"; a broken one forces review), the second reading kept as a mark only, and the far flag (fewer than 3 earlier
// confirmed quotes: no flag). Nothing changes the quote's figures or its total.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonReader, JsonTask, Viewer } from '@spot/kernel';
import type { PartnerReplyRead } from '@spot/sourcing';
import { enterQuoteByHand, listQuotes, recordPartnerReply, startSourcing, type ReplyDeps, type ReplyInput } from '@spot/sourcing/service';
import { imageReadView, markImageRead } from '@spot/intake/service';
import { addPlaces, appDb, cleanup, FakeStore, fakeScanner, H, markSent, mkPartner, mkRfq, NOW, readerReturning, route, totalFor, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { makeReadImages, SECOND_EXTRA_IMAGE_TASK, VISION_READ_TASK, VISION_SECOND_TASK, withImageChecks, imageReadState } from '../src/index.ts';
import { jpeg, sheet } from './kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];

function twoReader(first: unknown, second: unknown): JsonReader & { tasks: JsonTask[] } {
  const r = { id: 'fake', failures: 0, tasks: [] as JsonTask[], async readJson(t: JsonTask) { r.tasks.push(t); return t.name === VISION_SECOND_TASK ? second : first; } };
  return r;
}
const NOTHING = null as unknown as PartnerReplyRead;
async function imageQuote(tx: Tx, w: World, first: unknown, second: unknown, o: { receivedAt?: Date } = {}) {
  const rfq = await mkRfq(tx, w, 'FCL');
  const partner = await mkPartner(tx, { name: `Han River ${Math.random()}`, emails: [`rates-${Math.random()}@han.example`], routes: [route('CN', 'QA')] });
  const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
  await markSent(tx, drafted.find((d) => d.partnerId === partner)?.messageId ?? drafted[0]!.messageId, NOW);
  const reader = twoReader(first, second);
  const d: ReplyDeps = { readReply: readerReturning(NOTHING), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 2 * H), readImages: makeReadImages(reader) };
  const from = ((await tx.query(`SELECT emails[1] AS e FROM freight_partner WHERE id = $1`, [partner])).rows[0]!.e) as string;
  const input: ReplyInput = { rfqId: rfq.id, partnerId: partner, from, subject: 'Re: rate', body: 'Please see the attached sheet.', messageId: `<m-${Math.random()}@han.example>`, receivedAt: o.receivedAt ?? new Date(NOW.getTime() + H), attachments: [{ filename: 'rates.jpg', mime: 'image/jpeg', bytes: jpeg() }] };
  await recordPartnerReply(tx, input, d);
  const q = (await listQuotes(tx, rfq.id)).find((x) => x.partner_id === partner)!;
  return { rfq, partner, reader, q };
}
const charge = (o: Record<string, unknown>) => ({ section: 'freight', label: 'Ocean freight', currency: 'USD', amount: 1850, basis: 'per_container', basis_said: '40HC', qty: 0, stated_total: 0, all_in: false, part: false, evidence: '', ...o });
/** The person the checks are shown to (round 5.0: the far flag counts only RFQs this viewer may see). */
const me = (w: World): Viewer => ({ userId: w.user, role: 'coordinator' });
const snapshot = async (tx: Tx, id: string) => (await tx.query(`SELECT * FROM partner_quote WHERE id = $1`, [id])).rows[0];

describe('rule 7 (b) on a partner\'s image price (section 8 test 8)', () => {
  it('a holding identity moves the rate to "Confirmed by arithmetic" with the sum; the person must still tick; nothing on the quote changes; no second reading is spent', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const read = sheet({ charges: [charge({ qty: 2, stated_total: 3700, all_in: true, evidence: 'Ocean freight USD 1850 x 2 = USD 3700' })] });
      const { q, reader } = await imageQuote(tx, w, read, sheet({ unit_amount: 999 }));
      expect(reader.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK]);
      const before = await snapshot(tx, q.id);
      const [shown] = await withImageChecks(tx, [q], me(w));
      expect(shown!.image_checks).toEqual({ arithmetic: { rate: { sum: '1,850 x 2 = 3,700' }, lines: [], broken: [] }, readingsDiffer: null, far: false });
      expect(await snapshot(tx, q.id)).toEqual(before);
      expect(before).toMatchObject({ image_confirmed_by: null, read_from_image: true, confidence: 'unsure' });   // grouping only: the tick is still needed
    });
  });
  it('a broken identity is said ("does not add up"), the rate stays with the rest, and the second reading is made', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const read = sheet({ charges: [charge({ qty: 2, stated_total: 3800, all_in: true, evidence: 'Ocean freight USD 1850 x 2 = USD 3800' })] });
      const { q, reader } = await imageQuote(tx, w, read, read);
      expect(reader.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK, VISION_SECOND_TASK]);
      const [shown] = await withImageChecks(tx, [q], me(w));
      expect(shown!.image_checks!.arithmetic).toEqual({ rate: null, lines: [], broken: [{ label: 'Ocean freight', sum: '1,850 x 2 = 3,700', stated: '3,800' }] });
      expect(shown!.image_checks!.readingsDiffer).toEqual([]);   // the two readings agree
    });
  });
});

describe('the second reading on the stored quote', () => {
  it('two readings differing: the field is flagged, the quote keeps the first reading\'s figures and total; it counts against its own cap', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { q, reader } = await imageQuote(tx, w, sheet(), sheet({ unit_amount: 1580, price_evidence: 'Shanghai to Hamad 40HC USD 1580 per container' }));
      expect(reader.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK, VISION_SECOND_TASK]);
      expect(Number(q.unit_amount)).toBe(1850);
      expect(q.evidence).toMatchObject({ two_readings: 'unit_amount' });
      const [shown] = await withImageChecks(tx, [q], me(w));
      expect(shown!.image_checks!.readingsDiffer).toEqual(['unit_amount']);
      expect(JSON.stringify(shown)).not.toMatch(/1580/);
      const first = await imageReadState(tx, new Date(NOW.getTime() + 3 * H));
      const second = await imageReadState(tx, new Date(NOW.getTime() + 3 * H), 'second');
      expect(second.limit).toBe(first.limit);   // the same daily number, counted apart
      expect(SECOND_EXTRA_IMAGE_TASK).toBe('vision-read-second:image');
    });
  });
  it('the second reading\'s cap reached: no second reading and no mark, the first reading stands', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 1`);
      await tx.query(`INSERT INTO llm_usage (tenant_id, task, model, status, at) VALUES (app_current_tenant(), $1, 'm', 'ok', $2)`, [VISION_SECOND_TASK, new Date(NOW.getTime() + 1.5 * H)]);
      const { q, reader } = await imageQuote(tx, w, sheet(), sheet({ unit_amount: 1580 }));
      expect(reader.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK]);
      expect(q.evidence?.two_readings).toBeUndefined();
      expect(Number(q.unit_amount)).toBe(1850);
    });
  });
});

describe('far from earlier confirmed quotes on this lane', () => {
  async function earlier(tx: Tx, w: World, amounts: number[], o: { lane?: Record<string, unknown>; at?: Date; currency?: string } = {}) {
    for (const a of amounts) {
      const rfq = await mkRfq(tx, w, 'FCL', o.lane ? { lane: o.lane } : {});
      const p = await mkPartner(tx, { routes: [route('CN', 'QA')] });
      await enterQuoteByHand(tx, `user:${w.user}`, rfq.id, p, { currency: o.currency ?? 'USD', unit_amount: a, unit: 'per_container', receivedAt: o.at ?? new Date(NOW.getTime() - 10 * 24 * H) }, { totalFor, now: NOW });
    }
  }
  it('fewer than 3 earlier confirmed quotes: no flag, however far the figure', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await earlier(tx, w, [900, 950]);
      const { q } = await imageQuote(tx, w, sheet(), sheet());
      expect((await withImageChecks(tx, [q], me(w)))[0]!.image_checks!.far).toBe(false);
    });
  });
  it('3 earlier confirmed quotes of the same lane and the figure more than 40% from their median: flagged; the quote and its total are untouched', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await earlier(tx, w, [1000, 1100, 1200]);
      const { q } = await imageQuote(tx, w, sheet(), sheet());
      const before = await snapshot(tx, q.id);
      const [shown] = await withImageChecks(tx, [q], me(w));
      expect(shown!.image_checks!.far).toBe(true);
      expect(Object.keys(shown!.image_checks!)).toEqual(['arithmetic', 'readingsDiffer', 'far']);   // no median, no figure, no advice
      expect(await snapshot(tx, q.id)).toEqual(before);
      expect(Number(shown!.unit_amount)).toBe(1850);
      expect(shown!.total_amount).toEqual(before.total_amount);
    });
  });
  it('[far-visible] only RFQs the VIEWER may see count (round 5.0, decision 12): 3 confirmed quotes on another coordinator\'s RFQs are not counted; the flag is worked out per viewer', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const other = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, 'Omar Coordinator', 'coordinator', 'omar') RETURNING id`, [`omar-${Math.random()}@far.test`])).rows[0]!.id as string;
      await earlier(tx, w, [1000, 1100, 1200]);
      const theirs = (await tx.query(`SELECT DISTINCT rfq_id FROM partner_quote WHERE status = 'received'`)).rows.map((r) => r.rfq_id as string);
      await tx.query(`UPDATE rfq SET assignee_id = $2, created_by_id = NULL, forwarded_by_id = NULL, requested_by_id = NULL, passed_from_id = NULL WHERE id = ANY($1::uuid[])`, [theirs, other]);   // the three earlier RFQs are Omar's
      const { q } = await imageQuote(tx, w, sheet(), sheet());
      expect((await withImageChecks(tx, [q], me(w)))[0]!.image_checks!.far).toBe(false);   // Sara may not see Omar's RFQs: nothing to compare with
      expect((await withImageChecks(tx, [q], { userId: other, role: 'coordinator' }))[0]!.image_checks!.far).toBe(true);   // Omar sees his own three
      await tx.query(`UPDATE rfq SET assignee_id = NULL WHERE id = ANY($1::uuid[])`, [theirs]);   // unassigned RFQs are visible to every coordinator (decision 12)
      expect((await withImageChecks(tx, [q], me(w)))[0]!.image_checks!.far).toBe(true);
      expect((await withImageChecks(tx, [q], { userId: w.user, role: 'admin' }))[0]!.image_checks!.far).toBe(false);   // the Admin sees no RFQ
    });
  });
  it('within 40%: no flag', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await earlier(tx, w, [1500, 1600, 1700]);
      const { q } = await imageQuote(tx, w, sheet(), sheet());
      expect((await withImageChecks(tx, [q], me(w)))[0]!.image_checks!.far).toBe(false);
    });
  });
  it('only the same lane, unit and currency, the last 180 days, and person-confirmed quotes count', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await earlier(tx, w, [1000, 1100, 1200], { lane: { destLocode: 'AEJEA', destText: 'Jebel Ali' } });   // another lane
      await earlier(tx, w, [1000, 1100, 1200], { lane: { equipment: { containerType: '20GP', count: 1 } } });   // another container
      await earlier(tx, w, [1000, 1100, 1200], { currency: 'EUR' });
      await earlier(tx, w, [1000, 1100, 1200], { at: new Date(NOW.getTime() - 200 * 24 * H) });   // too old
      // three unconfirmed image quotes of the same lane are not history
      for (let i = 0; i < 3; i++) await imageQuote(tx, w, sheet({ unit_amount: 1000, price_evidence: 'Shanghai to Hamad 40HC USD 1000 per container' }), null, { receivedAt: new Date(NOW.getTime() - 24 * H) });
      const { q } = await imageQuote(tx, w, sheet(), sheet());
      expect((await withImageChecks(tx, [q], me(w)))[0]!.image_checks!.far).toBe(false);
    });
  });
  it('a quote not read from an image, or already confirmed, carries no checks', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const p = await mkPartner(tx, { routes: [route('CN', 'QA')] });
      await enterQuoteByHand(tx, `user:${w.user}`, rfq.id, p, { currency: 'USD', unit_amount: 1850, unit: 'per_container' }, { totalFor, now: NOW });
      const [shown] = await withImageChecks(tx, await listQuotes(tx, rfq.id), me(w));
      expect(shown!.image_checks).toBeUndefined();
    });
  });
});

describe('the customer\'s request image: rule 7 (b) and the second reading on the RFQ', () => {
  it('a figure whose own sentence holds a sum goes in "Confirmed by arithmetic" with the sum; a figure the second reading gave otherwise is flagged; the values are unchanged', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await markImageRead(tx, rfq.id, [
        { name: 'weight_kg', value: 24000, evidence: '2 x 12,000 kg = 24,000 kg', attachmentId: null, filename: 'order.jpg' },
        { name: 'container_count', value: 2, evidence: '2 x 40HC', attachmentId: null, filename: 'order.jpg', readings: 'differ' },
        { name: 'goods', value: 'ceramic tiles', evidence: 'ceramic tiles', attachmentId: null, filename: 'order.jpg' },
      ], 'system:intake');
      const v = (await imageReadView(tx, rfq.id, true))!;
      const by = Object.fromEntries(v.fields.map((f) => [f.name, f]));
      expect(by.weight_kg).toMatchObject({ group: 'proved', proofHow: 'arithmetic', proof: '2 x 12,000 = 24,000', value: 24000, readingsDiffer: false });
      expect(by.container_count).toMatchObject({ group: 'need', proofHow: null, readingsDiffer: true, value: 2 });
      expect(by.goods).toMatchObject({ group: 'need', readingsDiffer: false });
      expect(v.confirmed).toBe(false);   // the person's one tick still confirms every group
      const other = (await imageReadView(tx, rfq.id, false))!;   // a person who may not edit the RFQ: no sentence, no sum
      expect(other.fields.find((f) => f.name === 'weight_kg')!.proof).toBeNull();
    });
  });
});
