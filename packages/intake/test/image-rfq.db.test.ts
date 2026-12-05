import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { assertCanStartPartnerRequests, confirmImageRfq, handleInbound, ImageRfqError, imageReadView, NotReady, rfqReadiness, saysOnlySeeAttached } from '../src/service/index.ts';
import type { ImageEnquiryResult, InboundMail, ReadEnquiryImages } from '../src/index.ts';

const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['AEJEA', 'AE', 'Jebel Ali', '1-------']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
const worlds: string[] = [];
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const NOW = new Date('2026-11-12T08:00:00Z');
const LINE = 'Please quote 2 x 40HC tiles from Shanghai to Jebel Ali FOB, 24000 kg';
let seq = 0, dseq = 0;
interface World { dom: string; t: string; owner: string; commonId: string; saraBox: string }
async function world(): Promise<World> {
  const t = await makeCompany('Image Co'); worlds.push(t);
  const dom = `i${++dseq}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string, handle: string, role = 'coordinator') => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [email, name, handle, role])).rows[0].id as string;
    const owner = await user(`olivia@${dom}`, 'Olivia Owner', 'olivia', 'owner'), sara = await user(`sara@${dom}`, 'Sara Khan', 'sara');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const mb = async (userId: string, kind: string, addr: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [userId, kind, addr])).rows[0].id as string;
    return { dom, t, owner, commonId: await mb(owner, 'common', `rfq@${dom}`), saraBox: await mb(sara, 'personal', `sara@${dom}`) };
  });
}
const jpg = (name = 'photo.jpg') => ({ filename: name, mime: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) });
const mailOf = (w: World, o: Partial<InboundMail> & { box?: 'common' | 'sara' } = {}): InboundMail => {
  seq++;
  return {
    mailboxId: (o.box ?? 'common') === 'common' ? w.commonId : w.saraBox, providerId: `p${seq}`, messageId: `<img${seq}@test>`, inReplyTo: [], references: [], threadKey: null,
    from: { address: 'buyer@gulf-tiles.test', name: 'Gulf Tiles' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Shipment quote request', receivedAt: NOW, text: 'See attached.', attachments: [jpg()], senderCheck: { verified: true }, ...o,
  };
};
const field = (name: string, value: string | number | boolean, evidence = LINE) => ({ name, value, evidence, attachmentId: 'photo.jpg', filename: 'photo.jpg' }) as never;
const GOOD: ImageEnquiryResult = {
  kind: 'read', files: [{ id: 'photo.jpg', filename: 'photo.jpg', status: 'read', reason: null }], notes: [],
  read: {
    facts: { mode: 'FCL', originText: 'Shanghai', destText: 'Jebel Ali', containerType: '40HC', containerSize: '40', containerCount: 2, goods: 'tiles', weightKg: 24000, incoterm: 'FOB', customerName: 'Gulf Tiles LLC' },
    dangerousGoods: false, reefer: false, parties: [{ role: 'consignee', name: 'Al Noor Trading' }], evidenceText: LINE, readFromImage: true, confidence: 'unsure',
    fields: [field('mode', 'FCL'), field('origin', 'Shanghai'), field('destination', 'Jebel Ali'), field('container_type', '40HC'), field('container_count', 2), field('goods', 'tiles'), field('weight_kg', 24000), field('incoterm', 'FOB'), field('consignee', 'Al Noor Trading', 'Consignee: Al Noor Trading'), field('trucks', 3)],
  },
};
const fake = (result: ImageEnquiryResult) => { const calls: number[] = []; const fn: ReadEnquiryImages = async (_tx, files) => { calls.push(files.length); return result; }; return { fn, calls }; };
const go = (w: World, m: InboundMail, readImages?: ReadEnquiryImages) => handleInbound(appDb(), w.t, m, { reader: null, now: NOW, readImages });
const rfqRow = (w: World, id: string) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT * FROM rfq WHERE id = $1`, [id])).rows[0]);
const asUser = (w: World, id = w.owner) => `user:${id}`;

describe('a customer mail that is only a scan or a photo', () => {
  it('makes an RFQ from the reading with every image-read field flagged, the evidence and the file kept, nobody confirmed yet', async () => {
    const w = await world();
    const f = fake(GOOD);
    const out = await go(w, mailOf(w), f.fn);
    if (out.outcome !== 'rfq') throw new Error(JSON.stringify(out));
    expect(f.calls).toEqual([1]);
    const r = await rfqRow(w, out.rfqId);
    expect(r.image_confirmed_by).toBeNull(); expect(r.image_confirmed_at).toBeNull();
    const stored = r.image_read_fields as Record<string, { evidence: string; attachmentId: string; by: string }>;
    expect(Object.keys(stored).sort()).toEqual(['consignee', 'container_count', 'container_type', 'destination', 'goods', 'incoterm', 'mode', 'origin', 'weight_kg']);   // trucks: a container RFQ holds no truck count, so it is not shown as read
    expect(stored.origin).toMatchObject({ evidence: LINE, attachmentId: 'photo.jpg', by: 'image' });
    expect(stored.consignee!.evidence.length).toBeLessThanOrEqual(300);
    await withTenant(appDb(), w.t, async (tx) => {
      const lane = (await tx.query(`SELECT mode, origin_text, dest_text, equipment FROM rfq_lane WHERE rfq_id = $1`, [out.rfqId])).rows[0];
      expect(lane).toMatchObject({ mode: 'FCL', origin_text: 'Shanghai', dest_text: 'Jebel Ali' });
      expect((await tx.query(`SELECT role, name, read_by FROM rfq_party WHERE rfq_id = $1`, [out.rfqId])).rows).toEqual([{ role: 'consignee', name: 'Al Noor Trading', read_by: 'image' }]);
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.image_read'`, [out.rfqId])).rowCount).toBe(1);
      const v = await imageReadView(tx, out.rfqId, true);
      expect(v).toMatchObject({ confirmed: false, confirmedBy: null });
      expect(v!.fields.find((x) => x.name === 'origin')).toMatchObject({ value: 'Shanghai', evidence: LINE, editable: true });
      expect((await imageReadView(tx, out.rfqId, false))!.fields.every((x) => x.evidence === '' && x.attachmentId === null)).toBe(true);
    });
  });

  it('partner requests are blocked until a person confirms; a system actor cannot; a person can (recorded); then sourcing may start', async () => {
    const w = await world();
    const out = await go(w, mailOf(w), fake(GOOD).fn);
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    await withTenant(appDb(), w.t, async (tx) => {
      const before = await rfqReadiness(tx, out.rfqId);
      expect(before.partnerRequests.missing.map((m) => m.field)).toContain('image_unconfirmed');
      expect(before.partnerRequests.missing.find((m) => m.field === 'image_unconfirmed')!.text).toBe('Fields were read from an image: confirm them before asking partners');
      expect(before.quotation.ok).toBe(false);
      await expect(assertCanStartPartnerRequests(tx, out.rfqId)).rejects.toBeInstanceOf(NotReady);
      for (const who of ['system:intake', 'system:test', 'automation']) await expect(confirmImageRfq(tx, who, out.rfqId)).rejects.toMatchObject({ code: 'forbidden' });
      expect((await rfqReadiness(tx, out.rfqId)).partnerRequests.missing.map((m) => m.field)).toContain('image_unconfirmed');
      const c = await confirmImageRfq(tx, asUser(w), out.rfqId, { edited: ['goods', 'not_a_field'] });
      expect(c).toMatchObject({ corrected: true });
      const v = (await imageReadView(tx, out.rfqId, true))!;
      expect(v).toMatchObject({ confirmed: true, confirmedBy: { id: w.owner } });
      expect(v.fields.find((x) => x.name === 'goods')!.by).toBe('person');
      expect(v.fields.find((x) => x.name === 'origin')!.by).toBe('image');
      const ev = (await tx.query(`SELECT data, actor FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.image_confirmed'`, [out.rfqId])).rows;
      expect(ev).toHaveLength(1);
      expect(ev[0]!.data).toMatchObject({ corrected: true, edited: ['goods'] });
      expect(ev[0]!.actor).toBe(asUser(w));
      expect((await rfqReadiness(tx, out.rfqId)).partnerRequests.missing.map((m) => m.field)).not.toContain('image_unconfirmed');
      await expect(confirmImageRfq(tx, asUser(w), out.rfqId)).rejects.toMatchObject({ code: 'already_confirmed' });
    });
  });

  it('confirmed as read (nothing edited): corrected false; an RFQ with no image fields has nothing to confirm; another company cannot see or confirm it', async () => {
    const w = await world(), other = await world();
    const out = await go(w, mailOf(w), fake(GOOD).fn);
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    await withTenant(appDb(), other.t, async (tx) => {
      expect(await imageReadView(tx, out.rfqId, true)).toBeNull();
      await expect(confirmImageRfq(tx, asUser(other), out.rfqId)).rejects.toMatchObject({ code: 'not_found' });
    });
    await withTenant(appDb(), w.t, async (tx) => {
      expect(await confirmImageRfq(tx, asUser(w), out.rfqId)).toMatchObject({ corrected: false });
    });
    const plain = await go(w, mailOf(w, { text: 'Please quote 2 x 40HC from Shanghai to Jebel Ali. FOB. Cargo tiles, 24 tons.', attachments: [] }));
    if (plain.outcome !== 'rfq') throw new Error(plain.outcome);
    await withTenant(appDb(), w.t, async (tx) => {
      expect(await imageReadView(tx, plain.rfqId, true)).toBeNull();
      await expect(confirmImageRfq(tx, asUser(w), plain.rfqId)).rejects.toBeInstanceOf(ImageRfqError);
      expect((await rfqReadiness(tx, plain.rfqId)).partnerRequests.missing.map((m) => m.field)).not.toContain('image_unconfirmed');
    });
  });
});

describe('when the images are not read', () => {
  it('a mail with text AND an image attachment uses the text and spends no image read', async () => {
    const w = await world();
    const f = fake(GOOD);
    const out = await go(w, mailOf(w, { text: 'Please quote 2 x 40HC from Shanghai to Jebel Ali. FOB. Cargo tiles, 24 tons. Photo of the packing list attached.' }), f.fn);
    expect(out.outcome).toBe('rfq');
    expect(f.calls).toEqual([]);
    if (out.outcome === 'rfq') expect((await rfqRow(w, out.rfqId)).image_read_fields).toEqual({});
  });
  it('unreadable: a labelled card with the plain reason and the "make an RFQ by hand" hint; capped: the plain cap message', async () => {
    const w = await world();
    const bad = await go(w, mailOf(w), fake({ kind: 'unreadable', reason: 'the photo is too blurred to read', files: [], notes: [] }).fn);
    if (bad.outcome !== 'person') throw new Error(bad.outcome);
    const c1 = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT kind, reason, label FROM triage_item WHERE id = $1`, [bad.triageId])).rows[0]);
    expect(c1).toMatchObject({ kind: 'unreadable', label: null });
    expect(c1.reason).toBe('It could not be read as an enquiry, but it may be one.');   // only the short rule code's sentence is kept: no image text, no mail text
    const cap = await go(w, mailOf(w), fake({ kind: 'capped', message: 'Today’s limit for reading images has been reached. Enter the figures by hand.', files: [], notes: [] }).fn);
    if (cap.outcome !== 'person') throw new Error(cap.outcome);
    expect((await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT kind FROM triage_item WHERE id = $1`, [cap.triageId])).rows[0])).kind).toBe('unreadable');
  });
  it('a reading with no route is a card, not an RFQ; with no reader injected it is a card as before', async () => {
    const w = await world();
    const none = await go(w, mailOf(w), fake({ ...GOOD, read: { ...(GOOD as Extract<ImageEnquiryResult, { kind: 'read' }>).read, facts: { goods: 'tiles' } } } as ImageEnquiryResult).fn);
    expect(none.outcome).toBe('person');
    const off = await go(w, mailOf(w));
    expect(off.outcome).toBe('person');
  });
  it('a stranger writing to a personal mailbox spends no image read; a known contact does', async () => {
    const w = await world();
    const f = fake(GOOD);
    const stranger = await go(w, mailOf(w, { box: 'sara', from: { address: 'x@elsewhere.test', name: 'X' }, subject: 'Hello' }), f.fn);
    expect(stranger.outcome).toBe('noise');
    expect(f.calls).toEqual([]);
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, created_by) VALUES (app_current_tenant(), 'Gulf Tiles', 'gulf tiles', 'test') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Buyer', 'buyer@gulf-tiles.test')`, [c]);
    });
    const known = await go(w, mailOf(w, { box: 'sara' }), f.fn);
    expect(known.outcome).toBe('rfq');
    expect(f.calls).toEqual([1]);
  });
});

describe('"see attached" detection', () => {
  it('only an empty body or a bare "see attached" counts; a real request does not', () => {
    for (const t of ['', '  ', 'See attached.', 'Hi,\nPlease find attached.\nRegards', 'Sent from my iPhone', 'مرفق الصورة', 'Please see the attached photo']) expect(saysOnlySeeAttached(t), t).toBe(true);
    expect(saysOnlySeeAttached('Please quote 2 x 40HC from Shanghai to Jebel Ali this week, we need an answer by Monday, see the photo for the cargo')).toBe(false);
    expect(saysOnlySeeAttached('x'.repeat(300))).toBe(false);
  });
});
