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
  const c = await createCompany(appDb(), { name: 'Tariff API Freight', country: 'QA', ownerEmail: 'owner@tariffapi.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@tariffapi.test');
  for (const [email, name, key] of [['sara@tariffapi.test', 'Sara Coordinator', 'sara'], ['omar@tariffapi.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM destination_tariff`); await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});


const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'Tariff Trading', email: 'ahmed@tariff-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
});
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));


const LINE = { locode: 'QAHMD', mode: 'FCL', equipmentKey: '40HC', label: 'Terminal handling', amount: 120, currency: 'USD', basis: 'per_container', validFrom: '2026-01-01' };

describe('the destination tariff API', () => {
  it('anyone signed in reads it; only the Owner writes; a coordinator is refused (403) and nothing changes', async () => {
    expect((await call('GET', '/tariff')).status).toBe(401);
    const made = await call('POST', '/tariff', owner, LINE);
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ locode: 'QAHMD', mode: 'FCL', equipmentKey: '40HC', amount: 120, currency: 'USD', basis: 'per_container', validFrom: '2026-01-01', validTo: null, active: true, createdBy: expect.any(String) });
    const asSara = await call('GET', '/tariff', sara);
    expect(asSara.status).toBe(200);
    expect(asSara.json).toMatchObject({ canEdit: false, items: [expect.objectContaining({ id: made.json.id })] });
    expect((await call('GET', '/tariff', owner)).json.canEdit).toBe(true);
    for (const [m, p, b] of [['POST', '/tariff', LINE], ['PATCH', `/tariff/${made.json.id}`, { amount: 1 }], ['DELETE', `/tariff/${made.json.id}`, undefined]] as const) {
      const r = await call(m, p, sara, b);
      expect(r.status, `${m} ${p}`).toBe(403);
    }
    expect((await call('GET', '/tariff', sara)).json.items[0]).toMatchObject({ amount: 120 });
  });
  it('the Owner changes and removes a line; bad input is 400; an unknown or malformed id is 404', async () => {
    const made = (await call('POST', '/tariff', owner, { ...LINE, label: 'Delivery order', basis: 'per_bl', amount: 45, equipmentKey: null })).json;
    const patched = await call('PATCH', `/tariff/${made.id}`, owner, { amount: 50.5, validTo: '2026-12-31', active: false });
    expect(patched.status).toBe(200);
    expect(patched.json).toMatchObject({ amount: 50.5, validTo: '2026-12-31', active: false });
    expect((await call('POST', '/tariff', owner, { ...LINE, amount: -5 })).status).toBe(400);
    expect((await call('POST', '/tariff', owner, { ...LINE, basis: 'per_banana' })).status).toBe(400);
    expect((await call('POST', '/tariff', owner, { ...LINE, locode: 'ZZZZZ', label: 'Elsewhere' })).status).toBe(400);
    expect((await call('POST', '/tariff', owner, { ...LINE, validTo: '2025-01-01', label: 'Backwards' })).status).toBe(400);
    expect((await call('PATCH', '/tariff/not-an-id', owner, { amount: 1 })).status).toBe(404);
    expect((await call('PATCH', '/tariff/00000000-0000-4000-8000-000000000000', owner, { amount: 1 })).status).toBe(404);
    expect((await call('DELETE', `/tariff/${made.id}`, owner)).status).toBe(200);
    expect((await call('DELETE', `/tariff/${made.id}`, owner)).status).toBe(404);
  });
  it('a line the Owner adds fills a destination gap in the comparison and says our tariff', async () => {
    const id = (await call('POST', '/rfqs', sara, form({ incoterm: 'FOB' }))).json.id as string;
    await sql(async (q) => { await q(`UPDATE rfq SET customer_role = 'buyer', stage = 'sourcing' WHERE id = $1`, [id]); });
    const p = (await call('POST', '/partners', sara, { name: `Gamma ${id.slice(0, 4)}`, emails: [`rates@gamma-${id.slice(0, 4)}.test`] })).json;
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency: 'USD', unit_amount: 800, unit: 'lump_sum', valid_until: '2099-01-01', routing: 'direct' })).status).toBe(200);
    const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
    const o = run.json.options[0];
    expect(o.components.destination).toMatchObject({ state: 'filled', amount: 240, from: 'tariff', note: 'Destination charges: our tariff, USD 240.00' });
    expect(o).toMatchObject({ complete: true, price: 1040 });
  });
});

describe('picking one of the two readings of an ambiguous figure', () => {
  async function optionsReply(reason: string | null) {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const p = (await call('POST', '/partners', sara, { name: `Delta ${id.slice(0, 4)}`, emails: [`rates@delta-${id.slice(0, 4)}.test`] })).json;
    const note = JSON.stringify({ options: [{ currency: 'USD', unit_amount: 3.7, unit: 'per_container', label: '3.700 (three point seven)' }, { currency: 'USD', unit_amount: 3700, unit: 'per_container', label: '3,700 (three thousand seven hundred)' }], why: 'two readings', reason });
    const rid = await sql(async (q) => (await q(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, body, outcome, read_by, note) VALUES (app_current_tenant(), $1, $2, 'pasted', 'USD 3.700 per container', 'options', 'rules', $3) RETURNING id`, [id, p.id, note])).rows[0]!.id as string);
    return { id, rid };
  }
  it('POST .../pick creates the quote, a second pick is 409, a wrong kind is 409, a bad index 400, another RFQ or unknown reply 404, another coordinator 404', async () => {
    const { id, rid } = await optionsReply('ambiguous_figure');
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, omar, { index: 0 })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, { index: 9 })).status).toBe(400);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, {})).status).toBe(400);
    const other = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('POST', `/rfqs/${other}/sourcing/replies/${rid}/pick`, sara, { index: 0 })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/00000000-0000-4000-8000-000000000000/pick`, sara, { index: 0 })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/not-an-id/pick`, sara, { index: 0 })).status).toBe(404);
    const ok = await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, { index: 1 });
    expect(ok.status).toBe(200);
    const q = (await sql((q2) => q2(`SELECT unit_amount, source, confidence, entered_by FROM partner_quote WHERE rfq_id = $1`, [id]))).rows;
    expect(q).toEqual([expect.objectContaining({ source: 'read', confidence: 'unsure', entered_by: expect.stringContaining('user:') })]);
    expect(Number(q[0]!.unit_amount)).toBe(3700);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, { index: 0 })).status).toBe(409);
    const view = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json;
    expect(view.replies.find((r: { id: string }) => r.id === rid).outcome).toBe('quote');
  });
  it('options that are not an ambiguous figure cannot be picked (409)', async () => {
    const { id, rid } = await optionsReply(null);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, { index: 0 })).status).toBe(409);
    expect((await sql((q) => q(`SELECT 1 FROM partner_quote WHERE rfq_id = $1`, [id]))).rows).toHaveLength(0);
  });
});
