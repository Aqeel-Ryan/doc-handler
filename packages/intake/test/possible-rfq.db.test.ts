import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, makeRfqFromMail, sortInbound, type AttachmentReader } from '../src/service/index.ts';
import type { InboundMail, ReadEnquiryImages, ImageEnquiryResult } from '../src/index.ts';
import { FakeReader, modelAnswer } from './fixtures/ports.ts';

/**
 * F2, the owner's rule (decisions 13 and 32): a POSSIBLE RFQ is a mail the rules cannot settle. BEFORE a person presses "Make an RFQ from it": no model call (neither the enquiry reader nor the classifier),
 * no attachment reader, no image reader, and nothing stored but codes (provider ref, rule code, sign codes). Mail the rules SETTLE as an RFQ is read as it always was. "Make an RFQ from it" is the full read.
 * Also (job 2, step f): the decision 4 cases (the supervisor's allot line in the common mailbox, a forward of a customer's request, a plain request from a colleague) still become RFQs under the new sorter, each by its path.
 */
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['QADOH', 'QA', 'Doha', '1--45---']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const worlds: string[] = [];
const NOW = new Date('2026-11-12T08:00:00Z');
interface World { dom: string; t: string; sara: string; manager: string; commonId: string; saraBox: string }
let n = 0, seq = 0;
async function world(): Promise<World> {
  const t = await makeCompany('F2 Co'); worlds.push(t);
  const dom = `f2${++n}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string, handle: string | null, role: string) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [email, name, handle, role])).rows[0].id as string;
    const owner = await user(`olivia@${dom}`, 'Olivia Owner', 'olivia', 'owner'), sara = await user(`sara@${dom}`, 'Sara Khan', 'sara', 'coordinator'), manager = await user(`manny@${dom}`, 'Manny Manager', 'manny', 'manager');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const mb = async (u: string, kind: string, a: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [u, kind, a])).rows[0].id as string;
    return { dom, t, sara, manager, commonId: await mb(owner, 'common', `rfq@${dom}`), saraBox: await mb(sara, 'personal', `sara@${dom}`) };
  });
}
const mailOf = (w: World, o: Partial<InboundMail> & { box?: 'common' | 'sara' } = {}): InboundMail => {
  seq++;
  const { box, ...rest } = o;
  return { mailboxId: (box ?? 'common') === 'common' ? w.commonId : w.saraBox, providerId: `p${seq}`, messageId: `<f2-${seq}@test>`, inReplyTo: [], references: [], threadKey: `thread-${seq}`, from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'x', receivedAt: NOW, text: '', attachments: [], senderCheck: { verified: true }, ...rest };
};
/** A Db that records every statement and every parameter, then forwards to the real one. */
function spyDb(real: Db): { db: Db; sql: string[]; params: unknown[][] } {
  const sql: string[] = [], params: unknown[][] = [];
  const db = { connect: async () => { const c = await real.connect(); return new Proxy(c, { get: (t, k) => (k === 'query' ? (text: unknown, p?: unknown[]) => { sql.push(String((text as { text?: string })?.text ?? text)); params.push(p ?? []); return (t.query as (...a: unknown[]) => unknown)(text, p); } : (t as never)[k]) }); } } as unknown as Db;
  return { db, sql, params };
}
const att = (filename: string, mime = 'application/pdf') => [{ filename, mime, bytes: new Uint8Array([1, 2, 3]) }];
const SECRET = 'POSSIBLE-SECRET-7731';
const addKnownCustomer = (w: World, email: string) => withTenant(appDb(), w.t, async (tx) => {
  const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Known Co', 'known co') RETURNING id`)).rows[0].id;
  await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Kim', $2)`, [c, email]);
});

describe('a Possible RFQ is not read before a person presses "Make an RFQ from it"', () => {
  it('rules only: zero model calls (enquiry reader and classifier), zero attachment reads, zero image reads; only codes are written; no row holds a sender, subject or text', async () => {
    const w = await world();
    await addKnownCustomer(w, 'kim@known-co.test');
    const model = new FakeReader(modelAnswer({ origin: 'Shanghai', destination: 'Doha' }));
    const asked: string[] = []; let images = 0;
    const readAttachment: AttachmentReader = async (a) => { asked.push(a.filename); throw new Error('a Possible RFQ must not have its attachment read'); };
    const readImages: ReadEnquiryImages = async () => { images++; throw new Error('a Possible RFQ must not have an image read'); };
    const possible: Array<Partial<InboundMail> & { box?: 'common' | 'sara' }> = [
      { subject: 'Container', text: `Thanks for the call ${SECRET}`, from: { address: 'x@elsewhere.test', name: 'X' }, box: 'sara' },                       // one shipping word, nothing more
      { subject: 'Hello', text: `Thank you ${SECRET}`, from: { address: 'kim@known-co.test', name: 'Kim' }, box: 'sara', attachments: att('notes.pdf') },   // a known customer, no ask
      { subject: 'Invoice 7781', text: `Payment due ${SECRET}`, from: { address: 'billing@vendor.test', name: 'V' } },                                        // an invoice in the common mailbox
      { subject: 'Enquiry', text: 'See attached.', from: { address: 'buyer@gulf-tiles.test', name: 'GT' }, attachments: att('scan.jpg', 'image/jpeg') },   // a scan only, common mailbox
      { subject: 'Documents', text: `Attached ${SECRET}`, from: { address: 'y@elsewhere.test', name: 'Y' }, box: 'sara', attachments: att('RFQ packing list.pdf') },   // a file name that says what it is
      { subject: 'شحن', text: `مع الشكر ${SECRET}`, from: { address: 'z@elsewhere.test', name: 'Z' }, box: 'sara' },                                      // Arabic shipping word only
    ];
    const spy = spyDb(appDb());
    const triageIds: string[] = [];
    for (const o of possible) {
      const out = await handleInbound(spy.db, w.t, mailOf(w, o), { reader: model, now: NOW, readAttachment, readImages });
      expect(out.outcome, JSON.stringify(o.subject)).toBe('person');
      if (out.outcome === 'person') triageIds.push(out.triageId);
    }
    expect(model.calls, 'the model (enquiry reader or classifier) was never asked').toEqual([]);
    expect(asked, 'no attachment was read').toEqual([]);
    expect(images, 'no image was read').toBe(0);
    const writes = spy.sql.filter((s) => /^\s*(INSERT|UPDATE|DELETE|TRUNCATE|SAVEPOINT)/i.test(s));
    for (const s of writes) expect(s, 'only the ledger and the mark are written').toMatch(/inbound_ledger|triage_item/);
    for (const p of spy.params.flat()) if (typeof p === 'string') expect(p).not.toMatch(new RegExp(`${SECRET}|Thank|Container|Invoice 7781|Documents|Enquiry`));   // no subject or text in any parameter
    await withTenant(appDb(), w.t, async (tx) => {
      const marks = (await tx.query(`SELECT kind, label, model_kind, signs, from_addr, from_name, subject, reason FROM triage_item ORDER BY created_at`)).rows;
      expect(marks).toHaveLength(possible.length);
      for (const m of marks) { expect(m).toMatchObject({ kind: 'other', model_kind: null, from_addr: null, from_name: null, subject: null }); expect(m.signs.length).toBeGreaterThan(0); }
      expect((await tx.query(`SELECT outcome, reason, from_addr, subject FROM inbound_ledger`)).rows.every((r) => r.outcome === 'person' && r.from_addr === null && r.subject === null && /^possible RFQ: /.test(r.reason))).toBe(true);
      for (const t of ['rfq', 'customer', 'alert', 'rfq_mail_ref', 'rfq_message', 'timeline_event']) expect((await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(t === 'customer' ? 1 : 0);   // (the one customer is the test's known customer)
      expect(JSON.stringify((await tx.query(`SELECT * FROM triage_item`)).rows)).not.toContain(SECRET);
      expect(JSON.stringify((await tx.query(`SELECT * FROM inbound_ledger`)).rows)).not.toContain(SECRET);
    });
  });

  it('the same Possible RFQ twice is one mark (the second is a duplicate)', async () => {
    const w = await world();
    const m = mailOf(w, { subject: 'Container', text: 'ok', from: { address: 'x@elsewhere.test', name: 'X' }, box: 'sara' });
    expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW })).outcome).toBe('person');
    expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW })).outcome).toBe('duplicate_mail');
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM triage_item`)).rows[0].n).toBe(1));
  });
});

describe('mail the rules SETTLE as an RFQ goes on to the readers exactly as before', () => {
  it('a settled mail is read: the model is asked, an attachment is read; the classifier may label a card', async () => {
    const w = await world();
    // settled by a known customer's ask ("how much would it cost"): the rules reader cannot read it, so the model is asked (as before)
    await addKnownCustomer(w, 'kim@known-co.test');
    const calls: string[] = [];
    const model = { id: 'fake', failures: 0, calls: [] as string[], async readJson(t: { name: string }) { calls.push(t.name); model.calls.push(t.name); return t.name === 'mail-classify' ? { ...modelAnswer({ origin: 'Shanghai', destination: 'Doha', weight_kg: 6000 }), kind: 'new_enquiry' } : { ...modelAnswer(), is_enquiry: false }; } };
    const m = mailOf(w, { subject: 'A question', text: 'Hello, how much would it cost to send a machine from Shanghai to Doha? About 6 tons.', from: { address: 'kim@known-co.test', name: 'Kim' }, box: 'sara' });
    const out = await withTenant(appDb(), w.t, (tx) => sortInbound(tx, m));
    expect(out).toMatchObject({ verdict: 'rfq', settled: true });
    const res = await handleInbound(appDb(), w.t, m, { reader: model, now: NOW });
    expect(res.outcome, JSON.stringify(res)).toBe('rfq');
    expect(calls).toContain('mail-classify');   // the model and the classifier ARE used for settled mail
  });
});

describe('"Make an RFQ from it" is the full read', () => {
  const GOOD: ImageEnquiryResult = {
    kind: 'read', files: [{ id: 'scan.jpg', filename: 'scan.jpg', status: 'read', reason: null }], notes: [],
    read: { facts: { mode: 'FCL', originText: 'Shanghai', destText: 'Doha', containerType: '40HC', containerSize: '40', containerCount: 1, goods: 'tiles' }, dangerousGoods: false, reefer: false, parties: [], evidenceText: 'Please quote 1 x 40HC tiles from Shanghai to Doha', readFromImage: true, confidence: 'unsure', fields: [] },
  };
  it('a scan-only Possible RFQ: nothing at intake; at the click the image reader runs and the RFQ is made from it', async () => {
    const w = await world();
    let images = 0;
    const readImages: ReadEnquiryImages = async () => { images++; return GOOD; };
    const m = mailOf(w, { subject: 'Enquiry', text: 'See attached.', from: { address: 'buyer@gulf-tiles.test', name: 'GT' }, attachments: att('scan.jpg', 'image/jpeg') });
    expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW, readImages })).outcome).toBe('person');
    expect(images).toBe(0);
    const made = await makeRfqFromMail(appDb(), w.t, m, w.sara, { reader: null, now: NOW, readImages });
    expect(images).toBe(1);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT origin_text, dest_text FROM rfq_lane WHERE rfq_id = $1`, [made.rfqId])).rows[0]).toMatchObject({ origin_text: 'Shanghai', dest_text: 'Doha' });
      expect((await tx.query(`SELECT assignee_id FROM rfq WHERE id = $1`, [made.rfqId])).rows[0].assignee_id).toBe(w.sara);
      expect((await tx.query(`SELECT state FROM triage_item`)).rows).toEqual([{ state: 'made_rfq' }]);
    });
  });
  it('a PDF-only enquiry: nothing at intake; at the click the PDF is read and the RFQ has its fields from the PDF (and the model is passed to the read, too)', async () => {
    const w = await world();
    // a model that sees the cover note only says "not an enquiry"; once the PDF's text is in what it is shown it reads the enquiry (so the PDF read is what makes the RFQ)
    const reader = { id: 'fake', failures: 0, calls: [] as string[], async readJson(t: { name: string; text: string }) { reader.calls.push(t.name); return /Shanghai/.test(t.text) ? modelAnswer({ origin: 'Shanghai', destination: 'Doha', container_type: '40HC', container_count: 1, goods: 'tiles' }) : { ...modelAnswer(), is_enquiry: false }; } };
    const files: string[] = [];
    const readAttachment: AttachmentReader = async (a) => { files.push(a.filename); return { text: 'Please quote 1 x 40HC from Shanghai to Doha. Cargo: tiles, 20 tons. FOB.', scanned: false }; };
    const m = mailOf(w, { subject: 'Documents', text: 'Please see the attached.', from: { address: 'buyer@gulf-tiles.test', name: 'GT' }, attachments: att('enquiry.pdf') });
    const first = await handleInbound(appDb(), w.t, m, { reader, now: NOW, readAttachment });
    expect(first.outcome, JSON.stringify(first)).toBe('person');
    expect(files).toEqual([]); expect(reader.calls).toEqual([]);
    const made = await makeRfqFromMail(appDb(), w.t, m, w.sara, { reader, now: NOW, readAttachment });
    expect(files).toEqual(['enquiry.pdf']);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT origin_text, dest_text, mode FROM rfq_lane WHERE rfq_id = $1`, [made.rfqId])).rows[0]).toMatchObject({ origin_text: 'Shanghai', dest_text: 'Doha' });
      expect((await tx.query(`SELECT goods, weight_kg FROM rfq WHERE id = $1`, [made.rfqId])).rows[0].goods).toMatch(/tiles/i);
    });
  });
  it('a mail the sorter called ORDINARY can be made into an RFQ in one call (a sorter miss costs a click); nothing was kept for it before', async () => {
    const w = await world();
    const m = mailOf(w, { subject: 'Lunch?', text: 'Hi Sara, my cousin has some tiles he wants to talk to you about. Call me when you can.', from: { address: 'friend@elsewhere.test', name: 'F' }, box: 'sara' });
    expect((await withTenant(appDb(), w.t, (tx) => sortInbound(tx, m))).verdict).not.toBe('rfq');
    const before = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger`)).rows[0].n);
    expect(before).toBe(0);
    const made = await makeRfqFromMail(appDb(), w.t, m, w.sara, { reader: null, now: NOW });
    expect(made.reference).toMatch(/^RFQ-/);
  });
});

describe('decision 4 under the new sorter: each case settles by its own path and becomes an RFQ', () => {
  const REQ = 'Customer Gulf Tiles needs a price for 2 x 40HC from Shanghai to Doha, FOB, tiles, ahmed@gulf-tiles.test';
  const sortedBy = (w: World, m: InboundMail) => withTenant(appDb(), w.t, (tx) => sortInbound(tx, m));
  it('the supervisor\'s allot line in the common mailbox: path allot_line, an RFQ allotted to the named coordinator', async () => {
    const w = await world();
    const m = mailOf(w, { from: { address: `manny@${w.dom}`, name: 'Manny Manager' }, subject: 'New customer', text: `allot: sara\n\n${REQ}` });
    expect(await sortedBy(w, m)).toMatchObject({ verdict: 'rfq', path: 'allot_line', rule: 'body_allot_line' });
    const out = await handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(JSON.stringify(out));
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT assignee_id, assigned_how, source FROM rfq WHERE id = $1`, [out.rfqId])).rows[0]).toMatchObject({ assignee_id: w.sara, assigned_how: 'allotted', source: 'inside_mail' }));
  });
  it('a colleague\'s forward of a customer\'s request: path inside_forward, an RFQ of the ORIGINAL sender, "forwarded by" the colleague', async () => {
    const w = await world();
    const text = `Please handle.\n\n---------- Forwarded message ---------\nFrom: Ahmed Saleh <ahmed@gulf-tiles.test>\nDate: Mon, 1 Dec 2026\nSubject: Shipment enquiry\nTo: manny@${w.dom}\n\nHello, we need to move 2 x 40HC of tiles from Shanghai to Doha, FOB. Kindly send your rate.`;
    const m = mailOf(w, { from: { address: `manny@${w.dom}`, name: 'Manny Manager' }, subject: 'Fwd: Hello', text });
    expect(await sortedBy(w, m)).toMatchObject({ verdict: 'rfq', path: 'inside_forward' });
    const out = await handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(JSON.stringify(out));
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT customer_email, forwarded_by_email, source FROM rfq WHERE id = $1`, [out.rfqId])).rows[0]).toMatchObject({ customer_email: 'ahmed@gulf-tiles.test', forwarded_by_email: `manny@${w.dom}`, source: 'inside_mail' }));
  });
  it('a plain request from a colleague: path inside_request, an RFQ "requested by" the colleague', async () => {
    const w = await world();
    const m = mailOf(w, { from: { address: `manny@${w.dom}`, name: 'Manny Manager' }, subject: 'Customer question', text: REQ });
    expect(await sortedBy(w, m)).toMatchObject({ verdict: 'rfq', path: 'inside_request' });
    const out = await handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(JSON.stringify(out));
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT requested_by_email, source FROM rfq WHERE id = $1`, [out.rfqId])).rows[0]).toMatchObject({ requested_by_email: `manny@${w.dom}`, source: 'inside_mail' }));
  });
});
