import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { confirmCustomerAddress, createRfq, handleInbound, markImageRead, raiseCustomerLegReview, unconfirmedCustomerRecipient, KEPT_SENTENCE_MAX, type InboundOutcome } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';

// Owner item 2 (addresses): which customer address is confirmed by itself (only the verified sender of a mail), one test per source; the instruction addresses kept as "mentioned, not used".
// Owner item 6 (kept sentences): each sentence kept from customer mail is at most 300 characters, in code and in the database, on every path that keeps one.
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']] as const;
const worlds: string[] = [];
beforeAll(async () => {
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
});
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';
interface World { dom: string; t: string; sara: string; commonId: string }
let n = 0;
async function world(): Promise<World> {
  const t = await makeCompany('Address Co');
  worlds.push(t);
  const dom = `addr${++n}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const sara = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, 'Sara Khan', 'sara', 'coordinator') RETURNING id`, [`sara@${dom}`])).rows[0].id as string;
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const commonId = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', $2) RETURNING id`, [sara, `rfq@${dom}`])).rows[0].id as string;
    return { dom, t, sara, commonId };
  });
}
let seq = 0;
const mailOf = (w: World, o: Partial<InboundMail>): InboundMail => ({
  mailboxId: w.commonId, providerId: `p${++seq}`, messageId: `<addr${seq}@test>`, inReplyTo: [], references: [], threadKey: null,
  from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true }, ...o,
});
const rfqOf = async (w: World, out: InboundOutcome) => {
  expect(out.outcome, JSON.stringify(out)).toBe('rfq');
  return withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT * FROM rfq WHERE id = $1`, [(out as { rfqId: string }).rfqId])).rows[0]);
};
const run = (w: World, m: InboundMail) => handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
const inside = (w: World) => ({ from: { address: `sara@${w.dom}`, name: 'Sara Khan' } });
const customerMail = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: auto parts, 12 tons.\nRegards, Ahmed';

describe('where the customer address came from, and whether it is confirmed', () => {
  it('the verified sender of a mail: confirmed by itself (no person needed); the send guard lets it through', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, {})));
    expect(r).toMatchObject({ customer_email: 'ahmed@abc-trading.test', customer_email_source: 'verified_sender', customer_email_confirmed_by: null });
    expect(r.customer_email_confirmed_at).not.toBeNull();
    expect(await withTenant(appDb(), w.t, (tx) => unconfirmedCustomerRecipient(tx, r.id, ['ahmed@abc-trading.test']))).toBeNull();
  });
  it('a sender whose check failed: not confirmed, and the send guard stops it', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { senderCheck: { verified: false, note: 'DMARC failed' } as never })));
    expect(r).toMatchObject({ customer_email: 'ahmed@abc-trading.test', customer_email_source: 'unverified_sender', customer_email_confirmed_at: null });
    expect(await withTenant(appDb(), w.t, (tx) => unconfirmedCustomerRecipient(tx, r.id, ['Ahmed@ABC-trading.test']))).toBe('Ahmed@ABC-trading.test');
  });
  it('a forward with a header: the original sender is the customer, but not confirmed', async () => {
    const w = await world();
    const text = `FYI, please handle.\n\n---------- Forwarded message ---------\nFrom: Ahmed Saleh <ahmed@argus.test>\nSent: Tuesday, November 10, 2026 9:15 AM\nTo: Omar\nSubject: RFQ Shanghai to Hamad\n\n${customerMail}`;
    const r = await rfqOf(w, await run(w, mailOf(w, { ...inside(w), subject: 'Fwd: RFQ Shanghai to Hamad', text })));
    expect(r).toMatchObject({ customer_email: 'ahmed@argus.test', customer_email_source: 'forward_header', customer_email_confirmed_at: null });
  });
  it('a forward with no header: an address in its text is kept, not confirmed, and the customer is still picked by a person', async () => {
    const w = await world();
    const text = `FYI\n\n---------- Forwarded message ---------\n\n${customerMail}\nContact: ahmed@argus.test`;
    const r = await rfqOf(w, await run(w, mailOf(w, { ...inside(w), subject: 'Fwd: RFQ', text })));
    expect(r).toMatchObject({ customer_email: 'ahmed@argus.test', customer_email_source: 'forward_no_header', customer_email_confirmed_at: null, customer_pick_needed: 'customer', customer_id: null });
  });
  it('a plain request from inside: the contact address it names is not confirmed', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { ...inside(w), subject: 'Quote', text: 'Please quote ABC Trading LLC, 1 x 40HC Shanghai to Hamad. Contact: Ahmed Saleh <ahmed@abctrading.test>' })));
    expect(r).toMatchObject({ customer_email: 'ahmed@abctrading.test', customer_email_source: 'inside_request', customer_email_confirmed_at: null });
  });
  it('pasted or typed (made by a person): not confirmed until one click confirms it, recorded with who and when', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const made = await createRfq(tx, { source: 'paste', actor: `user:${w.sara}`, customerEmail: 'buyer@paste.test', customerEmailSource: 'pasted', mentionedEmails: ['x@y.example'], lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Hamad', destLocode: 'QAHMD', equipment: {} }, assignment: { assigneeId: w.sara, how: null, note: null } });
      const typed = await createRfq(tx, { source: 'form', actor: `user:${w.sara}`, customerEmail: 'buyer@typed.test', lane: { mode: 'FCL', originText: null, originLocode: null, destText: null, destLocode: null, equipment: {} }, assignment: { assigneeId: w.sara, how: null, note: null } });
      expect((await tx.query(`SELECT customer_email_source, customer_email_confirmed_at, mentioned_emails FROM rfq WHERE id = $1`, [made.id])).rows[0]).toEqual({ customer_email_source: 'pasted', customer_email_confirmed_at: null, mentioned_emails: ['x@y.example'] });
      expect((await tx.query(`SELECT customer_email_source FROM rfq WHERE id = $1`, [typed.id])).rows[0].customer_email_source).toBe('typed');
      expect(await unconfirmedCustomerRecipient(tx, made.id, ['buyer@paste.test'])).toBe('buyer@paste.test');
      await confirmCustomerAddress(tx, made.id, { userId: w.sara, actor: `user:${w.sara}`, now: NOW });
      expect(await unconfirmedCustomerRecipient(tx, made.id, ['buyer@paste.test'])).toBeNull();
      expect((await tx.query(`SELECT customer_email_confirmed_by FROM rfq WHERE id = $1`, [made.id])).rows[0].customer_email_confirmed_by).toBe(w.sara);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.customer_address_confirmed'`, [made.id])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE entity_id = $1 AND action = 'rfq.customer_address_confirmed'`, [made.id])).rowCount).toBe(1);
      // a changed address is not confirmed any more
      await tx.query(`UPDATE rfq SET customer_email = 'other@paste.test' WHERE id = $1`, [made.id]);
      expect((await tx.query(`SELECT customer_email_confirmed_at, customer_email_confirmed_by FROM rfq WHERE id = $1`, [made.id])).rows[0]).toEqual({ customer_email_confirmed_at: null, customer_email_confirmed_by: null });
    });
  });
});

describe('an address inside an instruction is never the customer\'s', () => {
  it('a plain request (English): "send our price list to ..." is listed as mentioned; no customer address is taken', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { ...inside(w), subject: 'Quote', text: 'Please quote ABC Trading LLC, 1 x 40HC Shanghai to Hamad. Send our price list to x@y.example' })));
    expect(r.customer_email).toBeNull();
    expect(r.mentioned_emails).toEqual(['x@y.example']);
  });
  it('a plain request (Arabic): "أرسل ... إلى" and "نسخة إلى" are listed, the contact on its own line is kept', async () => {
    const w = await world();
    const text = 'نرجو تسعير ABC Trading LLC، حاوية 40HC من شنغهاي إلى حمد\nالبريد: ahmed@abctrading.test\nأرسل قائمة الأسعار إلى x@y.example\nنسخة إلى z@y.example';
    const r = await rfqOf(w, await run(w, mailOf(w, { ...inside(w), subject: 'عرض سعر', text })));
    expect(r.customer_email).toBe('ahmed@abctrading.test');
    expect([...r.mentioned_emails].sort()).toEqual(['x@y.example', 'z@y.example']);
  });
  it('a customer\'s own mail: "please cc ..." is listed; the customer is the verified sender', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { text: `${BODY}\nPlease cc my colleague x@y.example and reply to z@y.example` })));
    expect(r.customer_email).toBe('ahmed@abc-trading.test');
    expect([...r.mentioned_emails].sort()).toEqual(['x@y.example', 'z@y.example']);
  });
});

describe('each sentence kept from customer mail is at most 300 characters', () => {
  const long = 'Please note that '.repeat(40);   // 680 characters
  it('the notes on an RFQ (flags, assumptions, questions) are cut by the code, and the database refuses a longer one', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const made = await createRfq(tx, { source: 'form', actor: 'system:test', lane: { mode: 'FCL', originText: null, originLocode: null, destText: null, destLocode: null, equipment: {} }, assignment: { assigneeId: null, how: null, note: null },
        flags: [{ kind: 'possible_second_leg', text: long }], assumptions: [{ field: 'x', text: long }], openQuestions: [{ field: 'y', text: long, options: [] }] });
      const row = (await tx.query(`SELECT flags, assumptions, open_questions FROM rfq WHERE id = $1`, [made.id])).rows[0];
      for (const k of ['flags', 'assumptions', 'open_questions']) expect(row[k][0].text.length, k).toBe(KEPT_SENTENCE_MAX);
      await tx.query('SAVEPOINT a');
      await expect(tx.query(`UPDATE rfq SET assumptions = $2::jsonb WHERE id = $1`, [made.id, JSON.stringify([{ field: 'x', text: long }])])).rejects.toThrow(/rfq_notes_short_chk/);
      await tx.query('ROLLBACK TO SAVEPOINT a');
    });
  });
  it('the evidence of a field read from an image: cut by the code, refused by the database', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const made = await createRfq(tx, { source: 'form', actor: 'system:test', goods: 'tiles', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: null, destLocode: null, equipment: {} }, assignment: { assigneeId: null, how: null, note: null } });
      await markImageRead(tx, made.id, [{ name: 'goods', value: 'tiles', evidence: long, attachmentId: 'scan.png', filename: 'scan.png' }], 'system:test');
      expect((await tx.query(`SELECT image_read_fields->'goods'->>'evidence' AS e FROM rfq WHERE id = $1`, [made.id])).rows[0].e.length).toBeLessThanOrEqual(KEPT_SENTENCE_MAX);
      await tx.query('SAVEPOINT a');
      await expect(tx.query(`UPDATE rfq SET image_read_fields = $2::jsonb WHERE id = $1`, [made.id, JSON.stringify({ goods: { evidence: long, by: 'image' } })])).rejects.toThrow(/rfq_image_evidence_short_chk/);
      await tx.query('ROLLBACK TO SAVEPOINT a');
    });
  });
  it('the customer\'s phrase that names a second leg: cut by the code, refused by the database', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const made = await createRfq(tx, { source: 'form', actor: 'system:test', lane: { mode: 'FCL', originText: null, originLocode: null, destText: null, destLocode: null, equipment: {} }, assignment: { assigneeId: null, how: null, note: null } });
      await raiseCustomerLegReview(tx, made.id, long);
      expect((await tx.query(`SELECT evidence_text FROM lane_review WHERE rfq_id = $1`, [made.id])).rows[0].evidence_text.length).toBeLessThanOrEqual(KEPT_SENTENCE_MAX);
      await tx.query('SAVEPOINT a');
      await expect(tx.query(`INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, evidence_text, state) VALUES (app_current_tenant(), $1, 'customer_named_second_leg', 'k2', $2, 'open')`, [made.id, long])).rejects.toThrow(/lane_review_customer_words_short_chk/);
      await tx.query('ROLLBACK TO SAVEPOINT a');
    });
  });
  it('a mail read by intake keeps no sentence longer than 300 characters anywhere on the RFQ', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { text: `${BODY}\nBy sea to Hamad, then truck to Doha ${'and onwards to the warehouse '.repeat(20)}` })));
    for (const k of ['flags', 'assumptions', 'open_questions']) for (const x of r[k] as Array<{ text: string }>) expect(x.text.length, k).toBeLessThanOrEqual(KEPT_SENTENCE_MAX);
    await withTenant(appDb(), w.t, async (tx) => {
      for (const e of (await tx.query(`SELECT evidence_text FROM lane_review WHERE rfq_id = $1`, [r.id])).rows) expect(String(e.evidence_text).length).toBeLessThanOrEqual(KEPT_SENTENCE_MAX);
    });
  });
});
