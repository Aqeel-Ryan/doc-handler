// Round 5.0, the owner's order: "When the model and the rules disagree on dangerous goods or temperature, the person must answer on 'Check the request' before partners are asked. Add it to
// CHECKS-INVENTORY.md with its own test." The check `cargo_flag_answered`: an open check_dangerous_goods / check_reefer flag refuses partner requests at the route (409 not_ready), whatever screen
// calls it; the person answers it on "Check the request" (POST /rfqs/:id/check-request, `cargo`), and the partner request then says so.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let sara: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t };
}
async function signIn(email: string): Promise<Who> {
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Cargo Check Freight', country: 'QA', ownerEmail: 'owner@cargo-check.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  const inv = await inviteVia(appDb(), tenant, 'sara@cargo-check.test', 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara Coordinator', PW);
  sara = await signIn('sara@cargo-check.test');
});
afterAll(async () => {
  server?.close();
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

let n = 0;
const uniq = () => `${Date.now().toString(36)}${++n}`;
const form = () => {
  const u = uniq();
  return {
    customer: { name: `Cargo Trading ${u}`, email: `ahmed@cargo-${u}.test`, contactName: 'Ahmed' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Aerosols', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
  };
};
const DG_CHECK = { kind: 'check_dangerous_goods', text: 'Only the rules found dangerous goods in this mail (“UN 1950”); the model’s reading did not. Answer it on Check the request (dangerous goods or not): the partners are not asked until you do.' };
const RF_CHECK = { kind: 'check_reefer', text: 'Only the model found a temperature for the cargo in this mail (2 to 8 C); the rules did not. Answer it on Check the request (reefer with its temperature, or not): the partners are not asked until you do.' };
const newPartner = async () => (await sql((q) => q(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:test') RETURNING id`, [`Seaway ${uniq()}`, `seaway ${uniq()}`, `rates@seaway-${uniq()}.test`]))).rows[0]!.id as string;
async function flaggedRfq(flags: unknown[]): Promise<string> {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  expect(id).toBeTruthy();
  await sql(async (q) => { await q(`UPDATE rfq SET flags = $2::jsonb WHERE id = $1`, [id, JSON.stringify(flags)]); });
  return id;
}

describe('the dangerous-goods and temperature check (round 5.0)', () => {
  it('[check:cargo_flag_answered] partners are not asked while the model and the rules disagree on dangerous goods or temperature: 409 not_ready names cargo_dangerous_goods and cargo_reefer', async () => {
    const id = await flaggedRfq([DG_CHECK, RF_CHECK]);
    const r = await call('POST', `/rfqs/${id}/sourcing/start`, sara, {});
    expect(r.status, r.text).toBe(409);
    expect(r.json.error.code).toBe('not_ready');
    expect((r.json.error.params.missing as Array<{ field: string }>).map((m) => m.field)).toEqual(['cargo_dangerous_goods', 'cargo_reefer']);
    // "Looks right, ask the partners" without the answers: the same refusal, named on the start
    const c = await call('POST', `/rfqs/${id}/check-request`, sara, { start: {} });
    expect(c.status).toBe(409);
    expect(c.json.error.params.answer).toBe('start');
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request'`, [id])).rows[0]!.n)).toBe(0);
  });

  it('answered on Check the request with "ask the partners" in the same press: the marks are set and the partner request says dangerous goods, temperature controlled and the temperature', async () => {
    const id = await flaggedRfq([DG_CHECK, RF_CHECK]);
    const partner = await newPartner();
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { cargo: { dangerousGoods: true, reefer: { yes: true, min: 2, max: 8, unit: 'C' } }, start: { partnerIds: [partner] } });
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toEqual(['cargo_dangerous_goods', 'cargo_reefer', 'start']);
    const row = await sql(async (q) => (await q(`SELECT dangerous_goods, reefer, flags FROM rfq WHERE id = $1`, [id])).rows[0]!);
    expect(row).toMatchObject({ dangerous_goods: true, reefer: true });
    expect((row.flags as Array<{ kind: string }>).map((f) => f.kind).sort()).toEqual(['dangerous_goods', 'reefer']);
    const body = await sql(async (q) => (await q(`SELECT body FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request'`, [id])).rows[0]!.body as string);
    expect(body).toMatch(/dangerous goods/);
    expect(body).toMatch(/temperature controlled/);
    expect(body).toMatch(/Temperature: 2 to 8°C/);
    const acts = await sql(async (q) => (await q(`SELECT data FROM audit_entry WHERE entity_id = $1 AND action = 'rfq.cargo_flag_answered' ORDER BY id`, [id])).rows.map((x) => x.data));
    expect(acts).toEqual([expect.objectContaining({ kind: 'dangerous_goods', yes: true }), expect.objectContaining({ kind: 'reefer', yes: true })]);
  });

  it('"no" to both: the request says neither; a reefer "yes" with no temperature is refused beside its question and nothing posted is kept', async () => {
    const id = await flaggedRfq([DG_CHECK, RF_CHECK]);
    const bad = await call('POST', `/rfqs/${id}/check-request`, sara, { cargo: { dangerousGoods: false, reefer: { yes: true, min: null, max: null, unit: 'C' } } });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toMatchObject({ code: 'temperature_needed', params: { answer: 'cargo_reefer' } });
    expect((await sql(async (q) => (await q(`SELECT flags FROM rfq WHERE id = $1`, [id])).rows[0]!.flags)).length).toBe(2);   // all or nothing: the dangerous-goods answer was not kept either
    const partner = await newPartner();
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { cargo: { dangerousGoods: false, reefer: { yes: false } }, start: { partnerIds: [partner] } });
    expect(r.status, r.text).toBe(200);
    const body = await sql(async (q) => (await q(`SELECT body FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request'`, [id])).rows[0]!.body as string);
    expect(body).not.toMatch(/dangerous goods|temperature controlled/i);
    // asked once: nothing is open any more
    const again = await call('POST', `/rfqs/${id}/check-request`, sara, { cargo: { dangerousGoods: true } });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatchObject({ code: 'not_open', params: { answer: 'cargo_dangerous_goods' } });
  });
});
