import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeSecondLane } from '../src/service/lanes.ts';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { assertCanDraftQuotation, assertCanStartPartnerRequests, confirmCustomerName, handleInbound, rfqReadiness, setReplyBasis, type InboundOutcome } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';
import { eml } from './fixtures/ports.ts';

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
const run = (w: World, m: InboundMail): Promise<InboundOutcome> => handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
const rfqOf = async (w: World, out: InboundOutcome) => {
  expect(out.outcome).toBe('rfq');
  return withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT r.*, c.name AS customer_name FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [(out as { rfqId: string }).rfqId])).rows[0]);
};

describe('assignment: first match wins', () => {
  it('a customer mail to the common mailbox becomes one unassigned RFQ with a new customer made from the sender (a name and an email)', async () => {
    const w = await world();
    const out = await run(w, mailOf(w, {}));
    const r = await rfqOf(w, out);
    expect(r).toMatchObject({ assignee_id: null, source: 'common_mailbox', customer_name: 'Abc Trading', customer_email: 'ahmed@abc-trading.test', stage: 'new', status: 'open' });   // the display name is the CONTACT; the company is taken from the email domain
    await withTenant(appDb(), w.t, async (tx) => {
      const lane = (await tx.query(`SELECT * FROM rfq_lane WHERE rfq_id = $1`, [r.id])).rows[0];
      expect(lane).toMatchObject({ mode: 'FCL', origin_locode: 'CNSGH', dest_locode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } });
      expect(r.reference).toMatch(/^RFQ-2026-0001$/);
    });
  });
  it('2. arrived in a coordinator\'s own mailbox: that coordinator', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] })));
    expect(r).toMatchObject({ assignee_id: w.sara, assigned_how: 'own_mailbox' });
  });
  it('3. an existing customer: the account owner', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, account_owner_id) VALUES (app_current_tenant(), 'ABC Trading', 'abc trading', $1) RETURNING id`, [w.nadia])).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Ahmed', 'ahmed@abc-trading.test')`, [c]);
    });
    const r = await rfqOf(w, await run(w, mailOf(w, {})));
    expect(r).toMatchObject({ assignee_id: w.nadia, assigned_how: 'account_owner' });
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM customer`)).rows[0].n).toBe(1));   // the existing customer was used
  });
  it('4. a lane rule the Owner set', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, (tx) => tx.query(`INSERT INTO assignment_rule (tenant_id, position, mode, origin_country, dest_country, assignee_id) VALUES (app_current_tenant(), 1, 'FCL', 'CN', 'QA', $1)`, [w.omar]));
    const r = await rfqOf(w, await run(w, mailOf(w, {})));
    expect(r).toMatchObject({ assignee_id: w.omar, assigned_how: 'lane_rule' });
  });
  it('1. allotted in the mail: a coordinator in To or Cc beside the common mailbox (inside sender)', async () => {
    const w = await world();
    const out = await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, to: [`rfq@${w.dom}`], cc: [`sara@${w.dom}`], subject: 'Quote', text: 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed ahmed@abc-trading.test' }));
    expect(await rfqOf(w, out)).toMatchObject({ assignee_id: w.sara, assigned_how: 'allotted', source: 'inside_mail', requested_by_email: `olivia@${w.dom}` });
  });
  it('1. allotted by an allot line: allot: sara, allotted to: omar@..., @nadia (name, email or handle)', async () => {
    const w = await world();
    const from = { address: `olivia@${w.dom}`, name: 'Olivia Owner' };
    const req = 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed ahmed@abc-trading.test';
    for (const [line, who] of [['allot: sara', w.sara], [`allotted to: omar@${w.dom}`, w.omar], ['@nadia', w.nadia]] as const) {
      const r = await rfqOf(w, await run(w, mailOf(w, { from, subject: `Quote ${line}`, text: `${line}\n${req}` })));
      expect(r, line).toMatchObject({ assignee_id: who, assigned_how: 'allotted' });
    }
  });
  it('an outsider\'s allot line is ignored', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { text: `allot: sara\n${BODY}` })));
    expect(r.assignee_id).toBeNull(); expect(r.assigned_note).toBeNull();
  });
  it('a name that matches nobody, or two people, leaves it unassigned with the reason shown', async () => {
    const w = await world();
    const from = { address: `olivia@${w.dom}`, name: 'Olivia Owner' };
    const req = 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed ahmed@abc-trading.test';
    const nobody = await rfqOf(w, await run(w, mailOf(w, { from, text: `allot: zainab\n${req}` })));
    expect(nobody.assignee_id).toBeNull(); expect(nobody.assigned_note).toContain('"zainab" matches nobody');
    const two = await rfqOf(w, await run(w, mailOf(w, { from, text: `allot: ali\n${req}` })));
    expect(two.assignee_id).toBeNull(); expect(two.assigned_note).toContain('more than one person');
  });
});

describe('inside mail: three shapes', () => {
  const customerMail = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: auto parts, 12 tons.\nRegards, Ahmed';
  const inline = (body: string) => `FYI, please handle.\n\n---------- Forwarded message ---------\nFrom: Ahmed Saleh <ahmed@argus.test>\nSent: Tuesday, November 10, 2026 9:15 AM\nTo: Omar\nSubject: RFQ Shanghai to Hamad\n\n${body}`;
  

  it('an inline forward: the customer is the innermost outside sender; the forwarder is "requested by", never the customer', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Fwd: RFQ Shanghai to Hamad', text: inline(customerMail) })));
    expect(r).toMatchObject({ source: 'inside_mail', customer_email: 'ahmed@argus.test', forwarded_by_email: `olivia@${w.dom}`, requested_by_email: `olivia@${w.dom}` });
    expect(r.customer_pick_needed).toBeNull();
  });
  it('an attached .eml', async () => {
    const w = await world();
    const orig = eml({ from: 'ahmed@argus.test', fromName: 'Ahmed Saleh', subject: 'RFQ Shanghai to Hamad', body: customerMail, messageId: '<orig-eml@argus>' });
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Fwd: RFQ', text: 'see attached', attachments: [{ filename: 'rfq.eml', mime: 'message/rfc822', bytes: orig }] })));
    expect(r).toMatchObject({ customer_email: 'ahmed@argus.test', forwarded_by_email: `olivia@${w.dom}` });
  });
  it('an Arabic Outlook forward', async () => {
    const w = await world();
    const text = 'للتنفيذ\n\nمن: أحمد صالح <ahmed@argus.test>\nتم الإرسال: الثلاثاء، 10 نوفمبر 2026 9:15 ص\nإلى: عمر\nالموضوع: عرض سعر شحن\n\nنريد عرض سعر لحاوية 40HC من شنغهاي إلى حمد';
    const out = await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'إعادة توجيه: عرض سعر شحن', text }));
    const r = await rfqOf(w, out);
    expect(r).toMatchObject({ customer_email: 'ahmed@argus.test', source: 'inside_mail' });
  });
  it('a forward of a forward: the innermost outside sender is the customer', async () => {
    const w = await world();
    const text = `Pls see\n\n---------- Forwarded message ---------\nFrom: Omar Haddad <omar@${w.dom}>\nSubject: Fwd: RFQ Shanghai to Hamad\nTo: sara@${w.dom}\n\nCan you take this?\n\n---------- Forwarded message ---------\nFrom: Ahmed Saleh <ahmed@argus.test>\nSubject: RFQ Shanghai to Hamad\nTo: omar@${w.dom}\n\n${customerMail}`;
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Fwd: Fwd: RFQ', text })));
    expect(r.customer_email).toBe('ahmed@argus.test');
  });
  it('no outside sender found: the RFQ is held until the coordinator picks the customer', async () => {
    const w = await world();
    const text = `FYI\n\n---------- Forwarded message ---------\nFrom: Omar Haddad <omar@${w.dom}>\nSubject: RFQ\nTo: sara@${w.dom}\n\nPlease quote 2 x 40HC from Shanghai to Hamad. Cargo: auto parts.`;
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Fwd: RFQ', text })));
    expect(r.customer_pick_needed).toBe('customer'); expect(r.customer_id).toBeNull(); expect(r.held_reason).toContain('pick the customer');
  });
  it('a plain request naming an EXISTING customer uses it', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'ABC Trading LLC', 'abc trading llc') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Ahmed', 'ahmed@abc-trading.test')`, [c]);
    });
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Quote', text: 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed ahmed@abc-trading.test' })));
    expect(r.customer_name).toBe('ABC Trading LLC'); expect(r.customer_pick_needed).toBeNull();
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM customer`)).rows[0].n).toBe(1));
  });
  it('a NEW customer with an email address is created', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Quote', text: 'Please quote Gulf Bridge, 1 x 20GP Shanghai to Hamad, contact Mona mona@gulfbridge.test' })));
    expect(r.customer_name).toMatch(/Gulf Bridge/); expect(r.customer_pick_needed).toBeNull();
  });
  it('no email: held until the coordinator picks the contact', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Quote', text: 'Please quote Gulf Bridge, 1 x 20GP Shanghai to Hamad, contact Mona' })));
    expect(r.customer_pick_needed).not.toBeNull(); expect(r.customer_id).toBeNull();
  });
  it('two possible matches: held, never merged', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      for (const n of ['ABC Trading LLC', 'ABC Trading W.L.L.']) await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), $1, $2)`, [n, n.toLowerCase()]);
    });
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Quote', text: 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed' })));
    expect(r.customer_id).toBeNull(); expect(r.customer_pick_needed).not.toBeNull();
  });
  it('the draft goes to the customer, never the inside sender; "send to the requester" re-addresses it and is recorded; the common mailbox is in Cc', async () => {
    const w = await world();
    // the customer's reply needs the mode: this mail leaves it unsaid so a question is drafted
    const out = await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Quote request', text: 'Please quote ABC Trading, Shanghai to Doha, contact Ahmed ahmed@abc-trading.test. 2 x 40.' }));
    const r = await rfqOf(w, out);
    await withTenant(appDb(), w.t, async (tx) => {
      const drafts = (await tx.query(`SELECT * FROM rfq_message WHERE rfq_id = $1`, [r.id])).rows;
      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({ kind: 'customer_questions', status: 'draft', recipient_basis: 'customer', to_addrs: ['ahmed@abc-trading.test'], cc_addrs: [`rfq@${w.dom}`], in_reply_to: expect.any(String) });
      expect([...drafts[0].to_addrs, ...drafts[0].cc_addrs]).not.toContain(`olivia@${w.dom}`);
      await setReplyBasis(tx, r.id, 'requester', `user:${w.sara}`);
      const after = (await tx.query(`SELECT to_addrs, recipient_basis FROM rfq_message WHERE rfq_id = $1`, [r.id])).rows[0];
      expect(after).toMatchObject({ to_addrs: [`olivia@${w.dom}`], recipient_basis: 'requester' });
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'draft.readdressed'`, [r.id])).rows[0].n).toBe(1);
    });
  });
  it('ordinary mail from inside is ordinary mail (nothing kept); an inside mail with a sign that fails the sender check is a Possible RFQ and is not read', async () => {
    const w = await world();
    const a = await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Lunch?', text: 'Are we still on for lunch on Thursday?' }));
    expect(a.outcome).toBe('noise');
    const b = await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Quote', text: 'Please quote 2 x 40HC Shanghai to Hamad', senderCheck: { verified: false, note: 'authentication failed' } }));
    expect(b.outcome).toBe('person');
    await withTenant(appDb(), w.t, async (tx) => {
      const kinds = (await tx.query(`SELECT kind FROM triage_item ORDER BY created_at`)).rows.map((r) => r.kind);
      expect(kinds).toEqual(['inside_unverified']);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq`)).rows[0].n).toBe(0);
    });
  });
  it('[N8, round 4.0 W3; decision 32] an inside mail that only states a cargo fact, which the sorter does not settle as a request, never reaches the plain-request reader: no model call, no RFQ', async () => {
    const w = await world();
    const asked: string[] = [];
    const reader = { failures: 0, readJson: async (t: { name: string }) => { asked.push(t.name); return null; } };
    for (const [subject, text] of [['Doha job', 'FYI the cargo for the Doha job is 18 pallets, 2,400 kg, 12 cbm.'], ['Re: tiles', 'Gross weight is 24 tons, ceramic tiles, 2 x 40HC.']] as const) {
      const out = await handleInbound(appDb(), w.t, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject, text }), { reader: reader as never, now: NOW });
      expect(out.outcome, text).not.toBe('rfq');
    }
    expect(asked).toEqual([]);   // readPlainRequest asks the model: it was never reached
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM rfq`)).rows[0].n).toBe(0));
  });
});

describe('link first, the duplicate guard, the ledger', () => {
  it('a reply on the same conversation, a reply to our mail by Message-ID, and a reference in the new text never make a second RFQ', async () => {
    const w = await world();
    const first = await run(w, mailOf(w, { messageId: '<first@abc>', threadKey: 'thread-1' }));
    const r = await rfqOf(w, first);
    const byThread = await run(w, mailOf(w, { subject: 'Re: Rates please', threadKey: 'thread-1', text: 'Thanks, any news?' }));
    expect(byThread).toMatchObject({ outcome: 'handled', rfqId: r.id });
    const byReply = await run(w, mailOf(w, { subject: 'Re: Rates please', inReplyTo: ['<first@abc>'], references: ['<first@abc>'], text: 'Also add a 20GP, please quote.' }));
    expect(byReply).toMatchObject({ outcome: 'handled', rfqId: r.id });
    const byRef = await run(w, mailOf(w, { subject: 'new subject', text: `Regarding ${r.reference}: please quote again 2 x 40HC from Shanghai to Hamad.` }));
    expect(byRef).toMatchObject({ outcome: 'handled', rfqId: r.id });
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM rfq`)).rows[0].n).toBe(1));
  });
  it('the same mail in two mailboxes (the common one and a coordinator Cc) makes ONE RFQ; the same mail twice is the same ledger row', async () => {
    const w = await world();
    const m = mailOf(w, { messageId: '<shared@abc>', cc: [`sara@${w.dom}`] });
    const a = await run(w, m);
    const b = await run(w, { ...m, mailboxId: w.saraBox, providerId: 'other-id' });
    expect(a.outcome).toBe('rfq'); expect(b).toMatchObject({ outcome: 'handled' });
    expect((await run(w, m)).outcome).toBe('duplicate_mail');
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM rfq`)).rows[0].n).toBe(1));
  });
  it('the duplicate guard: same customer, route and shipment within 14 days is flagged and partners are held; a weekly shipment with another ready date is not', async () => {
    const w = await world();
    const a = await rfqOf(w, await run(w, mailOf(w, {})));
    const dup = await rfqOf(w, await run(w, mailOf(w, { subject: 'Same again' })));
    expect(dup.possible_duplicate_of).toBe(a.id); expect(dup.held_reason).toContain('Possible duplicate of RFQ-');
    const weekly = await rfqOf(w, await run(w, mailOf(w, { subject: 'Next shipment', text: BODY.replace('20 December 2026', '27 December 2026') })));
    expect(weekly.possible_duplicate_of).toBeNull();
  });
  it('every mail that is kept ends as handled, RFQ or person with a reason; none stays "received"; ordinary mail leaves no row; no mail text, sender or subject is kept anywhere', async () => {
    const w = await world();
    const secret = 'ZEBRA-SECRET-PHRASE-9917';
    
    const outs = [
      await run(w, mailOf(w, { text: `${BODY}\n${secret}` })),                                                         // rfq
      await run(w, mailOf(w, { from: { address: 'no-reply@vendor.test', name: 'Vendor' }, subject: 'Newsletter', text: `Unsubscribe here ${secret}` })),   // noise
      await run(w, mailOf(w, { from: { address: `olivia@${w.dom}`, name: 'Olivia Owner' }, subject: 'Lunch', text: `Lunch ${secret}?` })),                              // ordinary mail
      await run(w, mailOf(w, { from: { address: `rfq@${w.dom}`, name: 'us' }, subject: 'sent copy', text: secret })),  // noise: our own
      await run(w, mailOf(w, { subject: 'Hello', text: `Just saying hello ${secret}` })),                                // a known customer's chat
    ];
    expect(outs.map((o) => o.outcome)).toEqual(['rfq', 'noise', 'noise', 'noise', 'noise']);   // the last is from the customer the first mail made: a known sender who writes nothing that asks is ordinary mail (decision 40)
    await withTenant(appDb(), w.t, async (tx) => {
      const rows = (await tx.query(`SELECT outcome, reason, subject, from_addr FROM inbound_ledger`)).rows;
      expect(rows).toHaveLength(1);   // the RFQ's mail only: the four ordinary mails left no row at all
      for (const r of rows) { expect(['handled', 'rfq', 'person']).toContain(r.outcome); expect(r.reason).toBeTruthy(); expect(r.subject).toBeNull(); expect(r.from_addr).toBeNull(); }
      for (const table of ['inbound_ledger', 'triage_item', 'timeline_event', 'audit_entry', 'alert', 'rfq_mail_link', 'rfq_mail_ref']) {
        const hit = (await tx.query(`SELECT count(*)::int AS n FROM ${table} t WHERE t::text LIKE $1`, [`%${secret}%`])).rows[0].n;
        expect(hit, `${table} must not hold the mail text`).toBe(0);
      }
    });
  });
  it('a failure while processing is never silent: the mail becomes a Possible RFQ (reason processing_failed, no error text kept), one plain alert goes to the mailbox person, and the ledger says so', async () => {
    const w = await world();
    const owner = ownerDb();
    await owner.query(`CREATE OR REPLACE FUNCTION spot_test_explode() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.thread_subject = 'Quote EXPLODE' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$`);
    await owner.query(`DROP TRIGGER IF EXISTS spot_test_explode ON rfq`);
    await owner.query(`CREATE TRIGGER spot_test_explode BEFORE INSERT ON rfq FOR EACH ROW EXECUTE FUNCTION spot_test_explode()`);
    try {
      const out = await run(w, mailOf(w, { subject: 'Quote EXPLODE' }));
      expect(out.outcome).toBe('person');
    } finally { await owner.query(`DROP TRIGGER IF EXISTS spot_test_explode ON rfq`); await owner.query(`DROP FUNCTION IF EXISTS spot_test_explode()`); }
    await withTenant(appDb(), w.t, async (tx: Tx) => {
      expect((await tx.query(`SELECT outcome, reason FROM inbound_ledger`)).rows[0]).toMatchObject({ outcome: 'person', reason: 'possible RFQ: processing_failed' });
      expect((await tx.query(`SELECT kind FROM triage_item`)).rows[0].kind).toBe('processing_failed');
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq`)).rows[0].n).toBe(0);
    });
  });
});

describe('the customer name made from a mail: "name not confirmed", sourcing goes on, a quotation waits for a person', () => {
  const customerOf = (w: World, id: string) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT c.*, k.name AS contact_name, k.email AS contact_email FROM rfq r JOIN customer c ON c.id = r.customer_id LEFT JOIN customer_contact k ON k.id = r.contact_id WHERE r.id = $1`, [id])).rows[0]);

  it('a company address: the display name is the CONTACT, the company comes from the email domain, marked not confirmed; the RFQ is not held; partner requests may start, a quotation may not', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: 'ahmed.saleh@gulf-bridge.test', name: 'Ahmed Saleh' } })));
    const c = await customerOf(w, r.id);
    expect(c).toMatchObject({ name: 'Gulf Bridge', name_confirmed: false, name_source: 'domain', contact_name: 'Ahmed Saleh', contact_email: 'ahmed.saleh@gulf-bridge.test' });
    expect(r.customer_pick_needed).toBeNull();
    await withTenant(appDb(), w.t, async (tx) => {
      const ready = await rfqReadiness(tx, r.id);
      expect(ready.partnerRequests.ok).toBe(true);
      expect(ready.quotation.ok).toBe(false);
      expect(ready.quotation.missing.map((m) => m.field)).toEqual(['customer_name']);
      await expect(assertCanDraftQuotation(tx, r.id)).rejects.toThrow(/not confirmed/);
      await assertCanStartPartnerRequests(tx, r.id);   // does not throw
    });
  });

  it('public webmail: no company can be taken from the domain, so the name stays the contact\'s own, marked not confirmed', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { from: { address: 'ahmed.saleh@gmail.com', name: 'Ahmed Saleh' } })));
    expect(await customerOf(w, r.id)).toMatchObject({ name: 'Ahmed Saleh', name_confirmed: false, name_source: 'contact', contact_name: 'Ahmed Saleh' });
    expect(r.customer_pick_needed).toBeNull();
  });

  it('a company the colleague named in a request is used (marked not confirmed, source "request"); an existing customer found by the contact\'s email is used as it is (still confirmed)', async () => {
    const w = await world();
    const boss = { address: `olivia@${w.dom}`, name: 'Olivia Owner' };
    const made = await rfqOf(w, await run(w, mailOf(w, { from: boss, subject: 'Quote', text: 'Please quote Gulf Bridge, 1 x 20GP Shanghai to Hamad, contact Mona mona@gulfbridge.test' })));
    expect(await customerOf(w, made.id)).toMatchObject({ name_confirmed: false, name_source: 'request' });
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Known Customer LLC', 'known customer llc') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Kareem', 'kareem@known.test')`, [c]);
    });
    const used = await rfqOf(w, await run(w, mailOf(w, { from: { address: 'kareem@known.test', name: 'Kareem Ali' }, subject: 'Rates' })));
    expect(await customerOf(w, used.id)).toMatchObject({ name: 'Known Customer LLC', name_confirmed: true });
  });

  it('one click confirms the name; an edit renames and confirms; both are recorded; a name another customer has is refused; then a quotation may be drafted', async () => {
    const w = await world();
    const a = await rfqOf(w, await run(w, mailOf(w, { from: { address: 'x@alpha-co.test', name: 'Xavier' }, subject: 'A' })));
    const b = await rfqOf(w, await run(w, mailOf(w, { from: { address: 'y@beta-co.test', name: 'Yara' }, subject: 'B', text: BODY.replace('20 December', '5 January') })));
    await withTenant(appDb(), w.t, async (tx) => {
      expect(await confirmCustomerName(tx, a.customer_id, { actor: `user:${w.sara}`, rfqId: a.id })).toEqual({ name: 'Alpha Co', changed: false });
      await assertCanDraftQuotation(tx, a.id);
      await expect(confirmCustomerName(tx, b.customer_id, { name: 'alpha co', actor: `user:${w.sara}`, rfqId: b.id })).rejects.toMatchObject({ code: 'exists' });
      expect(await confirmCustomerName(tx, b.customer_id, { name: 'Beta Company W.L.L.', actor: `user:${w.sara}`, rfqId: b.id })).toEqual({ name: 'Beta Company W.L.L.', changed: true });
      const row = (await tx.query(`SELECT name, name_confirmed, name_source, name_confirmed_by FROM customer WHERE id = $1`, [b.customer_id])).rows[0];
      expect(row).toEqual({ name: 'Beta Company W.L.L.', name_confirmed: true, name_source: 'person', name_confirmed_by: `user:${w.sara}` });
      const acts = (await tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'customer.name%' ORDER BY id`)).rows.map((r) => r.action);
      expect(acts).toEqual(['customer.name_confirmed', 'customer.name_edited_and_confirmed']);
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE kind = 'customer.name_confirmed'`)).rows[0].n).toBe(2);
      await assertCanDraftQuotation(tx, b.id);
    });
  });
});

describe('a second leg named in the customer\'s own mail (decision 7)', () => {
  it('stated plainly: both lanes are made with their modes, and no review is asked', async () => {
    const w = await world();
    const text = 'Please quote 1 x 40HC from Shanghai by sea to Jebel Ali, then truck to Doha. Cargo: tiles, ready 20 December 2026. FOB.';
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`], text })));
    await withTenant(appDb(), w.t, async (tx) => {
      const lanes = (await tx.query(`SELECT seq, mode, origin_locode, dest_locode FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [r.id])).rows;
      expect(lanes).toEqual([{ seq: 1, mode: 'FCL', origin_locode: 'CNSGH', dest_locode: 'AEJEA' }, { seq: 2, mode: 'FTL', origin_locode: 'AEJEA', dest_locode: 'QADOH' }]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM lane_review WHERE rfq_id = $1`, [r.id])).rows[0].n).toBe(0);
      // the customer's journey ends at Doha: taking Spot's second lane away puts lane 1 back there, with nothing to retype
      await removeSecondLane(tx, 'user:test', r.id);
      expect((await tx.query(`SELECT origin_locode, dest_locode FROM rfq_lane WHERE rfq_id = $1`, [r.id])).rows).toEqual([{ origin_locode: 'CNSGH', dest_locode: 'QADOH' }]);
    });
  });
  it('not sure ("then maybe truck"): one open review with the short phrase, one lane, one review_open alert for the assignee', async () => {
    const w = await world();
    const text = 'Please quote 1 x 40HC from Shanghai by sea to Jebel Ali, then maybe truck to Doha. Cargo: tiles, ready 20 December 2026. FOB.';
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`], text })));
    await withTenant(appDb(), w.t, async (tx) => {
      const reviews = (await tx.query(`SELECT kind, state, evidence_text, partner_quote_id FROM lane_review WHERE rfq_id = $1`, [r.id])).rows;
      expect(reviews).toHaveLength(1);
      expect(reviews[0]).toMatchObject({ kind: 'customer_named_second_leg', state: 'open', partner_quote_id: null });
      expect(text.replace(/\s+/g, ' ')).toContain(reviews[0].evidence_text);
      expect(reviews[0].evidence_text.length).toBeLessThanOrEqual(200);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_lane WHERE rfq_id = $1`, [r.id])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE rfq_id = $1 AND kind = 'review_open'`, [r.id])).rows[0].n).toBe(1);
    });
  });
});
