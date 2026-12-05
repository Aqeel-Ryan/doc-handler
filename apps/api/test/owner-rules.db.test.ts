import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import type { MailItem } from '@spot/mail';

// The product owner's answers of 5 Dec 2026: who changes a customer, what a duplicate note shows, and an RFQ the Owner makes from a colleague's own mailbox.
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
let owner = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
type Who = typeof owner;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: Who, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
async function signIn(email: string) {
  const si = await fetch(`${base}/auth/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const q = <T,>(sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);
const audits = async (action: string, entityId: string) => (await q<{ actor: string; data: Record<string, unknown> }>(`SELECT actor, data FROM audit_entry WHERE action = $1 AND entity_id = $2 ORDER BY id`, [action, entityId]));

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Owner Rules Freight', country: 'QA', ownerEmail: 'owner@rules.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@rules.test');
  for (const [email, name, key] of [['sara@rules.test', 'Sara Coordinator', 'sara'], ['omar@rules.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the company's starter aliases point at the test places: they and the lanes go first, then the places (shared reference rows)
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch((e) => console.error('CLEANUP-OWNER-RULES', e.message));
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch((e) => console.error('CLEANUP-OWNER-RULES', e.message));
  await closeDbs();
});

const READ_ONLY = 'Only this customer’s account owner and the Owner can change it.';
const lane = { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } };

describe('customers and contacts: everyone reads; the account owner and the Owner change; nobody owns it: any coordinator', () => {
  it('a customer Sara owns: everyone reads it, Omar is refused every change with a plain 403 and nothing changes; Sara and the Owner change it; all audited', async () => {
    const id = (await call('POST', '/customers', omar, { name: 'Owned Trading', contacts: [{ name: 'Ali', email: 'ali@owned.test' }] })).json.id as string;   // anyone may create
    expect((await call('PATCH', `/customers/${id}`, owner, { accountOwnerId: sara.id })).status).toBe(200);
    for (const who of [owner, sara, omar]) expect((await call('GET', `/customers/${id}`, who)).json).toMatchObject({ name: 'Owned Trading', accountOwner: { id: sara.id } });
    expect((await call('GET', `/customers/${id}`, omar)).json).toMatchObject({ canEdit: false, canTakeOwnership: false });
    expect((await call('GET', `/customers/${id}`, sara)).json).toMatchObject({ canEdit: true });
    expect((await call('GET', `/customers/${id}`, owner)).json).toMatchObject({ canEdit: true });
    expect((await call('GET', '/customers?q=owned', omar)).json[0]).toMatchObject({ id, canEdit: false });

    for (const [method, path, body] of [['PATCH', `/customers/${id}`, { country: 'QA' }], ['PATCH', `/customers/${id}`, { accountOwnerId: omar.id }], ['POST', `/customers/${id}/contacts`, { name: 'Sneaky' }]] as const) {
      const r = await call(method, path, omar, body);
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.json.error.message).toBe(READ_ONLY);
    }
    expect((await call('GET', `/customers/${id}`, owner)).json).toMatchObject({ country: null, accountOwner: { id: sara.id }, contacts: [{ name: 'Ali' }] });

    expect((await call('PATCH', `/customers/${id}`, sara, { country: 'AE' })).status).toBe(200);
    expect((await call('POST', `/customers/${id}/contacts`, sara, { name: 'Bushra', email: 'bushra@owned.test' })).status).toBe(201);
    // the account owner cannot hand the customer on or drop it: that is the Owner's
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: omar.id })).json.error.code).toBe('forbidden');
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: null })).status).toBe(403);
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: sara.id, language: 'ar' })).status).toBe(200);   // unchanged owner: just a change
    expect((await call('PATCH', `/customers/${id}`, owner, { accountOwnerId: omar.id })).status).toBe(200);
    expect((await call('PATCH', `/customers/${id}`, sara, { country: 'QA' })).status).toBe(403);   // Sara is no longer its account owner
    expect((await call('PATCH', `/customers/${id}`, omar, { country: 'QA' })).status).toBe(200);

    expect((await audits('customer.changed', id)).length).toBeGreaterThanOrEqual(4);
    expect((await audits('customer.account_owner_changed', id)).map((a) => a.data)).toEqual([{ from: null, to: sara.id }, { from: sara.id, to: omar.id }]);
    expect((await audits('customer.contact_added', id)).map((a) => a.data.name)).toEqual(['Bushra']);
  });

  it('a customer nobody owns: any coordinator changes it and may make themselves its account owner (not someone else); then it is theirs', async () => {
    const id = (await call('POST', '/customers', sara, { name: 'Unowned Trading' })).json.id as string;
    expect((await call('GET', `/customers/${id}`, omar)).json).toMatchObject({ canEdit: true, canTakeOwnership: true, accountOwner: null });
    expect((await call('GET', `/customers/${id}`, owner)).json).toMatchObject({ canEdit: true, canTakeOwnership: false });
    expect((await call('PATCH', `/customers/${id}`, omar, { country: 'QA' })).status).toBe(200);
    expect((await call('POST', `/customers/${id}/contacts`, omar, { name: 'Omar Added' })).status).toBe(201);
    const other = await call('PATCH', `/customers/${id}`, omar, { accountOwnerId: sara.id });
    expect(other.status).toBe(403);
    expect(other.json.error.message).toBe('Only the Owner changes a customer’s account owner. A coordinator can only make themselves the account owner of a customer that has none.');
    expect((await call('PATCH', `/customers/${id}`, omar, { accountOwnerId: omar.id })).status).toBe(200);
    expect((await call('GET', `/customers/${id}`, sara)).json).toMatchObject({ canEdit: false, canTakeOwnership: false, accountOwner: { id: omar.id } });
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: sara.id })).status).toBe(403);
    expect((await audits('customer.account_owner_changed', id)).map((a) => [a.actor, a.data.to])).toEqual([[`user:${omar.id}`, omar.id]]);
    // payment terms stay the Owner's alone, even for the account owner
    expect((await call('PATCH', `/customers/${id}`, omar, { paymentTerms: { kind: 'advance' } })).status).toBe(403);
  });

  it('on an RFQ: confirming the name as it is stays with the RFQ\'s person; changing the name is a change to the customer; a new contact from a new RFQ is audited', async () => {
    const cid = (await call('POST', '/customers', owner, { name: 'Named Co' })).json.id as string;
    await call('PATCH', `/customers/${cid}`, owner, { accountOwnerId: sara.id });
    const rfq = (await call('POST', '/rfqs', omar, { customer: { id: cid, email: 'new.person@named.test', contactName: 'New Person' }, lane, source: 'form' }));
    expect(rfq.status).toBe(201);   // anyone may make an RFQ for any customer; the sender becomes a contact, audited
    expect((await audits('customer.contact_added', cid)).map((a) => a.data)).toEqual([expect.objectContaining({ email: 'new.person@named.test', via: 'new_rfq' })]);
    const renamed = await call('POST', `/rfqs/${rfq.json.id}/customer-name`, omar, { name: 'Named Company LLC' });
    expect(renamed.status).toBe(403); expect(renamed.json.error.message).toBe(READ_ONLY);
    expect((await call('GET', `/customers/${cid}`, omar)).json.name).toBe('Named Co');
    expect((await call('POST', `/rfqs/${rfq.json.id}/customer-name`, omar, {})).status).toBe(200);
    expect((await call('POST', `/rfqs/${rfq.json.id}/customer-name`, omar, { name: 'Named Co' })).status).toBe(200);   // the same name: a confirmation
  });
});

describe('the duplicate note shows the other RFQ\'s reference and its person\'s name, nothing else', () => {
  it('Omar, who cannot open the first RFQ, sees exactly { reference, assigneeName } and no id or other field of it anywhere on the page', async () => {
    const first = (await call('POST', '/rfqs', sara, { customer: { name: 'Dup Trading', email: 'd@dup.test' }, lane, cargo: { goods: 'Secret goods' }, source: 'form' })).json as { id: string; reference: string };
    const second = (await call('POST', '/rfqs', omar, { customer: { name: 'Dup Trading', email: 'd@dup.test' }, lane, source: 'form' })).json as { id: string; reference: string };
    await q(`UPDATE rfq SET possible_duplicate_of = $2 WHERE id = $1`, [second.id, first.id]);
    await q(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, 'system:test', 'rfq.possible_duplicate', $2)`, [second.id, JSON.stringify({ of: first.id })]);
    expect((await call('GET', `/rfqs/${first.id}`, omar)).status).toBe(404);
    const page = (await call('GET', `/rfqs/${second.id}`, omar)).json;
    expect(page.rfq.possibleDuplicateOf).toEqual({ reference: first.reference, assigneeName: 'Sara Coordinator' });
    expect(Object.keys(page.rfq.possibleDuplicateOf).sort()).toEqual(['assigneeName', 'reference']);
    const text = JSON.stringify(page);
    expect(text).not.toContain(first.id);
    expect(text).not.toContain('Secret goods');
    expect(page.timeline.find((t: { kind: string }) => t.kind === 'rfq.possible_duplicate').data).toEqual({});
    expect(JSON.stringify((await call('GET', `/rfqs/${second.id}/timeline`, omar)).json)).not.toContain(first.id);
    // nobody has the first one: the name is null
    await q(`UPDATE rfq SET assignee_id = NULL WHERE id = $1`, [first.id]);
    expect((await call('GET', `/rfqs/${second.id}`, omar)).json.rfq.possibleDuplicateOf).toEqual({ reference: first.reference, assigneeName: null });
  });
});

describe('an RFQ the Owner makes from a card in a colleague\'s own mailbox', () => {
  let seq = 0;
  const mailbox = async (userId: string) => (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [userId, `box-${++seq}-${Date.now()}@rules.test`]))[0]!.id;
  const card = async (box: string) => {
    const ref = `card-${++seq}`;
    fakeMail[ref] = { mailboxId: box, providerId: ref, messageId: `<${ref}-${Date.now()}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: 'zed@carriers.test', name: 'Zed' }, replyTo: null, to: [], cc: [], subject: ref, receivedAt: new Date(), text: 'Can you help me with something?', rawHeaders: {}, senderCheck: { verified: true, note: null }, attachments: [] } as unknown as MailItem;
    return (await q<{ id: string }>(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, from_addr, subject, reason) VALUES (app_current_tenant(), $1, $2, 'unreadable', 'zed@carriers.test', $3, 'It could not be read.') RETURNING id`, [box, ref, ref]))[0]!.id;
  };
  const alertsOf = async (userId: string, rfqId: string) => q<{ kind: string; text: string }>(`SELECT kind, text FROM alert WHERE user_id = $1 AND rfq_id = $2`, [userId, rfqId]);

  it('is kept: audited, on the RFQ\'s timeline, and the mailbox\'s person is alerted once', async () => {
    const box = await mailbox(sara.id);
    const c = await card(box);
    const made = await call('POST', `/triage/${c}/make-rfq`, owner);
    expect(made.status).toBe(200);
    const page = (await call('GET', `/rfqs/${made.json.id}`, owner)).json;
    expect(page.timeline.find((t: { kind: string }) => t.kind === 'rfq.made_from_colleague_mailbox')).toMatchObject({ actor: `user:${owner.id}`, data: { mailboxOwnerId: sara.id, mailboxOwnerName: 'Sara Coordinator' } });
    expect((await audits('rfq.made_from_colleague_mailbox', made.json.id)).map((a) => a.actor)).toEqual([`user:${owner.id}`]);
    const sent = await alertsOf(sara.id, made.json.id);
    expect(sent).toEqual([{ kind: 'mail_made_rfq_by_other', text: `${made.json.reference}: Olivia Owner made an RFQ from a mail in your mailbox.` }]);
    expect((await call('GET', '/alerts', sara)).json.items.map((a: { kind: string }) => a.kind)).toContain('mail_made_rfq_by_other');
    // once: the card is closed, pressing again changes nothing
    expect((await call('POST', `/triage/${c}/make-rfq`, owner)).status).toBe(404);
    expect(await alertsOf(sara.id, made.json.id)).toHaveLength(1);
    expect(await alertsOf(owner.id, made.json.id).then((a) => a.filter((x) => x.kind === 'mail_made_rfq_by_other'))).toEqual([]);
  });

  it('the person\'s own card made into an RFQ by themselves: no entry, no alert', async () => {
    const box = await mailbox(omar.id);
    const made = (await call('POST', `/triage/${await card(box)}/make-rfq`, omar)).json;
    expect((await call('GET', `/rfqs/${made.id}`, omar)).json.timeline.map((t: { kind: string }) => t.kind)).not.toContain('rfq.made_from_colleague_mailbox');
    expect(await alertsOf(omar.id, made.id).then((a) => a.filter((x) => x.kind === 'mail_made_rfq_by_other'))).toEqual([]);
  });
});
