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
  const c = await bootCompany(appDb(), { name: 'Parties API Freight', country: 'QA', ownerEmail: 'owner@parties.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@parties.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@parties.test', 'Sara Coordinator', 'sara'], ['omar@parties.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});


const form = (name: string, extra: Record<string, unknown> = {}) => ({
  customer: { name, email: `ops@${name.toLowerCase().replace(/[^a-z]+/g, '')}.test`, contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000', transshipmentPref: 'direct' }, incoterm: 'FOB', source: 'form', ...extra,
});
const CSV = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,entity,Zafar Shipping Holdings,,,QA,,,SYNTHETIC test entry\n';

describe('the parties named on the shipment', () => {
  it('GET and PUT: 404 when the RFQ is not visible, 403 when it is not the person\'s to change; an edit sets source person and screens again', async () => {
    expect((await call('POST', '/sanctions/lists/import', admin, { name: 'Gulf Watch', format: 'csv', content: CSV, listDate: '2026-11-10' })).status).toBe(200);
    const id = (await call('POST', '/rfqs', sara, form('Plain Trading Co'))).json.id as string;
    expect((await call('GET', `/rfqs/${id}/parties`, omar)).status).toBe(404);
    expect((await call('PUT', `/rfqs/${id}/parties`, omar, { consignee: { name: 'X' } })).status).toBe(404);
    expect((await call('GET', '/rfqs/not-a-uuid/parties', sara)).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}`, sara)).json.parties).toEqual([]);
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { consignee: { name: 'Al Noor', country: 'QAT' } })).status).toBe(400);
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { bogus: { name: 'Al Noor' } })).status).toBe(400);
    const put = await call('PUT', `/rfqs/${id}/parties`, sara, { consignee: { name: 'Al Noor Trading', country: 'qa' }, notify: { name: 'Zafar Shipping Holdings LLC' } });
    expect(put.status).toBe(200);
    expect(put.json.changed).toEqual(['consignee', 'notify']);
    expect(put.json.screening).toMatchObject({ result: 'hits', newHits: 1 });
    expect(put.json.parties).toMatchObject([{ role: 'consignee', name: 'Al Noor Trading', country: 'QA', source: 'person' }, { role: 'notify', source: 'person' }]);
    const one = await call('GET', `/rfqs/${id}`, sara);
    expect(one.json.parties).toHaveLength(2);
    expect(one.json.timeline.some((t: { kind: string }) => t.kind === 'rfq.parties_edited')).toBe(true);
    const st = await call('GET', `/rfqs/${id}/sanctions`, sara);
    expect(st.json.openHits[0]).toMatchObject({ partyRole: 'notify', partyName: 'Zafar Shipping Holdings LLC' });
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { notify: null })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sanctions`, sara)).json.blocked).toBe(false);
    // Sara passes it to Omar: she (its creator) can still read, but may not change
    expect((await call('POST', `/rfqs/${id}/pass-on`, sara, { toUserId: omar.id })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/parties`, sara)).json.canEdit).toBe(false);
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { consignee: null })).status).toBe(403);
    expect((await call('PUT', `/rfqs/${id}/parties`, omar, { consignee: null })).status).toBe(200);
  });
  it('the parties sent when an RFQ is made are kept: the ones the paste reader found as read, the others as a person\'s', async () => {
    const r = await call('POST', '/rfqs', sara, form('Paste Parties Co', { parties: { consignee: { name: 'Al Noor Trading', fromMail: true }, shipper: { name: 'Han River Exports', country: 'KR' } } }));
    expect(r.status).toBe(201);
    const p = (await call('GET', `/rfqs/${r.json.id}/parties`, sara)).json.parties;
    expect(p).toMatchObject([{ role: 'consignee', source: 'mail', readBy: 'rules' }, { role: 'shipper', country: 'KR', source: 'person' }]);
    const read = await call('POST', '/rfqs/read-text', sara, { text: 'Please quote 1 x 20GP Shanghai to Hamad.\nConsignee: Al Noor Trading LLC\nNotify: To order' });
    expect(read.json.read.parties).toEqual([{ role: 'consignee', name: 'Al Noor Trading LLC' }]);
  });
});

describe('partners imported through the API are screened', () => {
  it('the result counts the partners screened and the possible matches; the open matches list is for the reviewers the Owner named, nobody else', async () => {
    const csv = 'partner,email,kind,country,language\nZafar Shipping Holdings,z@zafar.test,agent,QA,en\nClean Lines,c@clean.test,agent,CN,en\n';
    const done = await call('POST', '/partners/import', owner, { csv });
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ partners_added: 2, screened: 2, hits: 1 });
    expect((await call('POST', '/partners/import', owner, { csv })).json).toMatchObject({ partners_added: 0, screened: 0, hits: 0 });
    expect((await call('GET', '/sanctions/open-hits', sara)).status).toBe(403);
    expect((await call('GET', '/sanctions/open-hits', owner)).status).toBe(403);   // the Owner names reviewers; the Owner does not review
    expect((await call('GET', '/sanctions/open-hits', admin)).status).toBe(403);
    expect((await call('PATCH', `/sanctions/reviewers/${sara.id}`, owner, { sanctionsReviewer: true })).status).toBe(200);
    const open = await call('GET', '/sanctions/open-hits', sara);
    expect(open.status).toBe(200);
    expect(open.json.items.some((h: { subjectKind: string; subjectName: string }) => h.subjectKind === 'partner' && h.subjectName === 'Zafar Shipping Holdings')).toBe(true);
  });
});
