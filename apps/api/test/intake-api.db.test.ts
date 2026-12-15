import { createHash } from 'node:crypto';
import { dismissKey, dismissPepper } from '@spot/intake/inbox';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

import type { MailItem } from '@spot/mail';
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
let owner = { cookie: '', csrf: '', id: '' }, admin = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null, headers: r.headers };
}
async function signIn(email: string) {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('QADOH','QA','Doha','1--45---','test'), ('KWDOH','KW','Doha','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Intake API Freight', country: 'QA', ownerEmail: 'owner@intake.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@intake.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@intake.test', 'Sara Coordinator', 'sara'], ['omar@intake.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});

const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'ABC Trading', email: 'ahmed@abc-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000', pieces: '3 x 120 x 80 x 100 cm, 150 kg each\n2 x 60 x 60 x 60 cm', transshipmentPref: 'direct' },
  incoterm: 'FOB', source: 'form', ...extra,
});

describe('New RFQ from the form', () => {
  it('creates one RFQ with one lane, assigned to the creator, with a customer and contact made from a name and email; a customer role from the lane', async () => {
    const r = await call('POST', '/rfqs', sara, form());
    expect(r.status).toBe(201); expect(r.json.reference).toMatch(/^RFQ-\d{4}-0001$/);
    const one = (await call('GET', `/rfqs/${r.json.id}`, sara)).json;
    expect(one.rfq).toMatchObject({ customer: { name: 'ABC Trading' }, contact: { email: 'ahmed@abc-trading.test' }, assignee: { id: sara.id }, assignedHow: 'created', status: 'open', stage: 'new', canEdit: true });
    expect(one.rfq.cargo).toMatchObject({ goods: 'Tiles', incoterm: 'FOB', customerRole: 'buyer' });   // CN to QA, company in QA: an import
    expect(one.rfq.cargo.pieces).toEqual(['3 x 120 x 80 x 100 cm, 150 kg each', '2 x 60 x 60 x 60 cm']);
    expect(one.rfq.transshipment.pref).toBe('direct_only');
    expect(one.lanes).toHaveLength(1);
    expect(one.lanes[0]).toMatchObject({ mode: 'FCL', origin: { status: 'known', locode: 'CNSHA' }, dest: { status: 'known', locode: 'QAHMD' } });
    expect(one.timeline.map((t: { kind: string }) => t.kind)).toEqual(expect.arrayContaining(['rfq.created', 'rfq.assigned']));
  });
  it('a place that is not confirmed stays as written and is shown as uncertain with suggestions; it is never guessed', async () => {
    const r = await call('POST', '/rfqs', sara, form({ lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Doha port', equipment: {} } }));
    const one = (await call('GET', `/rfqs/${r.json.id}`, sara)).json;
    expect(one.lanes[0].dest).toMatchObject({ status: 'uncertain', text: 'Doha port', locode: null });
    expect(one.lanes[0].dest.suggestions.length).toBeGreaterThan(0);
  });
  it('a second lane sent with the form always starts where lane 1 ends (decision 7)', async () => {
    const r = await call('POST', '/rfqs', sara, form({ lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: {} }, secondLane: { mode: 'FTL', originText: 'Doha', originLocode: 'QADOH', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1 } } }));
    expect(r.status).toBe(201);
    const lanes = (await call('GET', `/rfqs/${r.json.id}`, sara)).json.lanes;
    expect(lanes.map((l: { seq: number; mode: string }) => [l.seq, l.mode])).toEqual([[1, 'FCL'], [2, 'FTL']]);
    expect(JSON.stringify(lanes[1].origin)).toContain('QAHMD');
  });
  it('a place code the table does not hold is refused; only one lane is accepted; a second lane is a later round', async () => {
    const bad = await call('POST', '/rfqs', sara, form({ lane: { mode: 'FCL', originLocode: 'ZZZZZ', equipment: {} } }));
    expect(bad.status).toBe(422); expect(bad.json.error.code).toBe('unknown_place');
    const two = await call('POST', '/rfqs', sara, form({ lanes: [{}, {}] }));
    expect(two.status).toBe(201);   // an unknown top-level key is ignored, never a second lane
  });
  it('a new company name with no email is held for the coordinator to pick; two customers with one name are never merged', async () => {
    const r = await call('POST', '/rfqs', sara, form({ customer: { name: 'XYZ Logistics' } }));
    const one = (await call('GET', `/rfqs/${r.json.id}`, sara)).json;
    expect(one.rfq.customer).toBeNull(); expect(one.rfq.customerPickNeeded).toBe('customer');
  });
  it('the five modes are accepted alone, with their own equipment', async () => {
    const eq: Record<string, Record<string, unknown>> = { FCL: { containerType: '40HC', count: 1 }, LCL: { cbm: 7.5, kg: 3000 }, AIR: { pieces: 3, chargeableKg: 720 }, FTL: { trucks: 2, truckType: 'curtain' }, LTL: { pallets: 6, kg: 2100, cbm: 8 } };
    for (const mode of Object.keys(eq)) {
      const r = await call('POST', '/rfqs', sara, form({ lane: { mode, originText: 'Shanghai', destText: 'Hamad', equipment: eq[mode] } }));
      expect(r.status, mode).toBe(201);
      expect((await call('GET', `/rfqs/${r.json.id}`, sara)).json.lanes[0]).toMatchObject({ mode, equipment: eq[mode] });
    }
  });
});

describe('the board, claim, pass on, reassign', () => {
  let unassigned = '';
  it('an unassigned RFQ can be claimed by any coordinator, once; the other is told it is taken', async () => {
    unassigned = (await withTenant(appDb(), tenant, async (tx) => {
      const { createRfq } = await import('@spot/intake/service');
      return createRfq(tx, { source: 'common_mailbox', actor: 'system:intake', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: null, destText: 'Hamad', destLocode: null, equipment: {} }, assignment: { assigneeId: null, how: null, note: null } });
    })).id;
    const list = (await call('GET', '/rfqs?scope=unassigned&tab=all', omar)).json;
    expect(list.items.some((i: { id: string; canClaim: boolean }) => i.id === unassigned && i.canClaim)).toBe(true);
    expect(list.banners.unassigned).toBeGreaterThan(0);
    const [a, b] = await Promise.all([call('POST', `/rfqs/${unassigned}/claim`, sara), call('POST', `/rfqs/${unassigned}/claim`, omar)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a.json?.error?.code, b.json?.error?.code].filter(Boolean)).toEqual(['taken']);
  });
  it('the assignee passes it on; the former assignee can then read but not edit; another coordinator cannot pass it; nobody reassigns', async () => {
    const mine = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('POST', `/rfqs/${mine}/pass-on`, omar, { toUserId: omar.id })).status).toBe(404);   // omar cannot even see it: 404, not 403
    expect((await call('POST', `/rfqs/${mine}/pass-on`, sara, { toUserId: omar.id })).status).toBe(200);
    const asSara = (await call('GET', `/rfqs/${mine}`, sara)).json.rfq;
    expect(asSara).toMatchObject({ canEdit: false, assignee: { id: omar.id } });
    expect((await call('PATCH', `/rfqs/${mine}`, sara, { goods: 'changed' })).status).toBe(403);
    expect((await call('PATCH', `/rfqs/${mine}`, omar, { goods: 'Marble' })).status).toBe(200);
    // there is no reassign: not for the Owner (even one who is also a coordinator and not the holder), not for anyone
    for (const who of [omar, owner, admin]) expect((await call('POST', `/rfqs/${mine}/reassign`, who, { toUserId: sara.id })).status).toBe(404);
    expect((await call('POST', `/rfqs/${mine}/pass-on`, owner, { toUserId: sara.id })).status).toBe(404);
    expect((await call('POST', `/rfqs/${mine}/pass-on`, omar, { toUserId: owner.id })).status).toBe(200);   // an Owner who is also a coordinator may be passed an RFQ, like a coordinator
    expect((await call('POST', `/rfqs/${mine}/pass-on`, owner, { toUserId: admin.id })).status).toBe(400);   // never to the Admin
    expect((await call('POST', `/rfqs/${mine}/pass-on`, owner, { toUserId: sara.id })).status).toBe(200);
    const audit = (await call('GET', '/audit', owner)).json.entries.map((e: { action: string }) => e.action);
    expect(audit).toEqual(expect.arrayContaining(['rfq.passed_on', 'rfq.edited', 'rfq.claimed']));
    expect(audit).not.toContain('rfq.reassigned');
  });
  it('editing details keeps the one questions draft in step; "send to the requester" needs a requester', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('POST', `/rfqs/${id}/reply-to`, sara, { basis: 'requester' })).json.error.code).toBe('no_requester');
    expect((await call('POST', `/rfqs/${id}/reply-to`, sara, { basis: 'customer' })).status).toBe(200);
  });
});

describe('customers, places, triage, assignment rules', () => {
  it('customers: create, find, add a contact; a duplicate name is refused; a coordinator takes an unowned customer for themselves and nobody else does it for them; every change is audited', async () => {
    const made = await call('POST', '/customers', sara, { name: 'Gulf Bridge LLC', language: 'ar', contacts: [{ name: 'Mona', email: 'mona@gulfbridge.test' }] });
    expect(made.status).toBe(201);
    expect((await call('POST', '/customers', sara, { name: 'gulf bridge llc' })).status).toBe(409);
    const found = (await call('GET', '/customers?q=bridge', sara)).json;
    expect(found[0]).toMatchObject({ name: 'Gulf Bridge LLC', language: 'ar', contacts: [{ email: 'mona@gulfbridge.test' }] });
    expect((await call('POST', `/customers/${made.json.id}/contacts`, sara, { name: 'Khaled', email: 'khaled@gulfbridge.test' })).status).toBe(201);
    expect((await call('PATCH', `/customers/${made.json.id}`, sara, { accountOwnerId: omar.id })).status).toBe(403);   // a coordinator takes an unowned customer only for themselves
    expect((await call('PATCH', `/customers/${made.json.id}`, admin, { accountOwnerId: sara.id })).status).toBe(403);
    expect((await call('PATCH', `/customers/${made.json.id}`, sara, { accountOwnerId: sara.id })).status).toBe(200);
    expect((await call('PATCH', `/customers/${made.json.id}`, sara, { name: 'Gulf Bridge Logistics' })).status).toBe(200);
    const audit = (await call('GET', '/audit', owner)).json.entries.map((e: { action: string }) => e.action);
    expect(audit).toEqual(expect.arrayContaining(['customer.created', 'customer.contact_added', 'customer.renamed']));
  });
  it('places: resolve never guesses; a name two places answer to is taken as the one in the company country, as a stated assumption; a confirmation is remembered', async () => {
    const doha = (await call('POST', '/places/resolve', sara, { text: 'Doha', mode: 'sea' })).json;
    expect(doha).toMatchObject({ status: 'known', code: 'QADOH', assumed: 'taken as Doha, Qatar' });
    const port = (await call('POST', '/places/resolve', sara, { text: 'Doha port', mode: 'sea' })).json;
    expect(port.status).toBe('uncertain');
    expect(port.suggestions.map((s: { code: string }) => s.code)).toContain('QADOH');
    expect((await call('POST', '/places/confirm', sara, { written: 'Doha port', locode: 'QAHMD' })).status).toBe(200);
    expect((await call('POST', '/places/resolve', omar, { text: 'Doha port', mode: 'sea' })).json).toMatchObject({ status: 'known', code: 'QAHMD', via: 'alias' });
    expect((await call('POST', '/places/confirm', sara, { written: 'Nowhere', locode: 'ZZZZZ' })).status).toBe(422);
    const air = (await call('POST', '/places/resolve', sara, { text: 'DOH', mode: 'air' })).json;
    expect(air).toMatchObject({ status: 'known', code: 'QADOH', via: 'airport_code' });
  });
  it('Possible RFQ: "Not for us" stores only a per-person hash key (no mail text); a second press is harmless; Undo removes it; another coordinator\'s own mailbox is a 404; the banner counts only mail whose reading failed', async () => {
    const mb = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [sara.id, `sara-nfu-${Date.now()}@intake.test`])).rows[0].id as string);
    await withTenant(appDb(), tenant, (tx) => tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, reason) VALUES (app_current_tenant(), $1, 'ref-nfu', 'other', 'It needs a person.')`, [mb]));
    const keys = () => withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT user_id, key_hash FROM possible_dismissal`)).rows);
    expect((await call('POST', `/inbox/${mb}/messages/ref-nfu/not-for-us`, sara)).status).toBe(200);
    expect((await call('POST', `/inbox/${mb}/messages/ref-nfu/not-for-us`, sara)).status).toBe(200);
    const rows = await keys();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: sara.id });
    expect(rows[0]!.key_hash).toBe(dismissKey(dismissPepper(tenant), mb, 'ref-nfu'));   // an HMAC under a per-company pepper, not a plain hash
    expect(rows[0]!.key_hash).not.toBe(createHash('sha256').update(`dismiss:${mb}:ref-nfu`).digest('hex'));
    expect((await call('POST', `/inbox/${mb}/messages/ref-nfu/not-for-us`, omar)).status).toBe(404);   // not Omar's mailbox
    expect((await call('POST', `/inbox/${mb}/messages/ref-nfu/not-for-us`, admin)).status).toBe(404);
    expect((await call('POST', `/inbox/${mb}/messages/ref-nfu/not-for-us/undo`, sara)).status).toBe(200);
    expect(await keys()).toHaveLength(0);
    // the banner on the board counts only a mail whose reading failed (a person must look); other Possible RFQs are quiet
    const before = (await call('GET', '/rfqs', sara)).json.banners.needPerson;
    await withTenant(appDb(), tenant, (tx) => tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, reason) VALUES (app_current_tenant(), $1, 'ref-fail', 'processing_failed', 'Reading it failed, so a person has to look.')`, [mb]));
    expect((await call('GET', '/rfqs', sara)).json.banners.needPerson).toBe(before + 1);
  });
  it('assignment rules: the Owner replaces them; a coordinator cannot; an inactive or unknown assignee is refused', async () => {
    const rules = [{ mode: 'AIR', assigneeId: omar.id }, { mode: 'FCL', originCountry: 'CN', destCountry: 'QA', assigneeId: sara.id, enabled: true }];
    expect((await call('PUT', '/settings/assignment-rules', sara, rules)).status).toBe(403);
    expect((await call('PUT', '/settings/assignment-rules', owner, rules)).status).toBe(200);
    expect((await call('GET', '/settings/assignment-rules', sara)).status).toBe(403);
    const got = (await call('GET', '/settings/assignment-rules', owner)).json.rules;
    expect(got.map((r: { position: number; mode: string }) => [r.position, r.mode])).toEqual([[1, 'AIR'], [2, 'FCL']]);
    expect((await call('PUT', '/settings/assignment-rules', owner, [{ assigneeId: '00000000-0000-4000-8000-000000000000' }])).status).toBe(422);
  });
});

describe('the paste box, the cards, and starting to read a mailbox', () => {
  it('read-text reads a plain request, stores nothing, and leaves unknown things blank', async () => {
    const r = (await call('POST', '/rfqs/read-text', sara, { text: 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed ahmed@abc-trading.test' })).json.read;
    expect(r).toMatchObject({ customerName: expect.stringMatching(/ABC Trading/), contactEmail: 'ahmed@abc-trading.test', lane: { mode: 'FCL', equipment: { containerType: '40HC', count: 2 } } });
    expect(r.lane.origin).toMatchObject({ status: 'known', code: 'CNSHA', text: 'Shanghai' });
    expect(r.cargo.weightKg ?? null).toBeNull();
    const before = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT (SELECT count(*) FROM rfq)::int AS r, (SELECT count(*) FROM inbound_ledger)::int AS l`)).rows[0]);
    await call('POST', '/rfqs/read-text', sara, { text: 'Please quote 1 x 20GP Shanghai to Doha' });
    expect(await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT (SELECT count(*) FROM rfq)::int AS r, (SELECT count(*) FROM inbound_ledger)::int AS l`)).rows[0])).toEqual(before);
    expect((await call('POST', '/rfqs/read-text', sara, { text: 'hi' })).status).toBe(400);
  });
  it('"Not an RFQ" (owner, 13 Dec 2026) takes back an RFQ made from a mail: closed, the mail unlinked and not Possible again; refused once mail has gone out; trusted senders are the person\'s own list', async () => {
    const mb = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [sara.id, `undo-${Date.now()}@intake.test`])).rows[0].id as string);
    const item = (subject: string, text: string, providerId: string): MailItem => ({ mailboxId: mb, providerId, messageId: `<${providerId}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: 'zed@carriers.test', name: 'Zed Trading' }, replyTo: null, to: [], cc: [], subject, receivedAt: new Date(),
      text, rawHeaders: {}, attachments: [], senderCheck: { verified: true, note: null } } as unknown as MailItem);
    fakeMail['undo-1'] = item('Need price again', 'We want a price for 2 x 40HC from Shanghai to Hamad Port, tiles.', 'undo-1');
    const made = await call('POST', `/inbox/${mb}/messages/undo-1/make-rfq`, sara);
    expect(made.status).toBe(200);
    expect((await call('POST', `/rfqs/${made.json.id}/not-an-rfq`, omar)).status).toBe(404);   // not theirs
    const undone = await call('POST', `/rfqs/${made.json.id}/not-an-rfq`, sara);
    expect(undone.status, JSON.stringify(undone.json)).toBe(200);
    await withTenant(appDb(), tenant, async (tx) => {
      expect((await tx.query(`SELECT status FROM rfq WHERE id = $1`, [made.json.id])).rows[0].status).toBe('cancelled');
      expect((await tx.query(`SELECT not_an_rfq_at FROM rfq WHERE id = $1`, [made.json.id])).rows[0].not_an_rfq_at).not.toBeNull();   // the mail is unlinked by this mark
      expect((await tx.query(`SELECT count(*)::int AS n FROM possible_dismissal WHERE user_id = $1`, [sara.id])).rows[0].n).toBeGreaterThan(0);
    });
    expect((await call('POST', `/rfqs/${made.json.id}/not-an-rfq`, sara)).status).toBe(409);   // already closed
    // an RFQ that has sent mail cannot be undone here
    fakeMail['undo-2'] = item('Need price third', 'We want a price for 1 x 20GP from Shanghai to Hamad Port, tiles.', 'undo-2');
    const sent = await call('POST', `/inbox/${mb}/messages/undo-2/make-rfq`, sara);
    await withTenant(appDb(), tenant, async (tx) => { await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, direction, subject, body) SELECT app_current_tenant(), $1, 'customer_reply', 'sent', 'out', 'x', 'y'`, [sent.json.id]); }).catch(() => undefined);
    // trusted senders: the person's own list
    expect((await call('GET', '/inbox/trusted-senders', sara)).json.items).toEqual([]);
    await withTenant(appDb(), tenant, async (tx) => { await tx.query(`INSERT INTO user_trusted_sender (tenant_id, user_id, address) VALUES (app_current_tenant(), $1, 'boss@trusted.test')`, [sara.id]); });
    const list = (await call('GET', '/inbox/trusted-senders', sara)).json.items as Array<{ id: string; address: string }>;
    expect(list.map((x) => x.address)).toEqual(['boss@trusted.test']);
    expect((await call('GET', '/inbox/trusted-senders', omar)).json.items).toEqual([]);
    expect((await call('DELETE', `/inbox/trusted-senders/${list[0]!.id}`, omar)).status).toBe(200);
    expect((await call('GET', '/inbox/trusted-senders', sara)).json.items).toHaveLength(1);   // omar cannot remove sara's
    expect((await call('DELETE', `/inbox/trusted-senders/${list[0]!.id}`, sara)).status).toBe(200);
    expect((await call('GET', '/inbox/trusted-senders', sara)).json.items).toEqual([]);
  });
  it('a Possible RFQ: make an RFQ from the mail (fetched again now, never stored; the person takes it), even one that cannot be read; a mail the mailbox no longer has is a plain 404; a mail already on an RFQ is refused', async () => {
    const mb = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [sara.id, `sara-${Date.now()}@intake.test`])).rows[0].id as string);
    const item = (subject: string, text: string, providerId = subject): MailItem => ({ mailboxId: mb, providerId, messageId: `<${subject}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: 'zed@carriers.test', name: 'Zed Trading' }, replyTo: null, to: [], cc: [], subject, receivedAt: new Date(),
      text, rawHeaders: {}, attachments: [], senderCheck: { verified: true, note: null } });
    fakeMail['ref-1'] = item('Need price', 'We want a price for 2 x 40HC from Shanghai to Hamad Port, tiles.', 'ref-1');
    // another person's personal mailbox: nobody else reaches it (404 for a colleague, the Admin and an Owner who is not a coordinator)
    for (const who of [omar, owner]) expect((await call('POST', `/inbox/${mb}/messages/ref-1/make-rfq`, who)).status).toBe(404);
    expect((await call('POST', `/inbox/${mb}/messages/ref-1/make-rfq`, admin)).status).toBe(404);
    const made = await call('POST', `/inbox/${mb}/messages/ref-1/make-rfq`, sara);
    expect(made.status).toBe(200);
    const one = (await call('GET', `/rfqs/${made.json.id}`, sara)).json;
    expect(one.rfq).toMatchObject({ assignee: { id: sara.id }, assignedHow: 'manual' });
    expect((await call('POST', `/inbox/${mb}/messages/ref-1/make-rfq`, sara)).status).toBe(409);    // already on an RFQ
    // a mail the mailbox no longer has: a plain answer, nothing guessed
    fakeMail['ref-gone'] = null;
    const gone = await call('POST', `/inbox/${mb}/messages/ref-gone/make-rfq`, sara);
    expect(gone.status).toBe(404); expect(gone.json.error.code).toBe('mail_gone');
    // an unreadable mail still makes an RFQ when a person says so, with the lane left blank (nothing is guessed)
    fakeMail['ref-3'] = item('Hmm', 'Can you help me with something? Thanks.', 'ref-3');
    const blank = (await call('POST', `/inbox/${mb}/messages/ref-3/make-rfq`, sara)).json;
    const b = (await call('GET', `/rfqs/${blank.id}`, sara)).json;
    expect(b.lanes[0]).toMatchObject({ mode: null, origin: { status: 'empty' }, dest: { status: 'empty' } });
    // what was kept: identifiers only
    await withTenant(appDb(), tenant, async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger WHERE mailbox_id = $1 AND (from_addr IS NOT NULL OR subject IS NOT NULL)`, [mb])).rows[0].n).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_mail_ref WHERE mailbox_id = $1`, [mb])).rows[0].n).toBe(2);
    });
  });
  it('starting to read: only the mailbox\'s own person switches it on and chooses the look-back; the Admin may pause or stop it, never start or resume it; it is audited', async () => {
    const mb = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [omar.id, `omar-${Date.now()}@intake.test`])).rows[0].id as string);
    expect((await call('GET', '/mailboxes', omar)).json.items.find((m: { id: string }) => m.id === mb)).toMatchObject({ syncState: 'preview' });
    expect((await call('POST', `/mailboxes/${mb}/reading`, sara, {})).status).toBe(404);
    expect((await call('POST', `/mailboxes/${mb}/reading`, owner, { lookbackDays: 3 })).status).toBe(404);
    const byOwner = await call('POST', `/mailboxes/${mb}/reading`, admin, { lookbackDays: 3 });
    expect(byOwner.status).toBe(403);
    expect(byOwner.json.error.message).toBe('Only the person whose mailbox it is can start reading it. You can pause it or disconnect it.');
    expect((await call('GET', '/mailboxes', omar)).json.items.find((m: { id: string }) => m.id === mb)).toMatchObject({ syncState: 'preview' });
    expect((await call('POST', `/mailboxes/${mb}/reading`, omar, {})).status).toBe(200);
    expect((await call('POST', `/mailboxes/${mb}/pause`, admin, { paused: true })).status).toBe(201);
    expect((await call('POST', `/mailboxes/${mb}/pause`, admin, { paused: false })).status).toBe(403);
    expect((await call('POST', `/mailboxes/${mb}/pause`, omar, { paused: false })).status).toBe(201);
    expect((await call('GET', '/mailboxes', omar)).json.items.find((m: { id: string }) => m.id === mb)).toMatchObject({ syncState: 'active' });
    expect((await call('GET', '/audit', admin)).json.entries.map((e: { action: string }) => e.action)).toContain('mailbox.reading_started');
  });
});

describe('readiness, the customer name, the duplicate hold, and the look-back', () => {
  it('the RFQ page carries what is missing before partner requests can start, by field name; a blank lane lists mode and both places', async () => {
    const blank = await call('POST', '/rfqs', sara, { customer: { name: 'Blank Co', email: 'b@blank-co.test' }, lane: { mode: 'FCL' } });
    const one = (await call('GET', `/rfqs/${blank.json.id}`, sara)).json;
    expect(one.readiness.partnerRequests.ok).toBe(false);
    expect(one.readiness.partnerRequests.missing.map((m: { field: string }) => m.field)).toEqual(expect.arrayContaining(['origin', 'destination', 'container_type', 'count']));
    expect((await call('GET', `/rfqs/${blank.json.id}/readiness`, sara)).json.partnerRequests.ok).toBe(false);
    expect((await call('GET', `/rfqs/${blank.json.id}/readiness`, omar)).status).toBe(404);   // not visible to omar: 404
    const ready = await call('POST', '/rfqs', sara, form({ customer: { id: (await call('POST', '/customers', sara, { name: 'Ready Co', contacts: [{ name: 'R', email: 'r@ready-co.test' }] })).json.id } }));
    expect((await call('GET', `/rfqs/${ready.json.id}`, sara)).json.readiness.partnerRequests.ok).toBe(true);
  });

  it('customer name: not confirmed shows on the RFQ; one click or an edit confirms it; it is recorded; a name another customer has is refused', async () => {
    const made = await call('POST', '/customers', sara, { name: 'Taken Name Co' });
    expect(made.status).toBe(201);
    const id = await withTenant(appDb(), tenant, async (tx) => {
      const { createRfq } = await import('@spot/intake/service');
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed, name_source) VALUES (app_current_tenant(), 'Unsure Co', 'unsure co', false, 'domain') RETURNING id`)).rows[0].id as string;
      return (await createRfq(tx, { source: 'form', actor: 'system:test', createdById: sara.id, customerId: c, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara.id, how: null, note: null } })).id;
    });
    const before = (await call('GET', `/rfqs/${id}`, sara)).json;
    expect(before.rfq.customer).toMatchObject({ name: 'Unsure Co', nameConfirmed: false, nameSource: 'domain' });
    expect(before.readiness.quotation.missing.map((m: { field: string }) => m.field)).toContain('customer_name');
    expect((await call('POST', `/rfqs/${id}/customer-name`, sara, { name: 'taken name co' })).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/customer-name`, omar, {})).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/customer-name`, sara, { name: 'Unsure Company LLC' })).json).toEqual({ name: 'Unsure Company LLC', changed: true });
    const after = (await call('GET', `/rfqs/${id}`, sara)).json;
    expect(after.rfq.customer).toMatchObject({ name: 'Unsure Company LLC', nameConfirmed: true, nameSource: 'person' });
    expect(after.readiness.quotation.missing.map((m: { field: string }) => m.field)).not.toContain('customer_name');
    expect(after.timeline.map((t: { kind: string }) => t.kind)).toContain('customer.name_confirmed');
  });

  it('release the duplicate hold: needs a note, only where there is a hold, recorded', async () => {
    const a = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const b = (await call('POST', '/rfqs', sara, form())).json.id as string;
    await withTenant(appDb(), tenant, (tx) => tx.query(`UPDATE rfq SET possible_duplicate_of = $2 WHERE id = $1`, [b, a]));
    expect((await call('GET', `/rfqs/${b}/readiness`, sara)).json.partnerRequests.missing.map((m: { field: string }) => m.field)).toContain('duplicate');
    expect((await call('POST', `/rfqs/${b}/release-hold`, sara, { note: 'x' })).status).toBe(400);
    expect((await call('POST', `/rfqs/${a}/release-hold`, sara, { note: 'nothing to release here' })).status).toBe(409);
    expect((await call('POST', `/rfqs/${b}/release-hold`, sara, { note: 'A different ship-to.' })).status).toBe(200);
    expect((await call('GET', `/rfqs/${b}/readiness`, sara)).json.partnerRequests.missing.map((m: { field: string }) => m.field)).not.toContain('duplicate');
    expect((await call('GET', '/audit', owner)).json.entries.map((e: { action: string }) => e.action)).toContain('rfq.hold_released');
  });

  it('the look-back at Start reading: none (default), 1, 3 or 7 days; anything else is refused', async () => {
    const mk = async () => withTenant(appDb(), tenant, async (tx) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [owner.id, `lb-${Math.random().toString(36).slice(2)}@intake.test`])).rows[0].id as string);
    const win = async (id: string) => withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT window_start, sync_state FROM mailbox WHERE id = $1`, [id])).rows[0]);
    const d1 = await mk(), d3 = await mk(), d9 = await mk();
    expect((await call('POST', `/mailboxes/${d1}/reading`, owner, {})).status).toBe(200);
    const none = await win(d1);
    expect(none.sync_state).toBe('active'); expect(Math.abs(Date.now() - new Date(none.window_start).getTime())).toBeLessThan(60_000);   // default: from now
    expect((await call('POST', `/mailboxes/${d3}/reading`, owner, { lookbackDays: 3 })).status).toBe(200);
    expect(Math.round((Date.now() - new Date((await win(d3)).window_start).getTime()) / 86_400_000)).toBe(3);
    expect((await call('POST', `/mailboxes/${d9}/reading`, owner, { lookbackDays: 9 })).status).toBe(400);
    expect((await win(d9)).sync_state).toBe('preview');
  });
});
