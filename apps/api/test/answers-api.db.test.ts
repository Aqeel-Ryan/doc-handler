import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', tenant = '';
let owner = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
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
const q = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), tenant, f);

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async () => null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Answers API Freight', country: 'QA', ownerEmail: 'owner@answers.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@answers.test');
  for (const [email, name, key] of [['sara@answers.test', 'Sara Coordinator', 'sara'], ['omar@answers.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

const form = (name: string) => ({
  customer: { name, email: `x@${name.toLowerCase().replace(/\W/g, '')}.test` },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
async function seed(id: string) {
  return q(async (tx) => {
    const a = (await tx.query(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by) VALUES (app_current_tenant(), $1, 'change', 'rules') RETURNING id`, [id])).rows[0].id as string;
    const p = (await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, answer_id, kind, changes) VALUES (app_current_tenant(), $1, $2, 'change', $3) RETURNING id`, [id, a, JSON.stringify({ containers: { from: 2, to: 3 } })])).rows[0].id as string;
    return { a, p };
  });
}

describe('customer answers API', () => {
  it('lists the answers and open proposals; invisible is 404, not yours is 403', async () => {
    const id = (await call('POST', '/rfqs', sara, form('Answers Co'))).json.id as string;
    const { a, p } = await seed(id);
    const v = await call('GET', `/rfqs/${id}/answers`, sara);
    expect(v.status).toBe(200);
    expect(v.json.answers[0]).toMatchObject({ id: a, intent: 'change', needsPerson: true });
    expect(v.json.proposals[0]).toMatchObject({ id: p, changes: { containers: { from: 2, to: 3 } } });
    expect(JSON.stringify(v.json)).not.toMatch(/subject|body|text/);
    expect((await call('GET', `/rfqs/${id}/answers`, omar)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/amendments/${p}/apply`, omar, {})).status).toBe(404);
    expect((await call('GET', `/rfqs/not-a-uuid/answers`, sara)).status).toBe(404);
    await q((tx) => tx.query(`UPDATE company_setting SET rfq_visibility = 'all'`));
    expect((await call('GET', `/rfqs/${id}/answers`, omar)).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/amendments/${p}/apply`, omar, {})).status).toBe(403);
    expect((await call('POST', `/rfqs/${id}/answers/${a}/handled`, omar, {})).status).toBe(403);
    await q((tx) => tx.query(`UPDATE company_setting SET rfq_visibility = 'own_and_unassigned'`));
  });
  it('applying twice is 409; dismiss and handled work; confirm without a cancellation is 409', async () => {
    const id = (await call('POST', '/rfqs', sara, form('Apply Co'))).json.id as string;
    const { a, p } = await seed(id);
    const r = await call('POST', `/rfqs/${id}/amendments/${p}/apply`, sara, {});
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ applied: ['containers'], needsNewComparison: true });
    expect((await call('POST', `/rfqs/${id}/amendments/${p}/apply`, sara, {})).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/amendments/${p}/dismiss`, sara, {})).status).toBe(409);
    expect((await call('GET', `/rfqs/${id}/answers`, sara)).json.answers[0].needsPerson).toBe(false);
    expect((await call('POST', `/rfqs/${id}/answers/${a}/handled`, sara, {})).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/cancellation/confirm`, sara, {})).status).toBe(409);
    expect((await call('GET', `/rfqs/${id}/answers`)).status).toBe(401);
  });
  it('a cancellation request: confirm ends the RFQ as cancelled', async () => {
    const id = (await call('POST', '/rfqs', sara, form('Cancel Co'))).json.id as string;
    await q(async (tx) => {
      await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, kind) VALUES (app_current_tenant(), $1, 'cancel')`, [id]);
      await tx.query(`UPDATE rfq SET status = 'paused', paused_at = now(), paused_by = 'system:automation' WHERE id = $1`, [id]);
    });
    expect((await call('GET', `/rfqs/${id}/answers`, sara)).json).toMatchObject({ paused: true });
    expect((await call('POST', `/rfqs/${id}/cancellation/confirm`, sara, {})).status).toBe(200);
    expect((await q((tx) => tx.query(`SELECT status FROM rfq WHERE id = $1`, [id]))).rows[0].status).toBe('cancelled');
  });
});
