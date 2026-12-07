import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { cleanCargoChecks, cleanCargoFacts } from '@spot/kernel/cargo';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { draftColleagueQuestion, handleInbound, noteColleagueReply, type InboundOutcome } from '../src/service/index.ts';
import { colleagueCounts } from '../src/service/colleague.ts';
import { hashMessageIdKey } from '../src/read/link.ts';
import { marksForPage, rfqWork } from '../src/inbox/index.ts';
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
const run = (w: World, m: InboundMail): Promise<InboundOutcome> => handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
const rfqOf = async (w: World, out: InboundOutcome) => {
  expect(out.outcome).toBe('rfq');
  return withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT r.*, c.name AS customer_name FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [(out as { rfqId: string }).rfqId])).rows[0]);
};


const STATES = `Dear team,
Please quote 1 x 40HC from Shanghai to Hamad.
Cargo: one steel beam, 13.2 x 1.2 x 1.5 m. It weighs 3,200 kg each. The cargo is not stackable.
It is dangerous goods, UN 1950, class 2.1.
Keep at +2 to +8 °C. FOB, ready 20 December 2026.
Regards`;

describe('cargo facts: read from the mail by rules, each with its sentence; with no model reading they go to a person, never shown as facts', () => {
  it('a mail that states them, read by the rules alone: nothing is a fact; each is a "check this" item (rules only) with the unit and the sentence (at most 300 characters); no source row until a person answers', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { text: STATES })));
    expect(cleanCargoFacts(r.cargo_facts)).toEqual({});   // one reading only (the round 3.3 cross-check): never shown as a fact
    const f = cleanCargoChecks(r.cargo_facts);
    expect(Object.keys(f).sort()).toEqual(['dangerous_goods', 'piece_size', 'piece_weight', 'stackable', 'temperature']);
    for (const c of Object.values(f)) { expect(c!.why).toBe('rules_only'); expect(c!.model).toBeUndefined(); }
    expect(f.piece_size!.rules).toMatchObject({ value: { length: 13.2, width: 1.2, height: 1.5 }, unit: 'm', how: 'read_by_rules' });
    expect(f.piece_weight!.rules).toMatchObject({ value: 3200, unit: 'kg' });
    expect(f.stackable!.rules!.value).toBe(false);
    expect(f.dangerous_goods!.rules!.value).toEqual({ un: ['1950'], classes: ['2.1'] });
    expect(f.temperature!.rules).toMatchObject({ value: { min: 2, max: 8 }, unit: 'C' });
    for (const x of Object.values(f).map((c) => c!.rules!)) { expect(x.evidence.length).toBeGreaterThan(5); expect(x.evidence.length).toBeLessThanOrEqual(300); expect(STATES.replace(/\s+/g, ' ')).toContain(x.evidence.slice(0, 25)); }
    const src = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT field FROM rfq_field_source WHERE rfq_id = $1 AND field LIKE 'cargo_%'`, [r.id])).rows);
    expect(src).toEqual([]);
  });
  it('a mail that states none of them: nothing is stored and nothing is flagged', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, {})));
    expect(r.cargo_facts).toEqual({});
    const n = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM rfq_field_source WHERE rfq_id = $1 AND field LIKE 'cargo_%'`, [r.id])).rows[0].n);
    expect(n).toBe(0);
  });
});

describe('a question to a colleague on the inbox: waiting, replied, and the person\'s own list', () => {
  it('the to-do and the row marks say "waiting on a colleague", then "replied"; another person sees none of it', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] })));
    await withTenant(appDb(), w.t, async (tx) => {
      const q = await draftColleagueQuestion(tx, { rfqId: r.id, userId: w.sara, actor: `user:${w.sara}`, template: 'space_cutoff', toAddress: `ops@${w.dom}` });
      // before it is sent it is only a draft: nobody is waiting on anybody
      expect((await colleagueCounts(tx, [r.id])).size).toBe(0);
      const mailId = '<q1@marsa.test>';
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = now(), rfc_message_id_hash = $2 WHERE id = $1`, [q.messageId, hashMessageIdKey(mailId)]);
      expect((await colleagueCounts(tx, [r.id])).get(r.id)).toMatchObject({ waiting: 1, replied: 0 });
      // the tags (round 3.2, the one source) read the same counts: their order against the rest of the work is tested in inbox-work.db.test.ts and inbox-work.unit.test.ts
      await tx.query(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [r.id, w.sara]);
      const work = async () => (await rfqWork(tx, { userId: w.sara, role: 'coordinator' }, [r.id])).get(r.id)!;
      expect((await work()).needsMe || (await work()).tag.code === 'waiting_colleague').toBe(true);
      expect((await rfqWork(tx, { userId: w.omar, role: 'coordinator' }, [r.id])).get(r.id)).toBeUndefined();   // another coordinator never sees it
      // the reply (a mail from inside, its text never read): replied, and the alert
      const ref = (await tx.query(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, 'r1', 'inside', 'in', now()) RETURNING id`, [r.id, w.saraBox])).rows[0].id as string;
      expect(await noteColleagueReply(tx, { rfqId: r.id, fromAddress: `OPS@${w.dom}`, headerHashes: [hashMessageIdKey(mailId)], refId: ref })).toMatchObject({ questionId: q.questionId });
      expect(await noteColleagueReply(tx, { rfqId: r.id, fromAddress: `ops@${w.dom}`, headerHashes: [], refId: null })).toBeNull();   // once: a second mail does not raise it again
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE kind = 'colleague_answered' AND user_id = $1`, [w.sara])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE kind = 'colleague_answered' AND user_id <> $1`, [w.sara])).rows[0].n).toBe(0);
      expect((await work()).needsMe, 'a reply is work for her: "Needs you"').toBe(true);
      expect((await work()).tag.code).not.toBe('waiting_colleague');
      const marks = await marksForPage(tx, { userId: w.sara, viewer: { userId: w.sara, role: 'coordinator' }, mailboxId: w.saraBox, provider: 'google', mailboxKind: 'personal', mailboxAddress: `sara@${w.dom}`, items: [{ id: 'r1', threadId: null, subject: 'Re', from: `ops@${w.dom}` }] });
      expect(marks.get('r1')?.rfq?.colleague).toEqual({ waiting: 0, replied: 1 });
    });
  });
  it('a reply that is not from inside, or on an RFQ with no waiting question, changes nothing', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] })));
    await withTenant(appDb(), w.t, async (tx) => {
      expect(await noteColleagueReply(tx, { rfqId: r.id, fromAddress: `ops@${w.dom}`, headerHashes: [], refId: null })).toBeNull();   // nothing was asked
    });
  });
});

describe('a colleague\'s reply is NEVER read by a model, whoever the colleague is', () => {
  it('the colleague is also the person who passed the RFQ on (the requester), a quotation was sent: the reply is linked, marked replied, an alert is raised, and no reader, customer-answer hook or mood hook is called', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] })));
    const colleague = `ali.h@${w.dom}`;   // a registered user of the company
    const mailId = '<q-b1@marsa.test>';
    await withTenant(appDb(), w.t, async (tx) => {
      await tx.query(`UPDATE rfq SET requested_by_email = $2, requested_by_id = $3, reply_to_requester = true, stage = 'awaiting' WHERE id = $1`, [r.id, colleague, w.ali1]).catch(async () => { await tx.query(`UPDATE rfq SET requested_by_email = $2, requested_by_id = $3, stage = 'awaiting' WHERE id = $1`, [r.id, colleague, w.ali1]); });
      const q = await draftColleagueQuestion(tx, { rfqId: r.id, userId: w.sara, actor: `user:${w.sara}`, template: 'space_cutoff', toAddress: colleague });
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = now(), rfc_message_id_hash = $2 WHERE id = $1`, [q.messageId, hashMessageIdKey(mailId)]);
      await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash, role) VALUES (app_current_tenant(), $1, 'message_id', $2, 'sent')`, [r.id, hashMessageIdKey(mailId)]);   // what the Send route writes
    });
    let called = 0;
    const boom = async () => { called++; throw new Error('a model reader was called on a colleague\'s mail'); };
    const out = await handleInbound(appDb(), w.t, {
      ...mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] }), from: { address: colleague, name: 'Ali Hassan' }, subject: 'Re: question', inReplyTo: [mailId], references: [mailId], text: 'Yes, we accept the quotation. Please book it.',
    }, { reader: { read: boom } as never, now: NOW, onLinkedMail: boom as never, mood: boom as never });
    expect(out.outcome).toBe('handled');
    expect(called).toBe(0);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await colleagueCounts(tx, [r.id])).size).toBe(1);
      expect((await colleagueCounts(tx, [r.id])).get(r.id)).toMatchObject({ replied: 1 });
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE kind = 'colleague_answered' AND rfq_id = $1`, [r.id])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE kind = 'review_open' AND rfq_id = $1`, [r.id])).rows[0].n).toBe(0);   // no hook failed: none was run
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_mail_ref WHERE rfq_id = $1 AND role = 'inside'`, [r.id])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT status FROM rfq WHERE id = $1`, [r.id])).rows[0].status).toBe('open');   // nothing was recorded as won
    });
  });
  it('a reply from an address that is NOT inside but answers the sent question (the Message-ID) is also kept from every reader', async () => {
    const w = await world();
    const r = await rfqOf(w, await run(w, mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] })));
    const mailId = '<q-b1b@marsa.test>';
    await withTenant(appDb(), w.t, async (tx) => {
      const q = await draftColleagueQuestion(tx, { rfqId: r.id, userId: w.sara, actor: `user:${w.sara}`, template: 'space_cutoff', toAddress: `ops@${w.dom}` });
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = now(), rfc_message_id_hash = $2 WHERE id = $1`, [q.messageId, hashMessageIdKey(mailId)]);
      await tx.query(`INSERT INTO rfq_mail_link (tenant_id, rfq_id, kind, key_hash, role) VALUES (app_current_tenant(), $1, 'message_id', $2, 'sent')`, [r.id, hashMessageIdKey(mailId)]);   // what the Send route writes
    });
    let called = 0;
    const boom = async () => { called++; throw new Error('read'); };
    const out = await handleInbound(appDb(), w.t, { ...mailOf(w, { box: 'sara', to: [`sara@${w.dom}`] }), from: { address: 'forwarded@elsewhere.test', name: 'Someone' }, inReplyTo: [mailId], references: [mailId], text: 'OK' }, { reader: null, now: NOW, onLinkedMail: boom as never, mood: boom as never });
    expect(out.outcome).toBe('handled');
    expect(called).toBe(0);
  });
});
