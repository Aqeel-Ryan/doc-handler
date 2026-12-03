import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, makeRfqFromNoise, type AttachmentReader } from '../src/service/index.ts';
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
  it('common mailbox: every mail from an outside person is a labelled card', async () => {
    const w = await world();
    const out = await go(w, mailOf(w, THANKS));
    expect(out.outcome).toBe('person');
    expect(await card(w, (out as { triageId: string }).triageId)).toMatchObject({ kind: 'other', label: 'probably_not_rfq' });
  });

  it('personal mailbox: a stranger is noise; a known customer contact and a known partner address are labelled cards', async () => {
    const w = await world();
    expect((await go(w, mailOf(w, { ...THANKS, box: 'sara', from: stranger(6) }))).outcome).toBe('noise');
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Known Co', 'known co') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Kim', 'kim@known-co.test')`, [c]);
    });
    await partnerAt(w, 'rates@seaway.test');
    const c1 = await go(w, mailOf(w, { ...THANKS, box: 'sara', from: { address: 'kim@known-co.test', name: 'Kim' } }));
    const c2 = await go(w, mailOf(w, { ...THANKS, box: 'sara', from: { address: 'rates@seaway.test', name: 'Seaway' } }));
    for (const o of [c1, c2]) { expect(o.outcome).toBe('person'); expect(await card(w, (o as { triageId: string }).triageId)).toMatchObject({ label: 'probably_not_rfq' }); }
  });

  it('automatic or bulk mail is noise even in the common mailbox; a plain invoice stays noise in every mailbox; an invoice that also asks for a quote is never noise', async () => {
    const w = await world();
    expect((await go(w, mailOf(w, { subject: 'Weekly newsletter', text: 'News. Unsubscribe here.' }))).outcome).toBe('noise');
    const inv = { subject: 'Invoice no. 7781', text: 'Please find our invoice no. 7781 for your records. Payment due in 30 days. Please remit to the account below.' };
    expect((await go(w, mailOf(w, inv))).outcome).toBe('noise');
    expect((await go(w, mailOf(w, { ...inv, box: 'sara' }))).outcome).toBe('noise');
    const both = await go(w, mailOf(w, { subject: 'Invoice no. 7781 and a new rate', text: 'Invoice no. 7781 is attached. Also please quote 2 x 40HC from Shanghai to Hamad, FOB, tiles.' }));
    expect(both.outcome).not.toBe('noise');   // an RFQ or a card, never noise
  });

  it('an attachment with a text layer is checked for shipping words (file names too): it is read as a possible enquiry; without them the usual rules apply', async () => {
    const w = await world();
    const read = reading({ 'rfq.pdf': { text: 'Please quote 2 x 40HC from Shanghai to Hamad. Cargo: ceramic tiles. FOB.', scanned: false }, 'minutes.docx': { text: 'Minutes of the meeting. Lunch was good.', scanned: false } });
    const yes = await go(w, mailOf(w, { subject: 'See attached', text: 'Please see the attached.', attachments: att('rfq.pdf') }), read);
    expect(yes.outcome).toBe('rfq');
    const no = await go(w, mailOf(w, { subject: 'Notes', text: 'The notes are attached.', box: 'sara', from: stranger(1), attachments: att('minutes.docx') }), read);
    expect(no.outcome).toBe('noise');
    const named = await go(w, mailOf(w, { subject: 'Documents', text: 'Attached.', box: 'sara', from: stranger(2), attachments: att('RFQ container quote.pdf') }), reading({ 'RFQ container quote.pdf': { text: 'Shanghai to Hamad, 2 x 40HC, FOB, tiles.', scanned: false } }));
    expect(named.outcome).toBe('rfq');
  });

  it('a mail whose only content is an attachment that cannot be read (a scanned file), from an outside person, is a card that says so, in any mailbox', async () => {
    const w = await world();
    const o = await go(w, mailOf(w, { subject: 'Scan', text: 'See attached.', box: 'sara', from: stranger(3), attachments: att('scan.pdf') }), reading({ 'scan.pdf': { text: '', scanned: true } }));
    expect(o.outcome).toBe('person');
    expect((await card(w, (o as { triageId: string }).triageId)).reason).toMatch(/attachment Spot could not read/);
  });

  it('"Not read as RFQs": a person makes an RFQ from a noise row within 14 days; an older row is refused; the row then shows as an RFQ', async () => {
    const w = await world();
    const m = mailOf(w, { ...THANKS, box: 'sara', from: stranger(4) });
    expect((await go(w, m)).outcome).toBe('noise');
    const lid = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT id, provider_ref FROM inbound_ledger WHERE outcome = 'noise'`)).rows[0]);
    expect(lid.provider_ref).toBe(m.providerId);
    const made = await makeRfqFromNoise(appDb(), w.t, lid.id, m, w.sara, { reader: null, now: NOW });
    expect(made.reference).toMatch(/^RFQ-/);
    expect(await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT outcome FROM inbound_ledger WHERE id = $1`, [lid.id])).rows[0].outcome)).toBe('rfq');
    const old = mailOf(w, { ...THANKS, box: 'sara', from: stranger(5) });
    await go(w, old);
    await withTenant(appDb(), w.t, (tx) => tx.query(`UPDATE inbound_ledger SET created_at = now() - interval '20 days' WHERE outcome = 'noise'`));
    const row = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT id FROM inbound_ledger WHERE outcome = 'noise'`)).rows[0]);
    await expect(makeRfqFromNoise(appDb(), w.t, row.id, old, w.sara, { reader: null, now: NOW })).rejects.toThrow(/not in the "Not read as RFQs" list/);
  });
});
