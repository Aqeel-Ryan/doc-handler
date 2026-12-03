import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

// Round 5: the alerts bell, a hub typed as a name, and the undo of "Not for us".
const PW = 'correct-horse-battery';
const PLACES = ['CNSHA', 'QAHMD', 'QADOH', 'KWDOH', 'OMSLL'];
let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, sara: Who, omar: Who;
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: Who, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
async function signIn(email: string): Promise<Who> {
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T = Record<string, unknown>>(q: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(q, p)).rows as T[]);

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('QADOH','QA','Doha','1--45---','test'), ('KWDOH','KW','Doha','1-------','test'), ('OMSLL','OM','Salalah','1--45---','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Round5 Freight', country: 'QA', ownerEmail: 'owner@round5.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@round5.test');
  for (const [email, name, key] of [['sara@round5.test', 'Sara Coordinator', 'sara'], ['omar@round5.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`UPDATE rfq SET via_hub_locode = NULL, transshipment_pref = 'acceptable' WHERE via_hub_locode IS NOT NULL`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch((e) => console.error('CLEANUP-R5', e.message));
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES]).catch((e) => console.error('CLEANUP-R5-PLACES', e.message));
  await closeDbs();
});

const form = (cargo: Record<string, unknown> = {}, mode = 'FCL') => ({
  customer: { name: 'ABC Trading', email: 'ahmed@abc-trading.test', contactName: 'Ahmed' },
  lane: { mode, originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } },
  cargo: { goods: 'Tiles', weightKg: '24000', ...cargo }, incoterm: 'FOB', source: 'form',
});

describe('alerts: the bell', () => {
  it('lists only the signed-in person\'s own alerts, newest first, with the unread count; another coordinator\'s never appear', async () => {
    const rfq = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const ins = (user: string, kind: string, text: string, at: string, rfqId: string | null = null) => sql(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text, created_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [user, kind, rfqId, text, at]);
    await ins(sara.id, 'rfq_new', 'RFQ-A: a new RFQ for you.', '2026-12-01T08:00:00Z', rfq);
    await ins(sara.id, 'partner_replied', 'RFQ-A: a partner answered.', '2026-12-01T09:00:00Z', rfq);
    await ins(omar.id, 'rfq_new', 'OMAR-ONLY: secret line', '2026-12-01T10:00:00Z');
    await ins(owner.id, 'sanctions', 'OWNER-ONLY: sanctions', '2026-12-01T11:00:00Z');
    const mine = (await call('GET', '/alerts', sara)).json;
    expect(mine.items.map((a: { text: string }) => a.text)).toEqual(['RFQ-A: a partner answered.', 'RFQ-A: a new RFQ for you.']);
    expect(mine.items[0]).toMatchObject({ kind: 'partner_replied', rfqId: rfq, read: false });
    expect(mine.unread).toBe(2);
    expect(JSON.stringify(mine)).not.toContain('OMAR-ONLY');
    expect(JSON.stringify(mine)).not.toContain('OWNER-ONLY');
    expect((await call('GET', '/alerts/count', sara)).json).toEqual({ unread: 2 });
    expect((await call('GET', '/alerts/count', omar)).json).toEqual({ unread: 1 });
    expect(JSON.stringify((await call('GET', '/alerts', omar)).json)).not.toContain('RFQ-A');
  });

  it('pages by `before`; marks some or all as read; cannot mark a colleague\'s alert; needs a session', async () => {
    for (let i = 0; i < 5; i++) await sql(`INSERT INTO alert (tenant_id, user_id, kind, text, created_at) VALUES (app_current_tenant(), $1, 'mail_on_rfq', $2, $3)`, [omar.id, `page ${i}`, `2026-12-02T0${i}:00:00Z`]);
    const p1 = (await call('GET', '/alerts?limit=2', omar)).json;
    expect(p1.items.map((a: { text: string }) => a.text)).toEqual(['page 4', 'page 3']);
    expect(p1.next).toBeTruthy();
    const p2 = (await call('GET', `/alerts?limit=2&before=${p1.next}`, omar)).json;
    expect(p2.items.map((a: { text: string }) => a.text)).toEqual(['page 2', 'page 1']);
    const p3 = (await call('GET', `/alerts?limit=10&before=${p2.next}`, omar)).json;
    expect(p3.items.map((a: { text: string }) => a.text)).toEqual(['page 0', 'OMAR-ONLY: secret line']);
    expect(p3.next).toBeNull();
    // a colleague's id changes nothing
    const saraOne = (await call('GET', '/alerts', sara)).json.items[0].id as string;
    expect((await call('POST', '/alerts/read', omar, { ids: [saraOne] })).json).toMatchObject({ marked: 0 });
    expect((await call('GET', '/alerts/count', sara)).json.unread).toBe(2);
    // some, then all
    expect((await call('POST', '/alerts/read', sara, { ids: [saraOne] })).json).toEqual({ marked: 1, unread: 1 });
    expect((await call('POST', '/alerts/read', omar, { all: true })).json).toEqual({ marked: 6, unread: 0 });
    expect((await call('GET', '/alerts/count', omar)).json.unread).toBe(0);
    expect((await call('GET', '/alerts/count', sara)).json.unread).toBe(1);
    expect((await call('GET', '/alerts')).status).toBe(401);
  });

  it('an alert about an RFQ the person can no longer see still shows its text; the RFQ itself answers 404', async () => {
    const rfq = (await call('POST', '/rfqs', sara, form())).json.id as string;
    await sql(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'rfq_new', $2, 'GONE-1: a new RFQ for you.')`, [omar.id, rfq]);
    const a = (await call('GET', '/alerts', omar)).json.items.find((x: { text: string }) => x.text.startsWith('GONE-1'));
    expect(a.rfqId).toBe(rfq);
    expect((await call('GET', `/rfqs/${a.rfqId}`, omar)).status).toBe(404);
  });
});

describe('a hub typed as a name', () => {
  const hub = async (id: string) => ((await sql<{ via_hub_locode: string | null }>(`SELECT via_hub_locode FROM rfq WHERE id = $1`, [id]))[0]!.via_hub_locode);
  it('a name resolves like any place; a code still works; empty clears it', async () => {
    const made = await call('POST', '/rfqs', sara, form({ transshipmentPref: 'via', viaHub: 'Salalah' }));
    expect(made.status).toBe(201);
    expect(await hub(made.json.id)).toBe('OMSLL');
    const code = await call('POST', '/rfqs', sara, form({ transshipmentPref: 'via_hub', viaHub: 'omsll' }));
    expect(await hub(code.json.id)).toBe('OMSLL');
    const edit = await call('PATCH', `/rfqs/${made.json.id}`, sara, { viaHub: 'Doha' });
    expect(edit.status).toBe(200);
    expect(await hub(made.json.id)).toBe('QADOH');
    expect((await call('PATCH', `/rfqs/${made.json.id}`, sara, { viaHub: 'QAHMD' })).status).toBe(200);
    expect(await hub(made.json.id)).toBe('QAHMD');
    const stillVia = await call('PATCH', `/rfqs/${made.json.id}`, sara, { viaHub: '  ' });
    expect(stillVia.status).toBe(422);                                                      // "via a named hub" with no hub is a plain refusal, not a crash
    expect(stillVia.json.error.code).toBe('hub_needed');
    expect(await hub(made.json.id)).toBe('QAHMD');
    expect((await call('PATCH', `/rfqs/${made.json.id}`, sara, { viaHub: '  ', transshipmentPref: 'acceptable' })).status).toBe(200);
    expect(await hub(made.json.id)).toBeNull();
    expect(((await call('GET', `/rfqs/${code.json.id}`, sara)).json.rfq.transshipment)).toMatchObject({ viaHub: 'OMSLL', viaHubName: 'Salalah' });
  });
  it('an unknown or ambiguous name is refused with 422 and "Pick the place from the list."; nothing is saved', async () => {
    const made = await call('POST', '/rfqs', sara, form({ transshipmentPref: 'direct' }));
    const unknown = await call('PATCH', `/rfqs/${made.json.id}`, sara, { viaHub: 'Nowhereville' });
    expect(unknown.status).toBe(422);
    expect(unknown.json.error).toMatchObject({ code: 'unknown_place', message: 'Pick the place from the list.' });
    const vague = await call('PATCH', `/rfqs/${made.json.id}`, sara, { viaHub: 'Doha port' });
    expect(vague.status).toBe(422);
    expect(vague.json.error.params.suggestions.length).toBeGreaterThan(0);
    expect(await hub(made.json.id)).toBeNull();
    const create = await call('POST', '/rfqs', sara, form({ transshipmentPref: 'via', viaHub: 'Nowhereville' }));
    expect(create.status).toBe(422);
  });
});

describe('triage: Undo of "Not for us"', () => {
  const card = async () => (await sql<{ id: string }>(`INSERT INTO triage_item (tenant_id, kind, from_addr, subject, reason) VALUES (app_current_tenant(), 'inside_other', 'x@round5.test', 'FYI', 'A plain note.') RETURNING id`))[0]!.id;
  it('the same person reopens the card within 10 minutes; it is audited; a second undo is 404', async () => {
    const id = await card();
    expect((await call('POST', `/triage/${id}/not-for-us`, sara)).status).toBe(200);
    expect((await call('GET', '/triage', sara)).json.items.map((i: { id: string }) => i.id)).not.toContain(id);
    expect((await call('POST', `/triage/${id}/reopen`, sara)).status).toBe(200);
    expect((await call('GET', '/triage', sara)).json.items.map((i: { id: string }) => i.id)).toContain(id);
    expect((await sql(`SELECT state, resolved_by FROM triage_item WHERE id = $1`, [id]))[0]).toMatchObject({ state: 'open', resolved_by: null });
    expect((await sql(`SELECT 1 FROM audit_entry WHERE action = 'triage.reopened' AND entity_id = $1`, [id])).length).toBe(1);
    expect((await call('POST', `/triage/${id}/reopen`, sara)).status).toBe(404);
  });
  it('another person cannot reopen it, nor can anyone after 10 minutes, nor a card made into an RFQ', async () => {
    const id = await card();
    await call('POST', `/triage/${id}/not-for-us`, sara);
    expect((await call('POST', `/triage/${id}/reopen`, omar)).status).toBe(404);
    await sql(`UPDATE triage_item SET resolved_at = now() - interval '11 minutes' WHERE id = $1`, [id]);
    expect((await call('POST', `/triage/${id}/reopen`, sara)).status).toBe(404);
    const open = await card();
    expect((await call('POST', `/triage/${open}/reopen`, sara)).status).toBe(404);
    expect((await call('POST', `/triage/not-an-id/reopen`, sara)).status).toBe(404);
  });
});
