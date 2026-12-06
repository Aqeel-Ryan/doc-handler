import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

// Decision 47: duplicate marks are written when a customer or partner is saved; the lists only READ them; nothing is merged.
const PW = 'correct-horse-battery';
let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string };
async function call(method: string, path: string, who: Who, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, 'x-csrf-token': who.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
let sara: Who;
const flags = () => withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT count(*)::int AS n, coalesce(max(updated_at)::text, '') AS u FROM duplicate_flag`)).rows[0]);

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Dupe API Freight', country: 'QA', ownerEmail: 'owner@dupe-api.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  const inv = await inviteVia(appDb(), tenant, 'sara@dupe-api.test', 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara', PW);
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'sara@dupe-api.test', password: PW }) });
  const cookie = (si.headers.get('set-cookie') ?? '').split(';')[0]!;
  const me = await (await fetch(base + '/me', { headers: { cookie } })).json() as { csrf: string };
  sara = { cookie, csrf: me.csrf };
});
afterAll(async () => { server?.close(); await closeDbs(); });

describe('possible duplicates over HTTP', () => {
  it('a similar customer is marked when it is created; reading the list writes nothing; "Not a duplicate" removes the mark and it stays removed', async () => {
    const a = (await call('POST', '/customers', sara, { name: 'Nile Star Trading' })).json.id as string;
    expect((await flags()).n).toBe(0);
    const b = (await call('POST', '/customers', sara, { name: 'Nile Star Trading LLC' })).json.id as string;
    const after = await flags();
    expect(after.n).toBeGreaterThanOrEqual(1);
    const l1 = (await call('GET', '/customers', sara)).json as Array<{ id: string; possibleDuplicates: Array<{ id: string }> }>;
    const l2 = (await call('GET', '/customers?q=nile', sara)).json as typeof l1;
    await call('GET', `/customers/${a}`, sara);
    expect(await flags()).toEqual(after);                                    // the GETs wrote nothing
    expect(l1.find((c) => c.id === a)!.possibleDuplicates.map((d) => d.id)).toEqual([b]);
    expect(l2.find((c) => c.id === b)!.possibleDuplicates.map((d) => d.id)).toEqual([a]);
    expect((await call('POST', `/customers/${a}/not-duplicate`, sara, { otherId: b })).status).toBe(200);
    const l3 = (await call('GET', '/customers', sara)).json as typeof l1;
    expect(l3.find((c) => c.id === a)!.possibleDuplicates).toEqual([]);
    await call('PATCH', `/customers/${b}`, sara, { name: 'Nile Star Trading LLC.' });   // a later save does not bring it back
    expect((await call('GET', '/customers', sara)).json.find((c: { id: string }) => c.id === b).possibleDuplicates).toEqual([]);
    expect(l3.length).toBe(2);                                               // nothing merged
  });
  it('partners: a shared address marks both; the list only reads', async () => {
    await call('POST', '/partners', sara, { name: 'Alpha Lines', emails: ['ops@shared-api.test'] });
    await call('POST', '/partners', sara, { name: 'Beta Carriers', emails: ['ops@shared-api.test'] });
    const before = await flags();
    const items = (await call('GET', '/partners', sara)).json.items as Array<{ name: string; possible_duplicates: Array<{ name: string }> }>;
    expect(await flags()).toEqual(before);
    expect(items.find((p) => p.name === 'Alpha Lines')!.possible_duplicates.map((d) => d.name)).toEqual(['Beta Carriers']);
  });
  it('the same email twice on one customer is a plain 409', async () => {
    expect((await call('POST', '/customers', sara, { name: 'Twice Co', contacts: [{ name: 'A', email: 'x@twice.test' }, { name: 'B', email: 'X@twice.test' }] })).status).toBe(409);
    const id = (await call('POST', '/customers', sara, { name: 'Once Co', contacts: [{ name: 'A', email: 'a@once.test' }] })).json.id as string;
    const r = await call('POST', `/customers/${id}/contacts`, sara, { name: 'Again', email: 'A@once.test' });
    expect(r.status).toBe(409);
    expect(r.json.error.message).toMatch(/already has a contact/);
  });
});
