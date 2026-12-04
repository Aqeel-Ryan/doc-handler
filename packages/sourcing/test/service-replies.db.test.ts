import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PartnerReplyRead } from '../src/contracts.ts';
import {
  correctQuote, draftFollowup, enterQuoteByHand, listQuotes, listReplies, partnerForSender, pasteReply, pickReplyOption, recordPartnerReply, replyFile, rereadReply, startSourcing,
  MAX_FILES, REPLY_BODY_CAP, type ReplyDeps, type ReplyInput,
} from '../src/service/index.ts';
import { addPlaces, appDb, bytes, cleanup, CUSTOMER_STRINGS, FakeStore, fakeScanner, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];

/** A sourced RFQ with one partner whose request a person has sent. */
async function setup(tx: Tx, w: World, o: { language?: 'en' | 'ar' } = {}) {
  const rfq = await mkRfq(tx, w, 'FCL');
  const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], language: o.language ?? 'en', routes: [route('CN', 'QA')] });
  const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
  await markSent(tx, drafted[0]!.messageId, NOW);
  return { rfq, partner, requestId: drafted[0]!.messageId };
}
const input = (s: { rfq: { id: string }; partner: string }, o: Partial<ReplyInput> = {}): ReplyInput => ({ rfqId: s.rfq.id, partnerId: s.partner, from: 'Rates@Han.example', subject: 'Re: rate', body: 'USD 1850 per 40HC, 28 days.', messageId: `<m-${Math.random()}@han.example>`, receivedAt: new Date(NOW.getTime() + 3_600_000), attachments: [], ...o });
const deps = (read: PartnerReplyRead | (() => PartnerReplyRead), store = new FakeStore()): ReplyDeps & { store: FakeStore; readReply: ReturnType<typeof readerReturning> } =>
  ({ readReply: readerReturning(read), store, scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 2 * 3_600_000) });

describe('a reply by mail: stored, capped, deduplicated, linked to the request', () => {
  it('stores the text, links the request, reads the quote with the lane and the RFQ\'s incoterm, writes ONE quote with routing, coverage and the total, stops the chase, tells the assignee', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = deps(quoteRead());
      const r = await recordPartnerReply(tx, input(s, { messageId: '<abc@han.example>' }), d);
      expect(r).toMatchObject({ duplicate: false, outcome: 'quote', truncated: false, files: [] });
      expect(d.readReply.calls).toHaveLength(1);
      expect(d.readReply.calls[0]).toMatchObject({ lane: { mode: 'FCL', equipment: { container_type: '40HC', count: 2 } }, incoterm: 'FOB', subject: 'Re: rate' });
      const rep = (await tx.query(`SELECT * FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!;
      expect(rep).toMatchObject({ rfq_id: s.rfq.id, partner_id: s.partner, request_id: s.requestId, source: 'mail', from_addr: 'rates@han.example', outcome: 'quote', read_by: 'rules', truncated: false, body: 'USD 1850 per 40HC, 28 days.' });
      expect(rep.mail_hash).toBe(createHash('sha256').update('abc@han.example').digest('hex'));
      const q = (await tx.query(`SELECT * FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rows;
      expect(q).toHaveLength(1);
      expect(q[0]).toMatchObject({ partner_id: s.partner, reply_id: r.replyId, currency: 'USD', unit_amount: 1850, unit: 'per_container', total_amount: 3700, transit_days: 28, carrier: 'MSC', routing: 'via_hub', via_port: 'Jebel Ali', status: 'received', source: 'read', confidence: 'likely', read_by: 'rules', entered_by: null });
      expect(q[0]!.coverage).toEqual({ from: 'port', to: 'door', covers_to: 'Doha warehouse', text: 'port to door' });
      expect(q[0]!.lane_id).toBe((await tx.query(`SELECT lane_id FROM rfq_message WHERE id = $1`, [s.requestId])).rows[0]!.lane_id);
      // the request is answered: chasing stops
      expect((await tx.query(`SELECT chase_stopped_at FROM rfq_message WHERE id = $1`, [s.requestId])).rows[0]!.chase_stopped_at).not.toBeNull();
      const tl = (await tx.query(`SELECT actor, automatic, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'partner.replied'`, [s.rfq.id])).rows;
      expect(tl).toHaveLength(1);
      expect(tl[0]).toMatchObject({ actor: 'system:sourcing', automatic: true, data: { partner: 'Han River', outcome: 'quote', currency: 'USD', unit_amount: 1850, total_amount: 3700 } });
      const alerts = (await tx.query(`SELECT user_id, kind, text FROM alert WHERE rfq_id = $1 AND kind <> 'draft_ready'`, [s.rfq.id])).rows;
      expect(alerts).toEqual([{ user_id: w.user, kind: 'partner_replied', text: `${s.rfq.reference}: Han River sent a quote.` }]);
      expect(alerts[0]!.text).not.toMatch(/1850|3700|USD/);   // no amount in an alert
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'partner.reply_recorded'`)).rowCount).toBe(1);
    });
  });

  it('the same message twice is recorded once (by the hash of the message id): nothing doubled, nothing read again', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = deps(quoteRead());
      const first = await recordPartnerReply(tx, input(s, { messageId: '<dup@han.example>' }), d);
      const again = await recordPartnerReply(tx, input(s, { messageId: '<DUP@han.example>', body: 'different text' }), d);
      expect(again).toMatchObject({ duplicate: true, replyId: first.replyId, outcome: 'quote' });
      expect(d.readReply.calls).toHaveLength(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_reply`)).rows[0]!.n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote`)).rows[0]!.n).toBe(1);
    });
  });

  it('the text is capped at 20,000 characters with the truncated flag; a mail of exactly the cap is not truncated; NUL and a cut emoji do not break it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = deps(null);
      const big = await recordPartnerReply(tx, input(s, { body: `${'x'.repeat(REPLY_BODY_CAP - 1)}😀😀 tail` }), d);
      expect(big.truncated).toBe(true);
      const row = (await tx.query(`SELECT body, truncated FROM partner_reply WHERE id = $1`, [big.replyId])).rows[0]!;
      expect(Array.from(row.body as string)).toHaveLength(REPLY_BODY_CAP);
      expect((row.body as string).endsWith('😀')).toBe(true);
      expect(row.truncated).toBe(true);
      expect(d.readReply.calls[0]!.body).toBe(row.body);
      const exact = await recordPartnerReply(tx, input(s, { body: 'y'.repeat(REPLY_BODY_CAP) }), d);
      expect(exact.truncated).toBe(false);
      const nul = await recordPartnerReply(tx, input(s, { body: 'a\u0000b', subject: 's'.repeat(400) }), d);
      expect((await tx.query(`SELECT body, length(subject) AS n FROM partner_reply WHERE id = $1`, [nul.replyId])).rows[0]).toEqual({ body: 'ab', n: 300 });
    });
  });
});

describe('files: scanned, limited, typed, never silently dropped', () => {
  it('keeps clean files in the store and records every refused one with a reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = deps(quoteRead());
      const r = await recordPartnerReply(tx, input(s, { attachments: [
        { filename: 'quote.pdf', mime: 'application/pdf', bytes: bytes('%PDF-1.4 rates') },
        { filename: 'rates.xlsx', mime: 'application/vnd.ms-excel', bytes: bytes('xlsx') },
        { filename: 'notes.txt', mime: 'text/plain', bytes: bytes('Validity: 31 Dec 2026') },
        { filename: 'virus.pdf', mime: 'application/pdf', bytes: bytes('EICAR-TEST') },
        { filename: 'run.exe', mime: 'application/x-msdownload', bytes: bytes('MZ') },
        { filename: 'page.html', mime: 'text/html', bytes: bytes('<script>') },
        { filename: '../../etc/passwd.txt', mime: 'text/plain', bytes: bytes('x') },
      ] }), d);
      expect(r.files.map((f) => [f.filename, f.status])).toEqual([['quote.pdf', 'stored'], ['rates.xlsx', 'stored'], ['notes.txt', 'stored'], ['virus.pdf', 'refused_malware'], ['run.exe', 'refused_type'], ['page.html', 'refused_type'], ['passwd.txt', 'stored']]);
      const rows = (await tx.query(`SELECT filename, status, object_key, scan, bytes, sha256 FROM partner_reply_file WHERE reply_id = $1 ORDER BY created_at, filename`, [r.replyId])).rows;
      expect(rows).toHaveLength(7);
      const virus = rows.find((x) => x.filename === 'virus.pdf')!;
      expect(virus).toMatchObject({ status: 'refused_malware', object_key: null });
      expect(virus.scan).toContain('Test.EICAR');
      expect(rows.find((x) => x.filename === 'run.exe')).toMatchObject({ status: 'refused_type', object_key: null, scan: null });
      expect(r.files.find((f) => f.filename === 'run.exe')!.reason).toMatch(/\.exe file is not accepted/);
      const stored = rows.filter((x) => x.status === 'stored');
      expect(stored).toHaveLength(4);
      expect(d.store.objects.size).toBe(4);
      for (const f of stored) { expect(d.store.objects.has(f.object_key)).toBe(true); expect(f.object_key).toContain(`/${r.replyId}/`); expect(f.object_key).not.toContain('..'); expect(f.scan).toBe('fake: clean'); }
      expect(stored.find((x) => x.filename === 'quote.pdf')!.sha256).toBe(createHash('sha256').update('%PDF-1.4 rates').digest('hex'));
      // the text of a .txt attachment goes to the reader with the mail
      expect(d.readReply.calls[0]!.attachments).toContain('Validity: 31 Dec 2026');
      const tl = (await tx.query(`SELECT data FROM timeline_event WHERE kind = 'partner.replied' AND rfq_id = $1`, [s.rfq.id])).rows[0]!;
      expect(tl.data).toMatchObject({ files: 4, files_refused: 3 });
    });
  });

  it('at most 10 files and 20 MB a reply: the rest are refused_limit, with the reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = deps(null);
      const many = Array.from({ length: MAX_FILES + 2 }, (_, i) => ({ filename: `f${i}.txt`, mime: 'text/plain', bytes: bytes(`file ${i}`) }));
      const r = await recordPartnerReply(tx, input(s, { attachments: many }), d);
      expect(r.files.filter((f) => f.status === 'stored')).toHaveLength(10);
      const refused = r.files.filter((f) => f.status === 'refused_limit');
      expect(refused.map((f) => f.filename)).toEqual(['f10.txt', 'f11.txt']);
      expect(refused[0]!.reason).toMatch(/Only 10 files/);
      const s2 = await recordPartnerReply(tx, input(s, { attachments: [
        { filename: 'a.pdf', mime: 'application/pdf', bytes: bytes(12 * 1024 * 1024) },
        { filename: 'b.pdf', mime: 'application/pdf', bytes: bytes(9 * 1024 * 1024) },     // 21 MB with a: over
        { filename: 'c.pdf', mime: 'application/pdf', bytes: bytes(1024) },                // small enough to still fit
      ] }), d);
      expect(s2.files.map((f) => f.status)).toEqual(['stored', 'refused_limit', 'stored']);
      expect(s2.files[1]!.reason).toMatch(/20 MB/);
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_reply_file WHERE status = 'refused_limit'`)).rows[0]!.n).toBe(3);
    });
  });

  it('a scanner that fails refuses the file (closed, not open); replyFile hands the API a stored file only', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = { ...deps(null), scanner: { id: 'broken', scan: async () => { throw new Error('clamd down'); } } };
      const r = await recordPartnerReply(tx, input(s, { attachments: [{ filename: 'a.pdf', mime: 'application/pdf', bytes: bytes('x') }] }), d);
      expect(r.files[0]).toMatchObject({ status: 'refused_malware', reason: expect.stringMatching(/could not be scanned/) });
      expect(d.store.objects.size).toBe(0);
      const ok = await recordPartnerReply(tx, input(s, { attachments: [{ filename: 'ok.pdf', mime: 'application/pdf', bytes: bytes('x') }, { filename: 'bad.exe', mime: 'x/y', bytes: bytes('x') }] }), deps(null));
      const f = ok.files;
      expect(await replyFile(tx, s.rfq.id, ok.replyId, f[0]!.id!)).toMatchObject({ filename: 'ok.pdf', mime_type: 'application/pdf', object_key: expect.stringContaining('ok.pdf') });
      await expect(replyFile(tx, s.rfq.id, ok.replyId, f[1]!.id!)).rejects.toMatchObject({ code: 'conflict' });
      await expect(replyFile(tx, s.rfq.id, ok.replyId, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'not_found' });
      // the right reply and file under ANOTHER RFQ's address: not found
      await expect(replyFile(tx, '00000000-0000-4000-8000-000000000001', ok.replyId, f[0]!.id!)).rejects.toMatchObject({ code: 'not_found' });
      const listed = (await listReplies(tx, s.rfq.id)).find((x) => x.id === ok.replyId)!;
      expect(listed.files.map((x) => x.status).sort()).toEqual(['refused_type', 'stored']);
      expect(JSON.stringify(listed.files)).not.toContain('object_key');
    });
  });
});

describe('what the reader found: a quote, options, a decline, nothing', () => {
  it('options: NO quote row; the outcome is options with the options kept in the note; a person is alerted to pick', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const opts = { kind: 'options', options: [{ currency: 'USD', unit_amount: 1800, unit: 'per_container', label: 'via Salalah' }, { currency: 'USD', unit_amount: 2100, unit: 'per_container', label: 'direct' }], read_by: 'model', why: 'two rates' } as PartnerReplyRead;
      const r = await recordPartnerReply(tx, input(s), deps(opts));
      expect(r).toMatchObject({ outcome: 'options', quoteId: null });
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote`)).rows[0]!.n).toBe(0);
      const rep = (await tx.query(`SELECT outcome, read_by, note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!;
      expect(rep).toMatchObject({ outcome: 'options', read_by: 'model' });
      expect(JSON.parse(rep.note).options.map((o: { label: string }) => o.label)).toEqual(['via Salalah', 'direct']);
      expect((await tx.query(`SELECT kind FROM alert WHERE rfq_id = $1 AND kind <> 'draft_ready'`, [s.rfq.id])).rows).toEqual([{ kind: 'review_open' }]);
      expect((await tx.query(`SELECT chase_stopped_at FROM rfq_message WHERE id = $1`, [s.requestId])).rows[0]!.chase_stopped_at).not.toBeNull();
    });
  });

  it('declined: outcome declined with the reason, no quote; nothing readable: outcome nothing and a review_open alert; a reader that throws is the same as nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const dec = await recordPartnerReply(tx, input(s), deps({ kind: 'declined', reason: 'no space on that lane', read_by: 'rules' }));
      expect(dec.outcome).toBe('declined');
      expect((await tx.query(`SELECT outcome, note FROM partner_reply WHERE id = $1`, [dec.replyId])).rows[0]).toEqual({ outcome: 'declined', note: 'no space on that lane' });
      const none = await recordPartnerReply(tx, input(s), deps(null));
      expect(none.outcome).toBe('nothing');
      const thrown = await recordPartnerReply(tx, input(s), { ...deps(null), readReply: async () => { throw new Error('model down'); } });
      expect(thrown).toMatchObject({ outcome: 'nothing', notes: ['The reply could not be read automatically.'] });
      const kinds = (await tx.query(`SELECT kind, text FROM alert WHERE rfq_id = $1 AND kind <> 'draft_ready' ORDER BY created_at, id`, [s.rfq.id])).rows;
      expect(kinds.map((k) => k.kind).sort()).toEqual(['partner_replied', 'review_open', 'review_open']);
      expect(kinds.find((k) => k.kind === 'review_open')!.text).toBe(`${s.rfq.reference}: the reply from Han River needs a person to read it.`);
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote`)).rows[0]!.n).toBe(0);
    });
  });

  it('a quote the reader got wrong (no currency) is not stored as a quote: it becomes nothing, with the reason, for a person', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(quoteRead({ currency: 'dollars' })));
      expect(r.outcome).toBe('nothing');
      expect((await tx.query(`SELECT note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!.note).toMatch(/could not be used.*three-letter/);
    });
  });

  it('a total the lane cannot work out (per kg with no weight) is stored as null, not guessed', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      await recordPartnerReply(tx, input(s), { ...deps(quoteRead({ unit: 'per_kg', unit_amount: 2 })), totalFor: () => null });
      expect((await tx.query(`SELECT total_amount, unit FROM partner_quote`)).rows[0]).toEqual({ total_amount: null, unit: 'per_kg' });
    });
  });
});

describe('a second reply supersedes the first only when it is a quote', () => {
  it('quote, then a quote: the first is superseded; then a decline or nothing: the standing quote stays', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const one = await recordPartnerReply(tx, input(s), deps(quoteRead({ unit_amount: 1900 })));
      const two = await recordPartnerReply(tx, input(s), deps(quoteRead({ unit_amount: 1700 })));
      const status = async () => (await tx.query(`SELECT unit_amount, status FROM partner_quote ORDER BY unit_amount DESC`)).rows;
      expect(await status()).toEqual([{ unit_amount: 1900, status: 'superseded' }, { unit_amount: 1700, status: 'received' }]);
      await recordPartnerReply(tx, input(s), deps({ kind: 'declined', reason: null, read_by: 'rules' }));
      await recordPartnerReply(tx, input(s), deps(null));
      await recordPartnerReply(tx, input(s), deps({ kind: 'options', options: [], read_by: 'rules' }));
      expect(await status()).toEqual([{ unit_amount: 1900, status: 'superseded' }, { unit_amount: 1700, status: 'received' }]);
      expect(one.quoteId).not.toBe(two.quoteId);
      expect((await listQuotes(tx, s.rfq.id)).filter((q) => q.status === 'received')).toHaveLength(1);
    });
  });

  it('another partner\'s quote is never superseded', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const other = await mkPartner(tx, { name: 'Other', routes: [route('CN', 'QA')] });
      await startSourcing(tx, 'user:x', s.rfq.id, { now: NOW });
      await recordPartnerReply(tx, input(s), deps(quoteRead()));
      await recordPartnerReply(tx, input({ rfq: s.rfq, partner: other }), deps(quoteRead({ unit_amount: 1500 })));
      expect((await tx.query(`SELECT status FROM partner_quote`)).rows.map((r) => r.status)).toEqual(['received', 'received']);
    });
  });
});

describe('a pasted reply, a hand entry, a correction, a re-read', () => {
  it('a coordinator pastes a reply: source pasted, the same reading, the same paste twice is one', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const d = deps(quoteRead());
      const r = await pasteReply(tx, `user:${w.user}`, s.rfq.id, s.partner, 'Hi, USD 1850 per 40HC', d);
      expect(r).toMatchObject({ outcome: 'quote', duplicate: false });
      expect((await tx.query(`SELECT source, from_addr FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]).toEqual({ source: 'pasted', from_addr: null });
      expect((await tx.query(`SELECT actor FROM timeline_event WHERE kind = 'partner.replied'`)).rows[0]!.actor).toBe(`user:${w.user}`);
      expect((await pasteReply(tx, `user:${w.user}`, s.rfq.id, s.partner, ' Hi, USD 1850 per 40HC ', d)).duplicate).toBe(true);
      await expect(pasteReply(tx, 'user:x', s.rfq.id, s.partner, '   ', d)).rejects.toMatchObject({ code: 'invalid' });
    });
  });

  it('hand entry: validated, source hand, entered_by, the total from the lane, supersedes the read quote, ties to a reply that had nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const none = await recordPartnerReply(tx, input(s), deps(null));
      const hand = { currency: 'usd', unit: 'per_container' as const, unit_amount: 1750, transit_days: 30, valid_until: '2026-12-31', carrier: 'ONE', routing: 'direct' as const, coverage: { from: 'port' as const, to: 'port' as const, covers_to: 'Hamad', text: null } };
      for (const [bad, re] of [[{ unit_amount: 0 }, /above zero/], [{ currency: 'XX' }, /three-letter/], [{ valid_until: '12/31' }, /YYYY-MM-DD/], [{ etd: 'soon' }, /YYYY-MM-DD/], [{ unit: 'per_bag' }, /unit must be/]] as const) {
        await expect(enterQuoteByHand(tx, `user:${w.user}`, s.rfq.id, s.partner, { ...hand, ...bad } as never, { totalFor })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(re) });
      }
      await expect(enterQuoteByHand(tx, 'user:x', s.rfq.id, '00000000-0000-4000-8000-000000000000', hand, { totalFor })).rejects.toMatchObject({ code: 'not_found' });
      const q = await enterQuoteByHand(tx, `user:${w.user}`, s.rfq.id, s.partner, hand, { totalFor, replyId: none.replyId, now: NOW });
      expect(q.total).toBe(3500);
      const row = (await tx.query(`SELECT * FROM partner_quote WHERE id = $1`, [q.quoteId])).rows[0]!;
      expect(row).toMatchObject({ source: 'hand', entered_by: `user:${w.user}`, reply_id: none.replyId, currency: 'USD', total_amount: 3500, routing: 'direct', status: 'received', confidence: 'certain', read_by: null });
      expect(row.coverage).toEqual({ from: 'port', to: 'port', covers_to: 'Hamad', text: null });
      expect((await tx.query(`SELECT outcome, read_by FROM partner_reply WHERE id = $1`, [none.replyId])).rows[0]).toEqual({ outcome: 'quote', read_by: 'person' });
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE kind = 'quote.entered'`)).rowCount).toBe(1);
      // a reply of another partner or RFQ cannot be tied
      await expect(enterQuoteByHand(tx, 'user:x', s.rfq.id, s.partner, hand, { totalFor, replyId: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'not_found' });
      // a later hand entry supersedes the earlier quote
      await enterQuoteByHand(tx, 'user:x', s.rfq.id, s.partner, { ...hand, unit_amount: 1650 }, { totalFor });
      expect((await tx.query(`SELECT unit_amount, status FROM partner_quote ORDER BY unit_amount DESC`)).rows).toEqual([{ unit_amount: 1750, status: 'superseded' }, { unit_amount: 1650, status: 'received' }]);
    });
  });

  it('a correction records the old and new values on the timeline, recomputes the total, and refuses nonsense', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(quoteRead()));
      await expect(correctQuote(tx, 'user:p', r.quoteId!, { unit_amount: -1 }, { totalFor })).rejects.toMatchObject({ code: 'invalid' });
      const fix = await correctQuote(tx, `user:${w.user}`, r.quoteId!, { unit_amount: 1580, valid_until: '2027-01-15', via_port: null, routing: 'direct' }, { totalFor });
      expect(fix.changed.sort()).toEqual(['routing', 'unit_amount', 'valid_until', 'via_port']);
      expect(fix.total).toBe(3160);
      const q = (await tx.query(`SELECT unit_amount, total_amount, to_char(valid_until, 'YYYY-MM-DD') AS v, routing, via_port, entered_by, carrier FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0]!;
      expect(q).toEqual({ unit_amount: 1580, total_amount: 3160, v: '2027-01-15', routing: 'direct', via_port: null, entered_by: `user:${w.user}`, carrier: 'MSC' });
      const tl = (await tx.query(`SELECT data FROM timeline_event WHERE kind = 'quote.corrected'`)).rows;
      expect(tl).toHaveLength(1);
      expect(tl[0]!.data).toMatchObject({ quote_id: r.quoteId, was: { unit_amount: 1850, valid_until: '2026-12-31', routing: 'via_hub', via_port: 'Jebel Ali', total_amount: 3700 }, now: { unit_amount: 1580, valid_until: '2027-01-15', routing: 'direct', via_port: null, total_amount: 3160 } });
      expect((await correctQuote(tx, 'user:p', r.quoteId!, { carrier: 'MSC' }, { totalFor })).changed).toEqual([]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE kind = 'quote.corrected'`)).rows[0]!.n).toBe(1);
      await tx.query(`UPDATE partner_quote SET status = 'rejected' WHERE id = $1`, [r.quoteId]);
      await expect(correctQuote(tx, 'user:p', r.quoteId!, { carrier: 'X' }, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
    });
  });

  it('re-reading: a better reading supersedes the reply\'s own quote; nothing new keeps the old; a person\'s quote is never overwritten', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(null));
      expect(r.outcome).toBe('nothing');
      const re1 = await rereadReply(tx, 'user:p', r.replyId, deps(quoteRead({ unit_amount: 1600 })));
      expect(re1.outcome).toBe('quote');
      const re2 = await rereadReply(tx, 'user:p', r.replyId, deps(quoteRead({ unit_amount: 1500 })));
      expect(re2.quoteId).not.toBe(re1.quoteId);
      expect((await tx.query(`SELECT unit_amount, status FROM partner_quote ORDER BY unit_amount DESC`)).rows).toEqual([{ unit_amount: 1600, status: 'superseded' }, { unit_amount: 1500, status: 'received' }]);
      const re3 = await rereadReply(tx, 'user:p', r.replyId, deps(null));
      expect(re3).toMatchObject({ outcome: 'quote', quoteId: null });
      expect((await tx.query(`SELECT status FROM partner_quote WHERE unit_amount = 1500`)).rows[0]!.status).toBe('received');
      await correctQuote(tx, 'user:p', re2.quoteId!, { unit_amount: 1450 }, { totalFor });
      await expect(rereadReply(tx, 'user:p', r.replyId, deps(quoteRead()))).rejects.toMatchObject({ code: 'conflict' });
      await expect(rereadReply(tx, 'user:p', '00000000-0000-4000-8000-000000000000', deps(null))).rejects.toMatchObject({ code: 'not_found' });
    });
  });
});

describe('a follow-up draft to the partner, and finding the partner by sender', () => {
  it('asks for what the reply left out, in the partner\'s language, never names the customer, refreshes instead of doubling, and is only a draft', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w, { language: 'ar' });
      const r = await recordPartnerReply(tx, input(s), deps(quoteRead({ valid_until: null, routing: null, coverage: null, etd: null })));
      const f = await draftFollowup(tx, `user:${w.user}`, r.replyId);
      expect(f.asks).toEqual(['validity', 'departure', 'routing', 'coverage']);
      expect(f.updated).toBe(false);
      const m = (await tx.query(`SELECT * FROM rfq_message WHERE id = $1`, [f.messageId])).rows[0]!;
      expect(m).toMatchObject({ kind: 'partner_followup', status: 'draft', recipient_basis: 'partner', to_addrs: ['rates@han.example'], partner_id: s.partner, language: 'ar', created_by: `user:${w.user}` });
      expect(m.subject).toMatch(/^رد: \[/);
      expect(m.body).toMatch(/[؀-ۿ]{3,}/);
      expect(m.body).toContain(s.rfq.reference);
      for (const x of CUSTOMER_STRINGS) expect(`${m.subject}\n${m.body}`.toLowerCase()).not.toContain(x.toLowerCase());
      const again = await draftFollowup(tx, `user:${w.user}`, r.replyId, 'Please also confirm the free time at destination.');
      expect(again).toMatchObject({ messageId: f.messageId, updated: true });
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE kind = 'partner_followup'`)).rows[0]!.n).toBe(1);
      await expect(draftFollowup(tx, 'user:x', r.replyId, `Dear ${CUSTOMER_STRINGS[0]}`)).rejects.toMatchObject({ code: 'refused' });
      // a complete reply has nothing to ask; a decline has nothing to ask
      const full = await recordPartnerReply(tx, input(s), deps(quoteRead({ valid_until: '2026-12-31' })));
      await expect(draftFollowup(tx, 'user:x', full.replyId)).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/Nothing is missing/) });
      const dec = await recordPartnerReply(tx, input(s), deps({ kind: 'declined', reason: null, read_by: 'rules' }));
      await expect(draftFollowup(tx, 'user:x', dec.replyId)).rejects.toMatchObject({ code: 'conflict' });
      const none = await recordPartnerReply(tx, input(s), deps(null));
      expect((await draftFollowup(tx, 'user:x', none.replyId)).asks).toEqual(['rate', 'currency_unit']);
      expect((await tx.query(`SELECT 1 FROM rfq_message WHERE status <> 'draft' AND kind = 'partner_followup'`)).rowCount).toBe(0);
    });
  });

  it('partnerForSender: the partner whose addresses hold the exact lower-case address, else null', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const p = await mkPartner(tx, { name: 'Han', emails: ['rates@han.example', 'ops@han.example'] });
      expect(await partnerForSender(tx, 'ops@han.example')).toEqual({ id: p, name: 'Han', active: true });
      expect(await partnerForSender(tx, ' OPS@Han.example ')).toMatchObject({ id: p });
      expect(await partnerForSender(tx, 'ops@han.example.evil')).toBeNull();
      expect(await partnerForSender(tx, 'han.example')).toBeNull();
      expect(await partnerForSender(tx, '')).toBeNull();
    });
  });
});

describe('a second company cannot see or touch the first\'s partners, replies or quotes', () => {
  it('lists are empty, ids are not found, the sender is unknown, and nothing it does reaches the first company', async () => {
    const a = await world(worlds, 'Company A'), b = await world(worlds, 'Company B');
    const s = await as(a, async (tx) => {
      const s = await setup(tx, a);
      const r = await recordPartnerReply(tx, input(s, { attachments: [{ filename: 'q.pdf', mime: 'application/pdf', bytes: bytes('x') }] }), deps(quoteRead()));
      return { ...s, replyId: r.replyId, quoteId: r.quoteId!, fileId: r.files[0]!.id! };
    });
    await as(b, async (tx) => {
      expect(await listReplies(tx, s.rfq.id)).toEqual([]);
      expect(await listQuotes(tx, s.rfq.id)).toEqual([]);
      expect(await partnerForSender(tx, 'rates@han.example')).toBeNull();
      await expect(replyFile(tx, s.rfq.id, s.replyId, s.fileId)).rejects.toMatchObject({ code: 'not_found' });
      await expect(correctQuote(tx, 'user:b', s.quoteId, { carrier: 'X' }, { totalFor })).rejects.toMatchObject({ code: 'not_found' });
      await expect(rereadReply(tx, 'user:b', s.replyId, deps(quoteRead()))).rejects.toMatchObject({ code: 'not_found' });
      await expect(draftFollowup(tx, 'user:b', s.replyId)).rejects.toMatchObject({ code: 'not_found' });
      await expect(recordPartnerReply(tx, input(s), deps(quoteRead()))).rejects.toMatchObject({ code: 'not_found' });
      await expect(pasteReply(tx, 'user:b', s.rfq.id, s.partner, 'text', deps(quoteRead()))).rejects.toMatchObject({ code: 'not_found' });
      await expect(enterQuoteByHand(tx, 'user:b', s.rfq.id, s.partner, { currency: 'USD', unit: 'lump_sum', unit_amount: 5 }, { totalFor })).rejects.toMatchObject({ code: 'not_found' });
    });
    await as(a, async (tx) => {
      const rs = await listReplies(tx, s.rfq.id);
      expect(rs).toHaveLength(1);
      expect(rs[0]).toMatchObject({ partner_name: 'Han River', outcome: 'quote', files: [{ filename: 'q.pdf', status: 'stored' }], quotes: [{ currency: 'USD', unit_amount: 1850, total_amount: 3700, coverage: { to: 'door' } }] });
    });
  });
});

// ───────────────────────── Round 5: coverage.limited survives, and the one-click choice on an ambiguous figure ─────────────────────────

describe('a coverage the reader marked limited keeps that mark', () => {
  it('limited: true is stored with the quote; absent stays absent', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const a = await recordPartnerReply(tx, input(s, { messageId: '<lim1@han.example>' }), deps(quoteRead({ coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true } })));
      expect((await tx.query(`SELECT coverage FROM partner_quote WHERE id = $1`, [a.quoteId])).rows[0]!.coverage).toEqual({ from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true });
      const b = await recordPartnerReply(tx, input(s, { messageId: '<lim2@han.example>', body: 'second' }), deps(quoteRead({ coverage: { from: 'port', to: 'door', covers_to: null, text: 'port to door', limited: false } })));
      expect((await tx.query(`SELECT coverage FROM partner_quote WHERE id = $1`, [b.quoteId])).rows[0]!.coverage).toEqual({ from: 'port', to: 'door', covers_to: null, text: 'port to door' });
    });
  });
});

describe('pickReplyOption: the person chooses between two readings of one figure', () => {
  const ambiguous = (): PartnerReplyRead => ({
    kind: 'options', read_by: 'rules', reason: 'ambiguous_figure', why: 'two readings',
    options: [{ currency: 'USD', unit_amount: 3.7, unit: 'per_container', label: '3.700 (three point seven)' }, { currency: 'USD', unit_amount: 3700, unit: 'per_container', label: '3,700 (three thousand seven hundred)' }],
  } as PartnerReplyRead);
  it('creates the quote from the chosen option (read, unsure, entered by the person), makes the reply a quote, writes quote.picked, keeps the reason in the note', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s, { messageId: '<amb1@han.example>', body: 'USD 3.700 per container' }), deps(ambiguous));
      expect(r).toMatchObject({ outcome: 'options', quoteId: null });
      expect(JSON.parse((await tx.query(`SELECT note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!.note).reason).toBe('ambiguous_figure');
      const p = await pickReplyOption(tx, `user:${w.user}`, r.replyId, 1, { totalFor, rfqId: s.rfq.id });
      expect(p.total).toBe(7400);   // 3,700 x 2 containers
      const q = (await tx.query(`SELECT * FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rows;
      expect(q).toHaveLength(1);
      expect(q[0]).toMatchObject({ reply_id: r.replyId, unit_amount: 3700, unit: 'per_container', source: 'read', confidence: 'unsure', entered_by: `user:${w.user}`, status: 'received' });
      expect((await tx.query(`SELECT outcome, note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]).toMatchObject({ outcome: 'quote' });
      expect((await tx.query(`SELECT actor, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'quote.picked'`, [s.rfq.id])).rows).toEqual([expect.objectContaining({ actor: `user:${w.user}`, data: expect.objectContaining({ option: 1, quote_id: q[0]!.id, unit_amount: 3700 }) })]);
    });
  });
  it('a second pick is refused (conflict) and makes no second quote', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s, { messageId: '<amb2@han.example>' }), deps(ambiguous));
      await pickReplyOption(tx, `user:${w.user}`, r.replyId, 0, { totalFor });
      await expect(pickReplyOption(tx, `user:${w.user}`, r.replyId, 1, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
      expect((await tx.query(`SELECT 1 FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rowCount).toBe(1);
    });
  });
  it('options of any other kind, a quote reply, a bad index, another RFQ and a missing reply are refused', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const other = await recordPartnerReply(tx, input(s, { messageId: '<o@han.example>' }), deps({ kind: 'options', options: [{ currency: 'USD', unit_amount: 1800, unit: 'per_container', label: 'via Salalah' }], read_by: 'model' } as PartnerReplyRead));
      await expect(pickReplyOption(tx, `user:${w.user}`, other.replyId, 0, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
      const quote = await recordPartnerReply(tx, input(s, { messageId: '<q@han.example>', body: 'q' }), deps(quoteRead()));
      await expect(pickReplyOption(tx, `user:${w.user}`, quote.replyId, 0, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
      const amb = await recordPartnerReply(tx, input(s, { messageId: '<a@han.example>', body: 'a' }), deps(ambiguous));
      await expect(pickReplyOption(tx, `user:${w.user}`, amb.replyId, 5, { totalFor })).rejects.toMatchObject({ code: 'invalid' });
      await expect(pickReplyOption(tx, `user:${w.user}`, amb.replyId, 0, { totalFor, rfqId: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'not_found' });
      await expect(pickReplyOption(tx, `user:${w.user}`, '00000000-0000-4000-8000-000000000000', 0, { totalFor })).rejects.toMatchObject({ code: 'not_found' });
      expect((await tx.query(`SELECT 1 FROM partner_quote WHERE rfq_id = $1 AND confidence = 'unsure'`, [s.rfq.id])).rowCount).toBe(0);
    });
  });
});

// ───────────────────────── the reader design: the sentence each value came from is stored, shown and removed on a correction ─────────────────────────

describe('evidence: the sentence of the mail each value was read from', () => {
  const withEvidence = () => quoteRead({ evidence: { price: 'USD 1850 per 40HC, 28 days.', transit: 'USD 1850 per 40HC, 28 days.', routing: 'Routing via Jebel Ali', via: 'Routing via Jebel Ali', coverage: 'port to door' } });
  it('is stored with the quote (partner_quote.evidence) and comes back in QuoteView.evidence', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(withEvidence()));
      expect((await tx.query(`SELECT evidence FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0]!.evidence).toEqual({ price: 'USD 1850 per 40HC, 28 days.', transit: 'USD 1850 per 40HC, 28 days.', routing: 'Routing via Jebel Ali', via: 'Routing via Jebel Ali', coverage: 'port to door' });
      const q = (await listQuotes(tx, s.rfq.id))[0]!;
      expect(q.evidence).toMatchObject({ price: 'USD 1850 per 40HC, 28 days.', routing: 'Routing via Jebel Ali' });
      expect((await listReplies(tx, s.rfq.id))[0]!.quotes[0]!.evidence.price).toBe('USD 1850 per 40HC, 28 days.');
    });
  });
  it('a quote with no sentences stores {} (a rate typed in, or read before this existed)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(quoteRead({ evidence: {} })));
      expect((await listQuotes(tx, s.rfq.id)).find((x) => x.id === r.quoteId)!.evidence).toEqual({});
      const hand = await enterQuoteByHand(tx, `user:${w.user}`, s.rfq.id, s.partner, { currency: 'USD', unit: 'per_container', unit_amount: 1700 }, { totalFor, now: NOW });
      expect((await listQuotes(tx, s.rfq.id)).find((x) => x.id === hand.quoteId)!.evidence).toEqual({});
    });
  });
  it('a junk evidence value is cleaned: only short keys with text, at most 600 characters', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(quoteRead({ evidence: { price: 'x'.repeat(2000), 'BAD KEY': 'no', transit: '', carrier: 5 } })));
      const ev = (await listQuotes(tx, s.rfq.id)).find((x) => x.id === r.quoteId)!.evidence;
      expect(Object.keys(ev)).toEqual(['price']);
      expect(ev.price!.length).toBeLessThanOrEqual(600);
    });
  });
  it('correcting a field removes that field’s sentence and marks it typed; the others stay', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(withEvidence()));
      const c = await correctQuote(tx, 'user:p', r.quoteId!, { transit_days: 21, routing: 'direct', via_port: null }, { totalFor });
      expect(c.changed).toEqual(expect.arrayContaining(['transit_days', 'routing']));
      const ev = (await listQuotes(tx, s.rfq.id)).find((x) => x.id === r.quoteId)!.evidence;
      expect(ev.transit).toBeUndefined();
      expect(ev.routing).toBeUndefined();
      expect(ev.via).toBeUndefined();
      expect(ev.price).toBe('USD 1850 per 40HC, 28 days.');
      expect(ev.coverage).toBe('port to door');
      expect(ev.typed!.split(',').sort()).toEqual(['routing', 'transit', 'via']);
      // correcting the price takes the price sentence away too
      await correctQuote(tx, 'user:p', r.quoteId!, { unit_amount: 1900 }, { totalFor });
      const again = (await listQuotes(tx, s.rfq.id)).find((x) => x.id === r.quoteId)!.evidence;
      expect(again.price).toBeUndefined();
      expect(again.typed!.split(',')).toContain('price');
    });
  });
});

describe('the reader is given the cargo and the company’s volumetric divisor; what it worked out is stored', () => {
  it('the context carries weight, volume and the divisor (6000 by default, the company’s setting when it is set)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const a = deps(null);
      await recordPartnerReply(tx, input(s, { messageId: '<d1@han.example>' }), a);
      expect(a.readReply.calls[0]!.volumetricDivisor).toBe(6000);
      expect(a.readReply.calls[0]!.cargo).toEqual({ weightKg: expect.anything(), volumeCbm: expect.anything() });
      await tx.query(`UPDATE company_setting SET volumetric_divisor = 5000`);
      const b = deps(null);
      await recordPartnerReply(tx, input(s, { messageId: '<d2@han.example>', body: 'again' }), b);
      expect(b.readReply.calls[0]!.volumetricDivisor).toBe(5000);
    });
  });
  it('a total the reader worked out (an air weight break on the chargeable weight) is stored instead of totalFor’s', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(quoteRead({ unit: 'per_kg', unit_amount: 3.1, worked_total: 1488, charge_notes: ['Chargeable weight 480.0 kg (volume 2.88 cbm x 166.67 = 480 kg, actual 450 kg); break +300 kg applies: USD 3.10/kg; total USD 1,488.00'] })));
      const q = (await listQuotes(tx, s.rfq.id)).find((x) => x.id === r.quoteId)!;
      expect(Number(q.total_amount)).toBe(1488);
      expect(q.charge_notes[0]).toContain('Chargeable weight 480.0 kg');
    });
  });
  it('what the checks dropped is kept as the note of a reply that read nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const none = { ...deps(null), readReply: async () => ({ read: null, usedModel: true, modelFailed: false, notes: ['The sentence the model gave for the price (“x”) is not in the mail: the price was dropped.'] }) };
      const r = await recordPartnerReply(tx, input(s), none);
      expect(r.outcome).toBe('nothing');
      expect((await tx.query(`SELECT note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!.note).toMatch(/price was dropped/);
    });
  });
});

describe('pickReplyOption also settles the other readings that are complete prices: a disagreement and the breaks of a table with no chargeable weight', () => {
  const breaks = (): PartnerReplyRead => ({
    kind: 'options', read_by: 'model', reason: 'needs_chargeable_weight', why: 'The mail lists weight breaks but the request holds no weight or volume.',
    options: [{ currency: 'USD', unit_amount: 5.2, unit: 'per_kg', unit_said: '-45 kg', label: '-45 kg: USD 5.20/kg', evidence: '-45kg 5.20 USD/kg' }, { currency: 'USD', unit_amount: 3.6, unit: 'per_kg', unit_said: '+100 kg', label: '+100 kg: USD 3.60/kg', evidence: '+100kg 3.60 USD/kg' }],
  } as PartnerReplyRead);
  it('needs_chargeable_weight: the person picks a break; the quote is read, unsure, and carries the break’s sentence', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s), deps(breaks));
      expect(r.outcome).toBe('options');
      expect(JSON.parse((await tx.query(`SELECT note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]!.note)).toMatchObject({ reason: 'needs_chargeable_weight', options: [{ evidence: '-45kg 5.20 USD/kg' }, { evidence: '+100kg 3.60 USD/kg' }] });
      await pickReplyOption(tx, `user:${w.user}`, r.replyId, 1, { totalFor, rfqId: s.rfq.id });
      const q = (await listQuotes(tx, s.rfq.id))[0]!;
      expect(q).toMatchObject({ unit_amount: 3.6, unit: 'per_kg', source: 'read', confidence: 'unsure' });
      expect(q.evidence).toMatchObject({ price: '+100kg 3.60 USD/kg' });
    });
  });
  it('disagree: the person picks the model’s or the rules’ reading; needs_person (a figure with no unit) cannot be picked', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const dis = await recordPartnerReply(tx, input(s, { messageId: '<dis@han.example>' }), deps({ kind: 'options', read_by: 'model+rules disagree', reason: 'disagree', why: 'different', options: [{ currency: 'USD', unit_amount: 46, unit: 'per_cbm', label: 'Read by the model', evidence: 'O/F USD 46/cbm' }, { currency: 'USD', unit_amount: 55, unit: 'per_cbm', label: 'Read by the rules', evidence: '=> USD 55/cbm' }] } as PartnerReplyRead));
      await pickReplyOption(tx, `user:${w.user}`, dis.replyId, 1, { totalFor });
      expect((await listQuotes(tx, s.rfq.id))[0]!).toMatchObject({ unit_amount: 55, unit: 'per_cbm', confidence: 'unsure' });
      const np = await recordPartnerReply(tx, input(s, { messageId: '<np@han.example>', body: 'np' }), deps({ kind: 'options', options: [], read_by: 'model', reason: 'needs_person', why: 'no unit' } as PartnerReplyRead));
      await expect(pickReplyOption(tx, `user:${w.user}`, np.replyId, 0, { totalFor })).rejects.toMatchObject({ code: 'conflict' });
    });
  });
});

describe('pickReplyOption with no currency stated: the person sets it, Spot never does', () => {
  const blank = (): PartnerReplyRead => ({
    kind: 'options', read_by: 'model', reason: 'needs_currency', why: 'no currency',
    options: [{ currency: '', unit_amount: 1150, unit: 'per_container', label: '40HC', evidence: 'Jebel Ali 940 1,150 21' }, { currency: '', unit_amount: 940, unit: 'per_container', label: '20GP' }],
  });
  it('is refused with a plain message when no currency (or not three letters) is given; with one, the quote takes it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await setup(tx, w);
      const r = await recordPartnerReply(tx, input(s, { messageId: '<cur1@han.example>', body: '40HC 1150' }), deps(blank));
      expect(r).toMatchObject({ outcome: 'options', quoteId: null });
      for (const currency of [undefined, '', 'US', 'dollars']) {
        await expect(pickReplyOption(tx, `user:${w.user}`, r.replyId, 0, { totalFor, currency })).rejects.toMatchObject({ code: 'refused', message: 'Set the currency first: type its three letters, for example USD.' });
      }
      expect((await tx.query(`SELECT 1 FROM partner_quote WHERE rfq_id = $1`, [s.rfq.id])).rowCount).toBe(0);
      const p = await pickReplyOption(tx, `user:${w.user}`, r.replyId, 0, { totalFor, currency: 'eur' });
      expect(p.total).toBe(2300);
      expect((await tx.query(`SELECT currency, unit_amount, evidence FROM partner_quote WHERE id = $1`, [p.quoteId])).rows[0]).toMatchObject({ currency: 'EUR', unit_amount: 1150, evidence: expect.objectContaining({ typed: 'currency' }) });
    });
  });
});
