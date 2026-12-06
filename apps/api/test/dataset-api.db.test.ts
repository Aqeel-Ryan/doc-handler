import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { unzip } from '@spot/outcome';
import { appDb, closeDbs, makeRfq, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

// Decision 47: the Owner's dataset export over HTTP. Owner only (everyone else 403), the company's own rows only, audited, and the file is a ZIP with a dictionary and a manifest.
const PW = 'correct-horse-battery';
let server: Server, base = '';
type Who = { cookie: string; csrf: string; id: string };
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function raw(method: string, path: string, who?: Who, body?: unknown) {
  return fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function signIn(email: string): Promise<Who> {
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = await (await raw('GET', '/me', { cookie, csrf: '', id: '' })).json() as any;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
let tA = '', tB = '';
let ownerA: Who, adminA: Who, coordA: Who, ownerB: Who;
const rfqIds: Record<string, string> = {};

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const a = await bootCompany(appDb(), { name: 'Dataset A Freight', country: 'QA', ownerEmail: 'owner@dataset-a.test' });
  const b = await bootCompany(appDb(), { name: 'Dataset B Freight', country: 'QA', ownerEmail: 'owner@dataset-b.test' });
  tA = a.tenantId; tB = b.tenantId;
  await acceptInvite(appDb(), a.inviteToken, 'Olivia Owner', PW);
  await acceptInvite(appDb(), b.inviteToken, 'Bob Owner', PW);
  for (const [email, role, name] of [['admin@dataset-a.test', 'admin', 'Ada Admin'], ['sara@dataset-a.test', 'coordinator', 'Sara Coord']] as const) {
    const inv = await inviteVia(appDb(), tA, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
  }
  ownerA = await signIn('owner@dataset-a.test'); adminA = await signIn('admin@dataset-a.test'); coordA = await signIn('sara@dataset-a.test'); ownerB = await signIn('owner@dataset-b.test');
  rfqIds.a = await withTenant(appDb(), tA, (tx) => makeRfq(tx, { assignee: coordA.id }));
  rfqIds.b = await withTenant(appDb(), tB, (tx) => makeRfq(tx, {}));
});
afterAll(async () => { server?.close(); await closeDbs(); });

describe('POST /dataset/export', () => {
  it('only the Owner: the Admin and a coordinator are refused (403), and nothing is audited for them', async () => {
    expect((await raw('POST', '/dataset/export', adminA, {})).status).toBe(403);
    expect((await raw('POST', '/dataset/export', coordA, {})).status).toBe(403);
    expect((await raw('POST', '/dataset/export', undefined, {})).status).toBe(401);
    expect((await withTenant(appDb(), tA, (tx) => tx.query(`SELECT 1 FROM audit_entry WHERE action = 'dataset.exported'`))).rowCount).toBe(0);
  });
  it('the Owner gets a ZIP of this company only, with a dictionary and a manifest, and the export is audited', async () => {
    const r = await raw('POST', '/dataset/export', ownerA, {});
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/zip');
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="dataset-a-freight-dataset-\d{8}\.zip"$/);
    const files = new Map(unzip(Buffer.from(await r.arrayBuffer())).map((e) => [e.name, e.data.toString('utf8')]));
    expect([...files.keys()]).toEqual(expect.arrayContaining(['manifest.json', 'dictionary.csv', 'data/rfq.csv']));
    expect(files.get('data/rfq.csv')).toContain(rfqIds.a!);
    expect([...files.values()].join('\n')).not.toContain(rfqIds.b!);
    expect(JSON.parse(files.get('manifest.json')!).company.id).toBe(tA);
    const audited = (await withTenant(appDb(), tA, (tx) => tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'dataset.exported'`))).rows;
    expect(audited).toHaveLength(1);
    expect(audited[0].actor).toBe(`user:${ownerA.id}`);
    // the other company's Owner gets only theirs
    const rb = await raw('POST', '/dataset/export', ownerB, { includeOptIn: true });
    const fb = new Map(unzip(Buffer.from(await rb.arrayBuffer())).map((e) => [e.name, e.data.toString('utf8')]));
    expect(fb.get('data/rfq.csv')).toContain(rfqIds.b!);
    expect([...fb.values()].join('\n')).not.toContain(rfqIds.a!);
    expect(JSON.parse(fb.get('manifest.json')!).includeOptIn).toBe(true);
  });
  it('a body with anything else in it is refused (400)', async () => {
    expect((await raw('POST', '/dataset/export', ownerA, { everything: true })).status).toBe(400);
  });
});
