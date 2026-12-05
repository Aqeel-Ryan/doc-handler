// FAILURE-BEHAVIOUR.md: file storage is down when a partner's reply arrives with files. The reply (its text and the quote read from it) is kept;
// each file that passed its checks is recorded as 'not_stored' with the reason, instead of the whole reply failing and being lost.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FILE_NOT_STORED, recordPartnerReply, startSourcing, type ReplyDeps } from '../src/service/index.ts';
import { addPlaces, appDb, bytes, cleanup, FakeStore, fakeScanner, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));

class DownStore extends FakeStore { override async put(): Promise<{ versionId: null }> { throw new Error('connect ECONNREFUSED 127.0.0.1:4576'); } }

describe('partner reply while file storage is down', () => {
  it('the reply and its quote are kept; the files are marked not stored with the reason; the person is told in the timeline', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], language: 'en', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const deps: ReplyDeps = { readReply: readerReturning(quoteRead()), store: new DownStore(), scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 2 * 3_600_000) };
      const r = await recordPartnerReply(tx, {
        rfqId: rfq.id, partnerId: partner, from: 'rates@han.example', subject: 'Re: rate', body: 'USD 1850 per 40HC, 28 days.', messageId: '<down@han.example>', receivedAt: new Date(NOW.getTime() + 3_600_000),
        attachments: [{ filename: 'rates.pdf', mime: 'application/pdf', bytes: bytes('%PDF-1.4 rates') }, { filename: 'virus.pdf', mime: 'application/pdf', bytes: bytes('EICAR') }],
      }, deps);
      expect(r).toMatchObject({ duplicate: false, outcome: 'quote' });
      expect(r.files).toEqual([
        { id: expect.any(String), filename: 'rates.pdf', status: 'not_stored', reason: FILE_NOT_STORED },
        expect.objectContaining({ filename: 'virus.pdf', status: 'refused_malware' }),   // the scan still comes first
      ]);
      expect((await tx.query(`SELECT body FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0].body).toBe('USD 1850 per 40HC, 28 days.');
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote WHERE reply_id = $1`, [r.replyId])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT filename, status, object_key, scan FROM partner_reply_file WHERE reply_id = $1 ORDER BY filename`, [r.replyId])).rows).toEqual([
        { filename: 'rates.pdf', status: 'not_stored', object_key: null, scan: 'storage: unavailable' },
        expect.objectContaining({ filename: 'virus.pdf', status: 'refused_malware', object_key: null }),
      ]);
      const tl = (await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'partner.replied'`, [rfq.id])).rows[0].data;
      expect(tl).toMatchObject({ files: 0, files_refused: 2 });
    });
  });
});
