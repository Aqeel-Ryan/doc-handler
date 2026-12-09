// ASK A COLLEAGUE (decision 48) end to end through the API, with the FAKE send door (E2E_FAKE_SEND=1): nothing here talks to a mail server.
// The question is only ever a DRAFT; a person presses Send (the ONE Send route); the address is INSIDE the company or the server refuses; the colleague's reply is linked by its thread and its text is never kept;
// the coordinator ENTERS the answer. Cargo flags (decision 49) are read here too.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { MemoryObjectStore } from '@spot/storage';
import { sealedObjectStore } from '@spot/kernel';   // round 5.2: the API is given a sealed store only
import { handleInbound } from '@spot/intake/service';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who;
const PW = 'correct-horse-battery';
const DOMAIN = 'colleague-co.test';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && (t.startsWith('{') || t.startsWith('[')) ? JSON.parse(t) : null, text: t, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);
const CUSTOMER = 'Zebrafinch Trading Company';
const form = (cargo: Record<string, unknown> = { goods: 'Tiles', weightKg: '24000' }, equipment: Record<string, unknown> = { containerType: '40HC', count: 1 }) => ({
  customer: { name: CUSTOMER, email: 'quillon@zebrafinch-trading.test', contactName: 'Quillon' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment }, cargo, incoterm: 'FOB', source: 'form',
});
async function newRfq(who: Who = sara): Promise<string> {
  const id = (await call('POST', '/rfqs', who, form())).json.id as string;
  expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, who)).status).toBe(200);
  return id;
}
const ask = (id: string, body: Record<string, unknown>, who: Who = sara) => call('POST', `/rfqs/${id}/colleague-questions`, who, body);
const sendMsg = (id: string, mid: string, hash: string, who: Who = sara) => call('POST', `/rfqs/${id}/messages/${mid}/send`, who, { content_hash: hash });
const view = async (id: string, mid: string, who: Who = sara) => (await call('GET', `/rfqs/${id}/messages/${mid}`, who)).json;
const rowsOf = (table: string) => sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number);

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Colleague Freight', country: 'QA', ownerEmail: `owner@${DOMAIN}` });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn(`owner@${DOMAIN}`);
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [[`sara@${DOMAIN}`, 'Sara Coordinator', 'sara'], [`omar@${DOMAIN}`, 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
  const mi = await inviteVia(appDb(), tenant, `mina@${DOMAIN}`, 'manager');
  await acceptInvite(appDb(), mi.token, 'Mina Manager', PW);
  mina = await signIn(`mina@${DOMAIN}`);
  expect((await call('PATCH', '/settings/system', admin, { managersEnabled: true })).status).toBe(200);
  expect((await call('PUT', `/team/users/${sara.id}/manager`, admin, { managerId: mina.id })).status).toBe(200);
  await sql(async (tx) => {
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [DOMAIN]);
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2, true)`, [sara.id, `sara@${DOMAIN}`]);
  });
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  await sql(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('the question goes to an INSIDE address only', () => {
  it('an address outside the company is refused (422 outside_address) and nothing is drafted; the same for a Cc added later and for a draft changed in the database', async () => {
    const id = await newRfq();
    const before = { q: await rowsOf('colleague_question'), m: await rowsOf('rfq_message') };
    for (const to of ['buyer@outside-company.test', `x@sub.${DOMAIN}`, 'someone@gmail.com']) {
      const r = await ask(id, { template: 'space_cutoff', to });
      expect(r.status, to).toBe(422);
      expect(r.json.error.code).toBe('outside_address');
    }
    expect({ q: await rowsOf('colleague_question'), m: await rowsOf('rfq_message') }).toEqual(before);
    expect((await ask(id, { template: 'space_cutoff', to: 'not an address' })).status).toBe(422);
    // inside: a person of the company by their own address, or any address on a company domain
    const a = await ask(id, { template: 'space_cutoff', to: `omar@${DOMAIN}` });
    expect(a.status, a.text).toBe(201);
    const b = await ask(id, { template: 'cargo_acceptance', to: `ops.desk@${DOMAIN}` });
    expect(b.status, b.text).toBe(201);
    // a Cc is checked the same way when the draft is edited
    const edit = await call('PATCH', `/rfqs/${id}/messages/${a.json.messageId}`, sara, { cc: ['buyer@outside-company.test'] });
    expect(edit.status).toBe(422);
    expect((await call('PATCH', `/rfqs/${id}/messages/${a.json.messageId}`, sara, { to: [`omar@${DOMAIN}`] })).status).toBe(409);   // the recipient is fixed: ask again for another colleague
    // the Send route checks AGAIN: an address changed behind the screen's back is refused and nothing goes
    await sql((tx) => tx.query(`UPDATE rfq_message SET to_addrs = ARRAY['buyer@outside-company.test'] WHERE id = $1`, [b.json.messageId]));
    const sent = fakeOutbox.mails.length;
    const v = await view(id, b.json.messageId);
    const r = await sendMsg(id, b.json.messageId, v.hash);
    expect(r.status, r.text).toBe(422);
    expect(r.json.error.code).toBe('outside_recipient');
    expect(fakeOutbox.mails).toHaveLength(sent);
  });

  it('a person is a registered user of the company: a deactivated person is no longer inside by that address', async () => {
    const id = await newRfq();
    await sql((tx) => tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, status) VALUES (app_current_tenant(), 'former@elsewhere-co.test', 'Former Colleague', 'coordinator', 'deactivated')`));
    expect((await ask(id, { template: 'space_cutoff', to: 'former@elsewhere-co.test' })).status).toBe(422);
    await sql((tx) => tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), 'nadia@elsewhere-co.test', 'Nadia Sales', 'coordinator')`));
    expect((await ask(id, { template: 'space_cutoff', to: 'nadia@elsewhere-co.test' })).status).toBe(201);   // a registered user is inside by their own address, whatever the domain
  });
});

describe('drafted, read, sent by a person: the same Send route and every check', () => {
  it('drafting sends nothing; Send needs the hash that was read; a wrong hash changes nothing; the mail goes once and the question waits on the colleague', async () => {
    const id = await newRfq();
    const sentBefore = fakeOutbox.mails.length;
    const a = await ask(id, { template: 'customer_account', to: `finance@${DOMAIN}`, note: 'Is anything overdue?' });
    expect(a.status, a.text).toBe(201);
    expect(fakeOutbox.mails).toHaveLength(sentBefore);   // MARSA only drafts
    const v = await view(id, a.json.messageId);
    expect(v).toMatchObject({ kind: 'colleague_question', status: 'draft', to: [`finance@${DOMAIN}`], recipientBasis: 'manual' });
    expect(v.body).toContain(CUSTOMER);   // a colleague mail MAY name the customer
    expect(v.body).toContain('Is anything overdue?');
    expect((await sendMsg(id, a.json.messageId, '0'.repeat(64))).status).toBe(409);
    expect(fakeOutbox.mails).toHaveLength(sentBefore);
    // another coordinator cannot send it, and a person who is not present (no session) cannot either
    expect((await sendMsg(id, a.json.messageId, v.hash, omar)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/messages/${a.json.messageId}/send`, undefined, { content_hash: v.hash })).status).toBe(401);
    const ok = await sendMsg(id, a.json.messageId, v.hash);
    expect(ok.status, ok.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(sentBefore + 1);
    expect(fakeOutbox.mails.at(-1)).toMatchObject({ to: [`finance@${DOMAIN}`] });
    expect((await sendMsg(id, a.json.messageId, v.hash)).status).toBe(409);   // once
    const list = (await call('GET', `/rfqs/${id}/colleague-questions`, sara)).json;
    expect(list.questions[0]).toMatchObject({ template: 'customer_account', state: 'waiting', structured: 'yes_no' });
  });
});

describe('the reply links by its thread, nothing of it is stored, and the coordinator enters the answer', () => {
  it('a reply from the colleague marks the question replied, tells the coordinator once, and keeps no text; the coordinator enters a structured answer with provenance', async () => {
    const id = await newRfq();
    const a = await ask(id, { template: 'duty_estimate', to: `customs@${DOMAIN}` });
    const v = await view(id, a.json.messageId);
    expect((await sendMsg(id, a.json.messageId, v.hash)).status).toBe(200);
    const sent = fakeOutbox.mails.at(-1)!;
    expect(sent.messageId).toBeTruthy();
    // the colleague answers from their own client: the intake links it to the RFQ by the Message-ID we sent
    const boxId = await sql(async (tx) => (await tx.query(`SELECT id FROM mailbox WHERE user_id = $1`, [sara.id])).rows[0].id as string);
    const SECRET = 'xylophone-canary-reply-text-7781';
    const out = await handleInbound(appDb(), tenant, {
      mailboxId: boxId, providerId: 'reply-1', messageId: '<reply-1@colleague-co.test>', inReplyTo: [sent.messageId!], references: [sent.messageId!], threadKey: null,
      from: { address: `customs@${DOMAIN}`, name: 'Customs Desk' }, replyTo: null, to: [`sara@${DOMAIN}`], cc: [], subject: `Re: ${sent.subject}`, receivedAt: new Date(), text: `About 4.5% of the value. ${SECRET}`, attachments: [], senderCheck: { verified: true },
    }, { reader: null });
    expect(out.outcome).toBe('handled');
    const list = (await call('GET', `/rfqs/${id}/colleague-questions`, sara)).json;
    expect(list.questions[0]).toMatchObject({ state: 'replied', structured: 'figure' });
    const alerts = await sql(async (tx) => (await tx.query(`SELECT kind, text FROM alert WHERE rfq_id = $1 AND kind = 'colleague_answered'`, [id])).rows);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).toMatch(/a colleague replied/);
    // the reply's text is nowhere in the database
    const hits = await sql(async (tx) => (await tx.query(`SELECT 1 FROM colleague_question q WHERE row_to_json(q)::text LIKE $1 UNION ALL SELECT 1 FROM rfq_mail_ref x WHERE row_to_json(x)::text LIKE $1 UNION ALL SELECT 1 FROM timeline_event t WHERE row_to_json(t)::text LIKE $1 UNION ALL SELECT 1 FROM audit_entry e WHERE row_to_json(e)::text LIKE $1 UNION ALL SELECT 1 FROM inbound_ledger l WHERE row_to_json(l)::text LIKE $1`, [`%${SECRET}%`])).rowCount);
    expect(hits).toBe(0);
    // the answer: text up to 500, a figure and its unit for this template; who, when, from which colleague mail
    const q = list.questions[0];
    expect((await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, sara, { text: 'x'.repeat(501) })).status).toBe(422);
    expect((await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, sara, { text: 'About 4.5%', yesNo: 'yes' })).status).toBe(422);   // this template has a figure, not a yes or no
    expect((await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, omar, { text: 'About 4.5%' })).status).toBe(404);
    const done = await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, sara, { text: 'About 4.5% of the value', figure: 4.5, unit: '%' });
    expect(done.status, done.text).toBe(200);
    expect(done.json).toMatchObject({ state: 'answered', answer: { text: 'About 4.5% of the value', figure: 4.5, unit: '%', fromMail: true } });
    expect(done.json.answer.by).toBe('Sara Coordinator');
    const row = await sql(async (tx) => (await tx.query(`SELECT answered_by, answered_at, answer_ref_id, reply_ref_id FROM colleague_question WHERE id = $1`, [q.id])).rows[0]);
    expect(row.answered_by).toBe(sara.id);
    expect(row.answer_ref_id).toBe(row.reply_ref_id);
    expect(row.answer_ref_id).not.toBeNull();
    expect((await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, sara, { text: 'again' })).status).toBe(409);   // once
  });

  it('an answer needs the question to have been sent; a yes or no is only for a template that has one; another RFQ and another company never see the question', async () => {
    const id = await newRfq();
    const a = await ask(id, { template: 'space_cutoff', to: `ops@${DOMAIN}` });
    const q = (await call('GET', `/rfqs/${id}/colleague-questions`, sara)).json.questions[0];
    expect((await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, sara, { text: 'Yes, space', yesNo: 'yes' })).status).toBe(409);   // not sent yet
    const v = await view(id, a.json.messageId);
    expect((await sendMsg(id, a.json.messageId, v.hash)).status).toBe(200);
    const r = await call('POST', `/rfqs/${id}/colleague-questions/${q.id}/answer`, sara, { text: 'Yes, space until Thursday', yesNo: 'yes' });
    expect(r.status, r.text).toBe(200);
    expect(r.json.answer).toMatchObject({ yesNo: 'yes', fromMail: false });   // entered without a reply: no colleague mail behind it
    expect((await call('GET', `/rfqs/${id}/colleague-questions`, omar)).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}/colleague-questions`, owner)).status).toBe(404);
  });
});

describe('a Manager reads the RFQ and never its mail: nothing of a question to a colleague reaches Mina or the Admin', () => {
  it('Mina: the questions, the draft, the answer and the RFQ page payload are not there (404 / absent); the Admin and the Owner get 404 too', async () => {
    const id = await newRfq();
    const a = await ask(id, { template: 'customer_account', to: `finance@${DOMAIN}`, note: 'canary-note-9921' });
    expect(a.status).toBe(201);
    const q = a.json.questionId as string;
    expect((await call('GET', `/rfqs/${id}`, mina)).status).toBe(200);   // she does read the RFQ (it is her coordinator's)
    expect((await call('GET', `/rfqs/${id}/colleague-questions`, mina)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/colleague-questions`, mina, { template: 'other', to: `finance@${DOMAIN}`, note: 'x' })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/colleague-questions/${q}/answer`, mina, { text: 'x' })).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}/messages/${a.json.messageId}`, mina)).status).toBe(404);
    const detail = (await call('GET', `/rfqs/${id}`, mina)).text;
    for (const marker of [`finance@${DOMAIN}`, 'canary-note-9921', 'colleague_question', 'Is anything overdue']) expect(detail, marker).not.toContain(marker);
    // the coordinator's own page payload does not carry the draft either (it has its own panel)
    expect((await call('GET', `/rfqs/${id}`, sara)).text).not.toContain('colleague_question');
    for (const who of [admin, owner]) {
      expect((await call('GET', `/rfqs/${id}/colleague-questions`, who)).status).toBe(404);
      expect((await call('GET', `/rfqs/${id}/messages/${a.json.messageId}`, who)).status).toBe(404);
    }
  });
});

describe('cargo flags (decision 49): what the customer stated, set beside the limits; none when it was not stated', () => {
  it('stored facts become plain flags with the figure and the limit; a fact that was not stated gives none; a person can remove a wrong one', async () => {
    const id = await newRfq();
    expect((await call('GET', `/rfqs/${id}/cargo-flags`, sara)).json.flags).toEqual([]);   // nothing stated, nothing flagged
    await sql((tx) => tx.query(`UPDATE rfq SET cargo_facts = $2::jsonb WHERE id = $1`, [id, JSON.stringify({
      piece_size: { value: { length: 13.2, width: 2.4, height: 2.5 }, unit: 'm', evidence: 'One piece is 13.2 x 2.4 x 2.5 m.', how: 'read_by_rules' },
      piece_weight: { value: 3.2, unit: 't', evidence: 'It weighs 3.2 tons each.', how: 'read_by_rules' },
    })]));
    const r = (await call('GET', `/rfqs/${id}/cargo-flags`, sara)).json;
    const kinds = r.flags.map((f: any) => `${f.kind}/${f.what}`);
    expect(kinds).toEqual(expect.arrayContaining(['long_piece/length', 'long_piece/width', 'heavy_piece/weight']));
    const len = r.flags.find((f: any) => f.what === 'length');
    expect(len).toMatchObject({ figure: { value: 13.2, unit: 'm' }, limit: { value: 12.032, unit: 'm' }, ref: { kind: 'box', box: '40HC' }, source: 'assumption', crosses: true });
    expect(JSON.stringify(r)).not.toMatch(/should|consider|recommend/i);   // arithmetic only, no advice
    expect((await call('POST', `/rfqs/${id}/cargo-facts/remove`, omar, { key: 'piece_weight' })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/cargo-facts/remove`, sara, { key: 'piece_weight' })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/cargo-flags`, sara)).json.flags.map((f: any) => f.kind)).not.toContain('heavy_piece');
    expect((await call('POST', `/rfqs/${id}/cargo-facts/remove`, sara, { key: 'piece_weight' })).status).toBe(409);
    const src = await sql(async (tx) => (await tx.query(`SELECT how, evidence FROM rfq_field_source WHERE rfq_id = $1 AND field = 'cargo_piece_weight'`, [id])).rows);
    expect(src).toEqual([{ how: 'typed', evidence: 'removed by a person' }]);
  });

  it('round 3.3: a fact the model and the rules did not agree on is a check, never a flag; the holder keeps one reading or removes it, once', async () => {
    const id = await newRfq();
    await sql((tx) => tx.query(`UPDATE rfq SET cargo_facts = $2::jsonb WHERE id = $1`, [id, JSON.stringify({
      to_check: {
        piece_weight: { why: 'differ', model: { value: 2300, unit: 'kg', evidence: 'Each crate weighs 3,200 kg.', how: 'read_by_model' }, rules: { value: 3200, unit: 'kg', evidence: 'Each crate weighs 3,200 kg.', how: 'read_by_rules' } },
        stackable: { why: 'rules_only', rules: { value: false, unit: null, evidence: 'Do not stack.', how: 'read_by_rules' } },
      },
    })]));
    const r = (await call('GET', `/rfqs/${id}/cargo-flags`, sara)).json;
    expect(r.flags).toEqual([]);   // not a fact: no flag
    expect(r.checks.map((c: any) => [c.key, c.why, c.readings.map((x: any) => x.source)])).toEqual([['piece_weight', 'differ', ['model', 'rules']], ['stackable', 'rules_only', ['rules']]]);
    expect(r.checks[0].readings[1].line.en).toEqual(['Piece weight: 3200 kg']);
    expect(JSON.stringify(r)).not.toMatch(/should|consider|recommend/i);
    expect((await call('POST', `/rfqs/${id}/cargo-checks/confirm`, omar, { key: 'piece_weight', source: 'rules' })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/cargo-checks/confirm`, sara, { key: 'piece_weight', source: 'rules' })).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/cargo-checks/confirm`, sara, { key: 'piece_weight', source: 'model' })).status).toBe(409);   // asked once
    expect((await call('POST', `/rfqs/${id}/cargo-checks/remove`, sara, { key: 'stackable' })).status).toBe(200);
    const after = (await call('GET', `/rfqs/${id}/cargo-flags`, sara)).json;
    expect(after.checks).toEqual([]);
    expect(after.facts.piece_weight).toMatchObject({ value: 3200, how: 'confirmed_by_person' });
    expect(after.facts.stackable).toBeUndefined();
    const rows = await sql(async (tx) => (await tx.query(`SELECT field, person_answer FROM review_log WHERE rfq_id = $1 AND kind = 'cargo_fact' ORDER BY at, id`, [id])).rows);
    expect(rows.map((x: any) => x.field)).toEqual(['piece_weight', 'stackable']);
  });

  it('a cargo-acceptance question made from a flag carries the flag as one plain line', async () => {
    const id = await newRfq();
    await sql((tx) => tx.query(`UPDATE rfq SET cargo_facts = $2::jsonb WHERE id = $1`, [id, JSON.stringify({ piece_size: { value: { length: 13.2, width: null, height: null }, unit: 'm', evidence: 'The longest piece is 13.2 m.', how: 'read_by_rules' } })]));
    const a = await ask(id, { template: 'cargo_acceptance', to: `ops@${DOMAIN}`, flagKind: 'long_piece' });
    expect(a.status, a.text).toBe(201);
    const v = await view(id, a.json.messageId);
    expect(v.body).toMatch(/13\.2 m; limit 12\.032 m/);
    expect(v.body).not.toMatch(/The longest piece is 13\.2 m\./);   // the customer's own sentence is not copied into the colleague mail
  });
});

// last in the file: the list it imports would stop every later send of this customer
describe('the sanctions block still applies', () => {
  it('the existing blocks apply: a possible sanctions match on the RFQ stops the question like any mail; a coordinator who does not hold the RFQ cannot ask', async () => {
    const id = await newRfq();
    const a = await ask(id, { template: 'space_cutoff', to: `ops@${DOMAIN}` });
    const v = await view(id, a.json.messageId);
    const csv = `ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-9,entity,${CUSTOMER},,,,,,SYNTHETIC\n`;
    expect((await call('POST', '/sanctions/lists/import', admin, { name: 'Hit Watch', format: 'csv', content: csv, listDate: new Date().toISOString().slice(0, 10) })).status).toBe(200);
    const before = fakeOutbox.mails.length;
    const blocked = await sendMsg(id, a.json.messageId, v.hash);
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe('sanctions_blocked');
    expect(fakeOutbox.mails).toHaveLength(before);
    expect((await ask(id, { template: 'space_cutoff', to: `ops@${DOMAIN}` }, omar)).status).toBe(404);   // an RFQ of another coordinator is not there for them
  });
});
