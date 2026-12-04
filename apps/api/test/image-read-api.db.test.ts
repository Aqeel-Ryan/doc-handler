import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

import type { MailItem } from '@spot/mail';
const fakeMail: Record<string, MailItem | null> = {};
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

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('QADOH','QA','Doha','1--45---','test'), ('KWDOH','KW','Doha','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Image API Freight', country: 'QA', ownerEmail: 'owner@imageapi.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@imageapi.test');
  for (const [email, name, key] of [['sara@imageapi.test', 'Sara Coordinator', 'sara'], ['omar@imageapi.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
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

const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'ABC Trading', email: 'ahmed@abc-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000', pieces: '3 x 120 x 80 x 100 cm, 150 kg each\n2 x 60 x 60 x 60 cm', transshipmentPref: 'direct' },
  incoterm: 'FOB', source: 'form', ...extra,
});




describe('quotes read from an image, over the API', () => {
  it('confirm-image: 404 for another coordinator, 400 for a bad correction, 200 for the owner of the RFQ (recorded), 409 the second time and for a quote that was not read from an image; settings cap is Owner only and 0..1000', async () => {
    const id = (await call('POST', '/rfqs', sara, { ...form(), customer: { name: 'Image Co', email: 'x@imageco.test' } })).json.id as string;
    const partner = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), 'Img Lines', 'img lines', 'shipping_line', 'CN', ARRAY['r@img.test'], 'en', 'system:test') RETURNING id`)).rows[0].id as string);
    const typed = (await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1500, unit: 'per_container' })).json.quoteId as string;
    const imageQuote = await withTenant(appDb(), tenant, async (tx) => (await tx.query(
      `INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, source, confidence, read_from_image, image_files)
       VALUES (app_current_tenant(), $1, $2, 'USD', 900, 'per_container', 'read', 'unsure', true, '[]') RETURNING id`, [id, partner])).rows[0].id as string);
    const path = `/rfqs/${id}/sourcing/quotes/${imageQuote}/confirm-image`;
    expect((await call('POST', path, omar, {})).status).toBe(404);
    expect((await call('POST', path, undefined, {})).status).toBeGreaterThanOrEqual(401);
    expect((await call('POST', path, sara, { figures: { unit_amount: -1 } })).status).toBe(400);
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes/${typed}/confirm-image`, sara, {})).status).toBe(409);
    const ok = await call('POST', path, sara, { figures: { unit_amount: 880 } });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ corrected: true });
    const q = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes.find((x: { id: string }) => x.id === imageQuote);
    expect(q).toMatchObject({ read_from_image: true, image_confirmed_by: sara.id, image_confirmed_by_name: 'Sara Coordinator', unit_amount: 880 });
    expect((await call('POST', path, sara, {})).status).toBe(409);

    expect((await call('PATCH', '/settings', sara, { imageReadsPerDay: 10 })).status).toBe(403);
    expect((await call('PATCH', '/settings', owner, { imageReadsPerDay: 1001 })).status).toBe(400);
    expect((await call('PATCH', '/settings', owner, { imageReadsPerDay: -1 })).status).toBe(400);
    const set = await call('PATCH', '/settings', owner, { imageReadsPerDay: 0 });
    expect(set.status).toBe(200);
    expect(set.json.imageReadsPerDay).toBe(0);
    expect((await call('GET', '/settings', owner)).json.imageReadsPerDay).toBe(0);
  });
});
