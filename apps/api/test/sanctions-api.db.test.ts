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
  const c = await bootCompany(appDb(), { name: 'Sanctions API Freight', country: 'QA', ownerEmail: 'owner@sanctions.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@sanctions.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@sanctions.test', 'Sara Coordinator', 'sara'], ['omar@sanctions.test', 'Omar Coordinator', 'omar']] as const) {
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


const form = (name: string) => ({
  customer: { name, email: `ops@${name.toLowerCase().replace(/[^a-z]+/g, '')}.test`, contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000', transshipmentPref: 'direct' }, incoterm: 'FOB', source: 'form',
});
const CSV = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,individual,Mohammed Al Rashid,محمد الراشد,Abu Rashid,QA,1970-01-01,P1234567,SYNTHETIC test entry\n';
const importBody = (over: Record<string, unknown> = {}) => ({ name: 'Gulf Watch', format: 'csv', content: CSV, listDate: '2026-11-10', ...over });

describe('the lists', () => {
  it('coordinators, the Owner and the Admin read the status; only the Admin imports; the same file twice and an older one are refused; a newer supersedes', async () => {
    const none = await call('GET', '/sanctions/lists', sara);
    expect(none.status).toBe(200);
    expect(none.json).toMatchObject({ noLists: true, lists: [], blockedCountries: [], canImport: false, maxAgeDays: 7, noReviewer: true, reviewerWarning: false });   // no lists: nothing to warn about yet
    expect((await call('GET', '/sanctions/lists')).status).toBe(401);
    expect((await call('POST', '/sanctions/lists/import', sara, importBody())).status).toBe(403);
    expect((await call('POST', '/sanctions/lists/import', admin, { name: '', format: 'csv', content: 'x' })).status).toBe(400);
    const ok = await call('POST', '/sanctions/lists/import', admin, importBody());
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ entries: 1, listDate: '2026-11-10', supersedes: null });
    expect((await call('POST', '/sanctions/lists/import', admin, importBody())).status).toBe(409);
    const older = await call('POST', '/sanctions/lists/import', admin, importBody({ listDate: '2026-11-01', content: CSV + 'SYN-2,entity,Other Co\n' }));
    expect(older.status).toBe(409);
    const b64 = Buffer.from(CSV + 'SYN-2,entity,Other Co\n').toString('base64');
    const newer = await call('POST', '/sanctions/lists/import', admin, importBody({ listDate: '2026-11-11', content: b64, encoding: 'base64' }));
    expect(newer.json).toMatchObject({ entries: 2, supersedes: ok.json.listId });
    const st = await call('GET', '/sanctions/lists', sara);
    expect(st.json.lists).toHaveLength(1);
    expect(st.json.superseded).toHaveLength(1);
    expect(st.json.lists[0]).toMatchObject({ name: 'Gulf Watch', entryCount: 2 });
    expect(st.json).toMatchObject({ noLists: false, noReviewer: true, reviewerWarning: true });   // lists loaded, nobody named: the Owner's policy page warns
    expect((await call('GET', '/sanctions/lists', owner)).json.reviewerWarning).toBe(true);
    expect((await call('GET', '/sanctions/lists', admin)).json.canImport).toBe(true);
    expect((await call('POST', '/sanctions/lists/import', owner, importBody())).status).toBe(403);   // the list files are the Admin's, not the Owner's
  });

  it('a file bigger than the 1 MB the other routes allow is read here (up to 20 MB), and one over 20 MB is refused with 413', async () => {
    const filler = 'FILL-0000,entity,Quite Ordinary Trading Company Limited\n'.repeat(1);
    const rows = Array.from({ length: 30000 }, (_, i) => `BIG-${i},entity,Quite Ordinary Trading ${i} Company`).join('\n');
    const big = 'ref,type,name\n' + filler + rows;
    expect(big.length).toBeGreaterThan(1_200_000);
    const r = await call('POST', '/sanctions/lists/import', admin, importBody({ name: 'Big list', content: big, listDate: null }));
    expect(r.status).toBe(200);
    expect(r.json.entries).toBeGreaterThan(29000);
    const huge = 'x'.repeat(21 * 1024 * 1024);
    const t = await call('POST', '/sanctions/lists/import', admin, importBody({ name: 'Huge list', content: huge }));
    expect(t.status).toBe(413);
    // the other routes still stop at 1 MB
    expect((await call('POST', '/customers', owner, { name: 'x'.repeat(1_200_000) })).status).toBeGreaterThanOrEqual(400);
  });

  it('a customer created or renamed through the API is screened', async () => {
    const c = await call('POST', '/customers', sara, { name: 'Muhammad Alrashid' });
    expect(c.status).toBe(201);
    const open = async () => (await withTenant(appDb(), tenant, (tx) => tx.query(`SELECT status FROM sanction_hit WHERE subject_kind = 'customer' AND subject_id = $1`, [c.json.id]))).rows.map((r) => r.status);
    expect(await open()).toEqual(['open']);
    expect((await call('PATCH', `/customers/${c.json.id}`, sara, { name: 'Zebrafinch Trading' })).status).toBe(200);
    expect(await open()).toEqual(['closed']);
    const p = await call('POST', '/partners', sara, { name: 'Mohammed Rashid Alrashid', emails: ['p@partner.test'] });
    expect(p.status).toBe(201);
    expect((await withTenant(appDb(), tenant, (tx) => tx.query(`SELECT 1 FROM sanction_hit WHERE subject_kind = 'partner' AND subject_id = $1 AND status = 'open'`, [p.json.id]))).rowCount).toBe(1);
  });
});

describe('an RFQ and its hits', () => {
  it('the status is for people who may see the RFQ (404 otherwise); screening finds the hit; deciding needs the right; the note needs 10 characters', async () => {
    const id = (await call('POST', '/rfqs', sara, form('Mohammed Al Rashid Trading'))).json.id as string;
    expect((await call('GET', `/rfqs/${id}/sanctions`, omar)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sanctions/screen`, omar)).status).toBe(404);
    expect((await call('GET', '/rfqs/not-a-uuid/sanctions', sara)).status).toBe(404);
    const scr = await call('POST', `/rfqs/${id}/sanctions/screen`, sara);
    expect(scr.status).toBe(200);
    const s = await call('GET', `/rfqs/${id}/sanctions`, sara);
    expect(s.json).toMatchObject({ blocked: true, noLists: false, canDecide: false, confirmedMatch: false, noReviewer: true });   // nobody is named: the page says "ask the Owner to name a reviewer"
    expect(s.json.openHits.length).toBeGreaterThan(0);
    const hit = s.json.openHits.find((h: { partyRole: string }) => h.partyRole === 'customer') ?? s.json.openHits[0];
    expect(hit).toMatchObject({ listName: 'Gulf Watch', entryRef: 'SYN-1', remarks: 'SYNTHETIC test entry' });
    expect((await call('GET', `/sanctions/hits/${hit.id}`, omar)).status).toBe(404);
    expect((await call('GET', `/sanctions/hits/${hit.id}`, sara)).status).toBe(200);
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, sara, { decision: 'not_same', note: 'Not him, surely.' })).status).toBe(403);
    // the Owner (here also a coordinator, but not named), the Admin and the manager never clear; naming is the Owner's, and not the Admin's
    for (const who of [owner, admin]) expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, who, { decision: 'not_same', note: 'Different person: checked.' })).status).toBe(403);
    expect((await call('PATCH', `/sanctions/reviewers/${omar.id}`, admin, { sanctionsReviewer: true })).status).toBe(403);
    expect((await call('PATCH', `/team/users/${omar.id}`, admin, { sanctionsReviewer: true })).status).toBe(400);   // not an Admin field
    expect((await call('PATCH', `/sanctions/reviewers/${omar.id}`, owner, { sanctionsReviewer: true })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sanctions`, sara)).json.noReviewer).toBe(false);
    expect((await call('GET', '/sanctions/lists', owner)).json).toMatchObject({ noReviewer: false, reviewerWarning: false });
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, omar, { decision: 'not_same', note: 'short' })).status).toBe(400);
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, omar, { decision: 'maybe', note: 'A long enough note.' })).status).toBe(400);
    const done = await call('POST', `/sanctions/hits/${hit.id}/decide`, omar, { decision: 'not_same', note: 'Different person: checked.' });
    expect(done.status).toBe(200);
    expect(done.json.status).toBe('not_same');
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, omar, { decision: 'not_same', note: 'Deciding it twice.' })).status).toBe(409);
  });

  it('the Owner naming a reviewer gives that coordinator the right (canDecide), and a confirmed match pauses the RFQ', async () => {
    // Omar was named above; naming can be taken back, and then he cannot decide
    expect((await call('PATCH', `/sanctions/reviewers/${omar.id}`, owner, { sanctionsReviewer: false })).status).toBe(200);
    expect((await call('GET', '/sanctions/open-hits', omar)).status).toBe(403);
    await call('PATCH', `/sanctions/reviewers/${omar.id}`, owner, { sanctionsReviewer: true });
    const id = (await call('POST', '/rfqs', omar, form('Muhammad Al-Rashid Logistics'))).json.id as string;
    await call('POST', `/rfqs/${id}/sanctions/screen`, omar);
    const s = await call('GET', `/rfqs/${id}/sanctions`, omar);
    expect(s.json.canDecide).toBe(true);
    const target = s.json.openHits.find((h: { partyRole: string }) => h.partyRole === 'customer') ?? s.json.openHits[0];
    const r = await call('POST', `/sanctions/hits/${target.id}/decide`, omar, { decision: 'confirmed', note: 'Same address and passport.' });
    expect(r.status).toBe(200);
    const after = await call('GET', `/rfqs/${id}/sanctions`, omar);
    expect(after.json).toMatchObject({ blocked: true, confirmedMatch: true, rfqStatus: 'paused' });
  });
});
