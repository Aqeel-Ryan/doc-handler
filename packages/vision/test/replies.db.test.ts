import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PartnerReplyRead } from '@spot/sourcing';
import { listReplies, recordPartnerReply, startSourcing, type ReplyDeps, type ReplyInput } from '@spot/sourcing/service';
import { addPlaces, appDb, cleanup, FakeStore, fakeScanner, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { imageReadState, makeReadImages, readPartnerQuoteFromImagesDetailed, EXTRA_IMAGE_TASK } from '../src/index.ts';
import { att, ctx, fakeReader, jpeg, pdfOf, sheet } from './kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];

async function setup(tx: Tx, w: World) {
  const rfq = await mkRfq(tx, w, 'FCL');
  const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
  const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
  await markSent(tx, drafted[0]!.messageId, NOW);
  return { rfq, partner };
}
const input = (s: { rfq: { id: string }; partner: string }, atts: ReplyInput['attachments'], o: Partial<ReplyInput> = {}): ReplyInput => ({ rfqId: s.rfq.id, partnerId: s.partner, from: 'rates@han.example', subject: 'Re: rate', body: 'Please see the attached sheet.', messageId: `<m-${Math.random()}@han.example>`, receivedAt: new Date(NOW.getTime() + 3_600_000), attachments: atts, ...o });
const NOTHING = null as unknown as PartnerReplyRead;
const mk = (text: PartnerReplyRead, vision: unknown, store = new FakeStore()) => {
  const reader = fakeReader(vision);
  const d: ReplyDeps = { readReply: readerReturning(text), store, scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 2 * 3_600_000), readImages: makeReadImages(reader) };
  return { d, reader };
};
const A = (name: string, bytes: Uint8Array, mime: string) => ({ filename: name, mime, bytes });

describe('a reply with a scanned PDF or a photo', () => {
  it('a scanned PDF creates an unsure image-read quote with its file, evidence and per-file status; the assignee is alerted for review', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const { d, reader } = mk(NOTHING, sheet());
      const r = await recordPartnerReply(tx, input(s, [A('rates.pdf', await pdfOf(2), 'application/pdf')]), d);
      expect(r).toMatchObject({ outcome: 'quote', imageRead: 'read' });
      // the reading, then the second, independent reading of the same pages (round 4.0); the quote holds the first reading, the two agree here
      expect(reader.tasks.map((t) => t.name)).toEqual(['vision-read', 'vision-read-second']);
      const q = (await tx.query(`SELECT * FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rows[0]!;
      expect(q).toMatchObject({ read_from_image: true, image_confirmed_by: null, confidence: 'unsure', unit_amount: 1850, read_by: 'model' });
      expect(q.image_files).toEqual([{ id: r.files[0]!.id, filename: 'rates.pdf' }]);
      expect(q.evidence.from_image).toMatch(/image/);
      expect(q.evidence.two_readings).toBe('agree');
      const f = (await tx.query(`SELECT read_status, read_note FROM partner_reply_file WHERE reply_id = $1`, [r.replyId])).rows[0]!;
      expect(f).toMatchObject({ read_status: 'read', read_note: null });
      expect((await tx.query(`SELECT kind FROM alert WHERE rfq_id = $1 AND kind <> 'draft_ready'`, [s.rfq.id])).rows).toEqual([{ kind: 'review_open' }]);
      const view = (await listReplies(tx, s.rfq.id))[0]!;
      expect(view.files[0]).toMatchObject({ read_status: 'read' });
      expect(view.quotes[0]).toMatchObject({ read_from_image: true, image_confirmed_by: null, image_confirmed_at: null });
    });
  });
  it('a photo (JPEG) does the same; the six-image limit lists the sixth as not read', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const { d, reader } = mk(NOTHING, sheet());
      const atts = Array.from({ length: 6 }, (_, i) => A(`p${i + 1}.jpg`, jpeg(i), 'image/jpeg'));
      const r = await recordPartnerReply(tx, input(s, atts), d);
      expect(r.outcome).toBe('quote');
      expect(reader.tasks[0]!.images).toHaveLength(5);
      const rows = (await tx.query(`SELECT filename, read_status, read_note FROM partner_reply_file WHERE reply_id = $1 ORDER BY filename`, [r.replyId])).rows;
      expect(rows.filter((x) => x.read_status === 'read')).toHaveLength(5);
      expect(rows.find((x) => x.filename === 'p6.jpg')).toMatchObject({ read_status: 'not_read', read_note: expect.stringMatching(/^not read: over the limit/) });
    });
  });
  it('text first: a mail whose text already gave a quote does not spend an image read', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const { d, reader } = mk(quoteRead(), sheet());
      const r = await recordPartnerReply(tx, input(s, [A('p.jpg', jpeg(), 'image/jpeg')], { body: 'USD 1850 per 40HC, 28 days.' }), d);
      expect(r).toMatchObject({ outcome: 'quote', imageRead: 'skipped' });
      expect(reader.tasks).toHaveLength(0);
      expect((await tx.query(`SELECT read_from_image FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rows).toEqual([{ read_from_image: false }]);
      expect((await tx.query(`SELECT read_status FROM partner_reply_file WHERE reply_id = $1`, [r.replyId])).rows[0]!.read_status).toBeNull();
    });
  });
  it('an illegible photo: the reply keeps the file, outcome nothing, a note per file and the way to enter by hand', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const { d } = mk(NOTHING, sheet({ legible: false, legibility_note: 'the photo is too blurred to read the numbers' }));
      const r = await recordPartnerReply(tx, input(s, [A('p.jpg', jpeg(), 'image/jpeg')]), d);
      expect(r).toMatchObject({ outcome: 'nothing', imageRead: 'unreadable' });
      const rep = (await tx.query(`SELECT outcome, note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!;
      expect(rep.note).toMatch(/could not be read: the photo is too blurred.*by hand/);
      expect((await tx.query(`SELECT read_status, read_note, status FROM partner_reply_file WHERE reply_id = $1`, [r.replyId])).rows[0]).toMatchObject({ status: 'stored', read_status: 'not_read', read_note: expect.stringMatching(/^not read: the photo is too blurred/) });
      expect((await tx.query(`SELECT 1 FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rowCount).toBe(0);
    });
  });
  it('a capped company: no call, the plain message, files kept, outcome nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 0`);
      const { d, reader } = mk(NOTHING, sheet());
      const r = await recordPartnerReply(tx, input(s, [A('p.jpg', jpeg(), 'image/jpeg')]), d);
      expect(r).toMatchObject({ outcome: 'nothing', imageRead: 'capped' });
      expect(reader.tasks).toHaveLength(0);
      expect((await tx.query(`SELECT note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!.note).toBe('Today’s limit for reading images has been reached. Enter the figures by hand.');
    });
  });
});

describe('the daily cap on image reads', () => {
  const seed = (tx: Tx, n: number, at: string, task = 'vision-read', status = 'ok') => tx.query(`INSERT INTO llm_usage (tenant_id, task, model, status, at) SELECT app_current_tenant(), $2, 'm', $3, $1::timestamptz FROM generate_series(1, $4)`, [at, task, status, n]);
  const noon = new Date('2026-11-12T08:00:00Z');   // 11:00 in Qatar (UTC+3)
  const imgs = (n: number) => Array.from({ length: n }, (_, i) => att(`p${i}.jpg`, jpeg(i)));
  const run = (tx: Tx, n: number, now = noon) => readPartnerQuoteFromImagesDetailed(imgs(n), fakeReader(sheet()), { ...ctx(), cap: { tx, now } });

  it('the 49th and 50th reads are allowed, the 51st is refused; nothing is called when refused', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await seed(tx, 48, '2026-11-12T01:00:00Z');
      expect((await imageReadState(tx, noon)).used).toBe(48);
      expect((await run(tx, 1)).result.kind).toBe('quote');    // 49th
      await seed(tx, 1, '2026-11-12T02:00:00Z');                // the call's own row (the sink writes it in production)
      expect((await run(tx, 1)).result.kind).toBe('quote');    // 50th
      await seed(tx, 1, '2026-11-12T02:00:00Z');
      const reader = fakeReader(sheet());
      const refused = await readPartnerQuoteFromImagesDetailed(imgs(1), reader, { ...ctx(), cap: { tx, now: noon, language: 'ar' } });
      expect(refused.result).toEqual({ kind: 'capped', message: 'تم بلوغ الحد اليومي لقراءة الصور. أدخلوا الأرقام يدوياً.' });
      expect(reader.tasks).toHaveLength(0);
      const en = await readPartnerQuoteFromImagesDetailed(imgs(1), reader, { ...ctx(), cap: { tx, now: noon } });
      expect(en.result).toEqual({ kind: 'capped', message: 'Today’s limit for reading images has been reached. Enter the figures by hand.' });
    });
  });
  it('each image counts: three images with two reads left are refused before the call; a call adds its extra images', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 5`);
      await seed(tx, 3, '2026-11-12T01:00:00Z');
      expect((await run(tx, 3)).result.kind).toBe('capped');
      expect((await run(tx, 2)).result.kind).toBe('quote');
      expect((await tx.query(`SELECT count(*)::int AS n FROM llm_usage WHERE task = $1`, [EXTRA_IMAGE_TASK])).rows[0]!.n).toBe(1);
      expect((await imageReadState(tx, noon)).used).toBe(4);
    });
  });
  it('cap 0 switches reading off; replays and failures-before-midnight do not count; the count resets at the company\'s local midnight', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 2`);
      await seed(tx, 5, '2026-11-12T01:00:00Z', 'vision-read', 'replayed');
      await seed(tx, 5, '2026-11-11T20:59:00Z');            // 23:59 on the 11th in Qatar: yesterday
      await seed(tx, 1, '2026-11-11T21:01:00Z', 'vision-read', 'failed');   // 00:01 on the 12th: today, and a failed call counts
      expect((await imageReadState(tx, noon)).used).toBe(1);
      await seed(tx, 1, '2026-11-12T03:00:00Z');
      expect((await run(tx, 1)).result.kind).toBe('capped');
      expect((await run(tx, 1, new Date('2026-11-13T08:00:00Z'))).result.kind).toBe('quote');   // the next local day
      await tx.query(`UPDATE company_setting SET image_reads_per_day = 0`);
      expect((await run(tx, 1, new Date('2026-11-14T08:00:00Z'))).result.kind).toBe('capped');
    });
  });
  it('counts per company only', async () => {
    const a = await world(worlds, 'Cap A'), b = await world(worlds, 'Cap B');
    await as(a, (tx) => seed(tx, 50, '2026-11-12T01:00:00Z'));
    await as(b, async (tx) => { expect((await imageReadState(tx, noon)).used).toBe(0); expect((await run(tx, 1)).result.kind).toBe('quote'); });
    await as(a, async (tx) => { expect((await run(tx, 1)).result.kind).toBe('capped'); });
  });
});
