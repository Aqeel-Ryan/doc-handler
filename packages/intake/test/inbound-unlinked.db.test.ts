import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, makeRfqFromMail, type AttachmentReader } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';

// Places the tests use (shared reference data: added here, removed at the end)
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['QADOH', 'QA', 'Doha', '1--45---'], ['AEJEA', 'AE', 'Jebel Ali', '1-------']] as const;
beforeAll(async () => {
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
});
afterAll(async () => {
  // the lanes point at the shared places: they go first, then the places
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

let worldSeq = 0;
const worlds: string[] = [];
const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';

interface World { dom: string; t: string; owner: string; sara: string; omar: string; nadia: string; ali1: string; ali2: string; commonId: string; saraBox: string; omarBox: string }
async function world(): Promise<World> {
  const t = await makeCompany('World Co');
  worlds.push(t);
  const dom = `w${++worldSeq}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string, handle: string | null, role = 'coordinator') =>
      (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [email, name, handle, role])).rows[0].id as string;
    const owner = await user(`olivia@${dom}`, 'Olivia Owner', 'olivia', 'owner'), sara = await user(`sara@${dom}`, 'Sara Khan', 'sara'), omar = await user(`omar@${dom}`, 'Omar Haddad', 'omar'), nadia = await user(`nadia@${dom}`, 'Nadia Saleh', 'nadia');
    const ali1 = await user(`ali.h@${dom}`, 'Ali Hassan', 'alih'), ali2 = await user(`ali.r@${dom}`, 'Ali Rashid', 'alir');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const mb = async (userId: string, kind: string, addr: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [userId, kind, addr])).rows[0].id as string;
    return { dom, t, owner, sara, omar, nadia, ali1, ali2, commonId: await mb(owner, 'common', `rfq@${dom}`), saraBox: await mb(sara, 'personal', `sara@${dom}`), omarBox: await mb(omar, 'personal', `omar@${dom}`) };
  });
}

let seq = 0;
const mailOf = (w: World, o: Partial<InboundMail> & { box?: 'common' | 'sara' | 'omar' }): InboundMail => {
  seq++;
  const box = o.box ?? 'common';
  return {
    mailboxId: box === 'common' ? w.commonId : box === 'sara' ? w.saraBox : w.omarBox, providerId: `p${seq}`, messageId: `<m${seq}@test>`, inReplyTo: [], references: [], threadKey: null,
    from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true }, ...o,
  };
};



const att = (filename: string): InboundMail['attachments'] => [{ filename, mime: 'application/octet-stream', bytes: new Uint8Array([1, 2, 3]) }];
const reading = (texts: Record<string, { text: string; scanned: boolean }>): AttachmentReader => async (a) => texts[a.filename] ?? { text: '', scanned: true };
const go = (w: World, m: InboundMail, readAttachment?: AttachmentReader) => handleInbound(appDb(), w.t, m, { reader: null, now: NOW, readAttachment });
const stranger = (n: number) => ({ address: `nobody${n}@elsewhere.test`, name: 'Nobody' });
const card = (w: World, id: string) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT kind, label, reason FROM triage_item WHERE id = $1`, [id])).rows[0]);
const THANKS = { subject: 'Hello again', text: 'Thanks for the call yesterday, we will come back to you next week.', from: { address: 'stranger@elsewhere.test', name: 'Someone' } };
const partnerAt = (w: World, email: string) => withTenant(appDb(), w.t, (tx) => tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Seaway', 'seaway', $1)`, [[email]]));

describe('mail with no shipping words that is not linked to an RFQ: where it came from decides', () => {
  it('common mailbox: a stranger\'s chat with no sign is ordinary mail: nothing is kept (no row, no mark)', async () => {
    const w = await world();
    const out = await go(w, mailOf(w, THANKS));
    expect(out.outcome).toBe('noise');
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger`)).rows[0].n).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM triage_item`)).rows[0].n).toBe(0);
    });
  });

  it('personal mailbox: a stranger, a known customer contact and a known partner address that write nothing that asks are all ordinary mail (decision 40: no Possible RFQ without a sign of a request)', async () => {
    const w = await world();
    expect((await go(w, mailOf(w, { ...THANKS, box: 'sara', from: stranger(6) }))).outcome).toBe('noise');
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Known Co', 'known co') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Kim', 'kim@known-co.test')`, [c]);
    });
    await partnerAt(w, 'rates@seaway.test');
    const c1 = await go(w, mailOf(w, { ...THANKS, box: 'sara', from: { address: 'kim@known-co.test', name: 'Kim' } }));
    const c2 = await go(w, mailOf(w, { ...THANKS, box: 'sara', from: { address: 'rates@seaway.test', name: 'Seaway' } }));
    for (const o of [c1, c2]) expect(o.outcome).toBe('noise');
    // a known customer who writes WITH A FILE is a Possible RFQ (a person decides what the file is)
    const withFile = await go(w, mailOf(w, { ...THANKS, box: 'sara', from: { address: 'kim@known-co.test', name: 'Kim' }, attachments: [{ filename: 'notes.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) }] }));
    expect(withFile.outcome).toBe('person');
  });

  it('automatic or bulk mail is ordinary mail even in the common mailbox (and even when a sign is in it); an invoice counts only in the common mailbox or with another sign; an invoice that also asks for a quote is never ordinary', async () => {
    const w = await world();
    expect((await go(w, mailOf(w, { subject: 'Weekly newsletter', text: 'News. Unsubscribe here.' }))).outcome).toBe('noise');
    expect((await go(w, mailOf(w, { subject: 'Container rates this week', text: 'Freight news.', headers: { listUnsubscribe: true } }))).outcome).toBe('noise');   // a List-Unsubscribe header: automatic, even with shipping words in the subject
    expect((await go(w, mailOf(w, { from: { address: 'no-reply@carrier.test', name: 'Carrier' }, subject: 'Your container booking quote', text: 'Booking quote 40HC.' }))).outcome).toBe('noise');
    const inv = { subject: 'Invoice no. 7781', text: 'Please find our invoice no. 7781 for your records. Payment due in 30 days. Please remit to the account below.' };
    const inCommon = await go(w, mailOf(w, inv));
    expect(inCommon.outcome).toBe('noise');   // owner's answer 3: an invoice in the common mailbox is ordinary unless the body asks for a rate
    expect((await go(w, mailOf(w, { ...inv, box: 'sara', from: stranger(8) }))).outcome).toBe('noise');   // a personal mailbox, no other sign: ordinary
    const both = await go(w, mailOf(w, { subject: 'Invoice no. 7781 and a new rate', text: 'Invoice no. 7781 is attached. Also please quote 2 x 40HC from Shanghai to Hamad, FOB, tiles.' }));
    expect(both.outcome).not.toBe('noise');   // an RFQ or a card, never noise
  });

  // F2: a mail whose only sign is a file name or an attachment is a Possible RFQ: the rules cannot settle it, so NOTHING is read for it (no attachment reader runs). The text layer is read when a person
  // presses "Make an RFQ from it" (makeRfqFromMail), which is the full read; the PDF-only enquiry below makes its RFQ from the PDF then. Before F2 intake read the attachment itself.
  it('an attachment with a text layer is NOT read at intake (a Possible RFQ, no reader call); "Make an RFQ from it" reads it, file names too; without any sign the usual rules apply', async () => {
    const w = await world();
    const files = { 'rfq.pdf': { text: 'Please quote 2 x 40HC from Shanghai to Hamad. Cargo: ceramic tiles. FOB.', scanned: false }, 'minutes.docx': { text: 'Minutes of the meeting. Lunch was good.', scanned: false } };
    const asked: string[] = [];
    const read: AttachmentReader = async (a) => { asked.push(a.filename); return reading(files)(a); };
    const m1 = mailOf(w, { subject: 'See attached', text: 'Please see the attached.', attachments: att('rfq.pdf') });
    const yes = await go(w, m1, read);
    expect(yes.outcome).toBe('person');   // a sign (the file name), nothing settles it: a Possible RFQ
    expect(asked).toEqual([]);            // and nothing was read
    const made = await makeRfqFromMail(appDb(), w.t, m1, w.sara, { reader: null, now: NOW, readAttachment: read });
    expect(asked).toEqual(['rfq.pdf']);
    await withTenant(appDb(), w.t, async (tx) => {
      const lane = (await tx.query(`SELECT origin_text, dest_text FROM rfq_lane WHERE rfq_id = $1`, [made.rfqId])).rows[0];
      expect(lane).toMatchObject({ origin_text: 'Shanghai', dest_text: 'Hamad' });   // the fields came from the PDF: the mail's own text has none
      expect((await tx.query(`SELECT goods FROM rfq WHERE id = $1`, [made.rfqId])).rows[0].goods).toMatch(/tiles/i);
    });
    const no = await go(w, mailOf(w, { subject: 'Notes', text: 'The notes are attached.', box: 'sara', from: stranger(1), attachments: att('minutes.docx') }), read);
    expect(no.outcome).toBe('noise');   // a personal mailbox, nothing that signs an RFQ: ordinary mail
    const m3 = mailOf(w, { subject: 'Documents', text: 'Attached.', box: 'sara', from: stranger(2), attachments: att('RFQ container quote.pdf') });
    const named = await go(w, m3, reading({ 'RFQ container quote.pdf': { text: 'Shanghai to Hamad, 2 x 40HC, FOB, tiles.', scanned: false } }));
    expect(named.outcome).toBe('person');
    expect(asked).toEqual(['rfq.pdf']);   // still the one read made by the click
  });

  it('a mail whose only content is an attachment that cannot be read (a scanned file) counts in the common mailbox (a Possible RFQ, nothing read); in a personal mailbox, from a stranger, it is ordinary mail', async () => {
    const w = await world();
    const asked: string[] = [];
    const read: AttachmentReader = async (a) => { asked.push(a.filename); return { text: '', scanned: true }; };
    const o = await go(w, mailOf(w, { subject: 'Scan', text: 'See attached.', from: stranger(3), attachments: att('scan.pdf') }), read);
    expect(o.outcome).toBe('person');
    expect(await card(w, (o as { triageId: string }).triageId)).toMatchObject({ kind: 'other' });   // F2: before, the reader tried the file and the card said "unreadable"
    const p = await go(w, mailOf(w, { subject: 'Scan', text: 'See attached.', box: 'sara', from: stranger(9), attachments: att('scan.pdf') }), read);
    expect(p.outcome).toBe('noise');
    expect(asked).toEqual([]);
  });

  it('"Make an RFQ from it" on a mail that has only a live mark (nothing stored for it): the record is made at that moment, the RFQ is the person\'s, the mail is on the RFQ\'s bunch; a second try is refused', async () => {
    const w = await world();
    const m = mailOf(w, { ...THANKS, box: 'sara', from: stranger(4) });
    expect((await go(w, m)).outcome).toBe('noise');
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger`)).rows[0].n).toBe(0));
    const made = await makeRfqFromMail(appDb(), w.t, m, w.sara, { reader: null, now: NOW });
    expect(made.reference).toMatch(/^RFQ-/);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT outcome, from_addr, subject FROM inbound_ledger`)).rows).toEqual([{ outcome: 'rfq', from_addr: null, subject: null }]);
      expect((await tx.query(`SELECT state, from_addr, subject FROM triage_item`)).rows).toEqual([{ state: 'made_rfq', from_addr: null, subject: null }]);
      expect((await tx.query(`SELECT assignee_id, assigned_how FROM rfq WHERE id = $1`, [made.rfqId])).rows[0]).toMatchObject({ assignee_id: w.sara, assigned_how: 'manual' });
      expect((await tx.query(`SELECT provider_id, role FROM rfq_mail_ref WHERE rfq_id = $1`, [made.rfqId])).rows).toEqual([{ provider_id: m.providerId, role: 'customer' }]);
    });
    await expect(makeRfqFromMail(appDb(), w.t, m, w.sara, { reader: null, now: NOW })).rejects.toThrow(/already on RFQ-/);
  });
});
