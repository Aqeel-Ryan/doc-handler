// THE HAND-OVER PDF'S RETENTION (decision 66; the owner's ruling of round 3.3): "Hand-over PDF: kept with the RFQ like the quotation PDF once sent. Deleted when its draft is cancelled or replaced, when drafting
// fails, and when the RFQ is removed. No orphans; test it." Through the API (the fake send door, E2E_FAKE_SEND=1) with a store that remembers what is kept, and the sweep of the worker.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { closePdfEngine, pdfEngineAvailable } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { sealedObjectStore } from '@spot/kernel';
import { HANDOVER_ORPHAN_GRACE_MS, sweepHandoverFiles } from '@spot/outcome/service';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

/** Remembers which keys hold an object; can be told to fail the next purge, and to run something right after a put (a race with the draft). */
class TrackedStore extends MemoryObjectStore {
  kept = new Set<string>();
  failPurges = 0;
  afterPut: (() => Promise<void>) | null = null;
  override async put(key: string, bytes: Uint8Array, type?: string) {
    this.kept.add(key);
    const r = await super.put(key, bytes, type);
    const f = this.afterPut; this.afterPut = null;
    if (f) await f();
    return r;
  }
  override async purge(key: string) {
    if (this.failPurges > 0) { this.failPurges--; throw new Error('storage is not answering'); }
    this.kept.delete(key); return super.purge(key);
  }
}
const store = new TrackedStore();

type Who = { cookie: string; csrf: string; id: string };
let server: Server, base = '', tenant = '', sara: Who, engine = false;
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
const sql = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);
let seq = 0;

/** A WON RFQ of Sara's with its booking confirmation sent (by hand), so a hand-over mail may be prepared. */
async function wonConfirmed(): Promise<string> {
  const id = (await call('POST', '/rfqs', sara, {
    customer: { name: `Zebrafinch Trading Company ${++seq}`, email: `quillon${seq}@zebrafinch-trading.test`, contactName: 'Quillon Pemberton' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
  })).json.id as string;
  await sql(async (tx) => {
    const p = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'test') RETURNING id`, [`Han River Lines ${seq}`, `han river lines ${seq}`, `rates${seq}@hanriver.test`])).rows[0].id as string;
    const pq = (await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, carrier, source, status) VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 'per_container', 2000, 28, 'MSC', 'hand', 'selected') RETURNING id`, [id, p])).rows[0].id as string;
    const opt = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, routing, transit_days) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[$2::uuid], ARRAY['Han River'], 'USD', 2000, true, 'direct', 28) RETURNING id`, [id, pq])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, created_by, sent_at) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 2000, 12, 2240, $3, '2027-01-31', 'en', 'sent', $3, now())`, [id, opt, sara.id]);
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'awaiting' WHERE id = $1`, [id, opt]);
  });
  const won = await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'won' });
  expect(won.status, won.text).toBe(200);
  await sql((tx) => tx.query(`UPDATE booking_leg SET confirmed_at = now(), confirmed_by = $2, confirmed_how = 'by_hand' WHERE rfq_id = $1`, [id, sara.id]));
  return id;
}
const prepare = (id: string, kind: 'operations' | 'accounts' = 'accounts', to = 'omar@files.test') => call('POST', `/rfqs/${id}/handover/${kind}/mail`, sara, { to });
const LEAVER = 'leaver@leaver-mail.test';
/** Between the put and the draft, the colleague the mail is for leaves the company (a race): the draft is refused (outside_address) after the PDF was stored. */
const leaverLeavesAfterPut = () => {
  store.afterPut = async () => { await sql((tx) => tx.query(`UPDATE app_user SET status = 'deactivated' WHERE email = $1`, [LEAVER])); };
};
const leaverBack = () => sql((tx) => tx.query(`UPDATE app_user SET status = 'active' WHERE email = $1`, [LEAVER]));
const fileOf = async (mid: string): Promise<string | null> => (await sql((tx) => tx.query(`SELECT object_key FROM message_file WHERE message_id = $1`, [mid]))).rows[0]?.object_key ?? null;
const statusOf = async (mid: string): Promise<string> => (await sql((tx) => tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [mid]))).rows[0].status;
/** Every hand-over key a row of this company holds. */
const heldKeys = async (): Promise<string[]> => (await sql((tx) => tx.query(`SELECT object_key FROM message_file WHERE handover_kind IS NOT NULL`))).rows.map((r) => r.object_key as string).sort();
const storedKeys = async (): Promise<string[]> => (await store.list(`handover/${tenant}/`)).map((o) => o.key).sort();
const later = () => new Date(Date.now() + HANDOVER_ORPHAN_GRACE_MS + 60_000);

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(store), scanner: { scan: async () => ({ clean: true }) } as never } });   // round 5.2: sealed, as the API's store is
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Hand-over Files Freight', country: 'QA', ownerEmail: 'owner@files.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  for (const [email, name] of [['sara@files.test', 'Sara Coordinator'], ['omar@files.test', 'Omar Coordinator'], [LEAVER, 'Lee Leaver']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
  }
  sara = await signIn('sara@files.test');
  await sql((tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@files.test', true)`, [sara.id]));
  engine = await pdfEngineAvailable();
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  await closePdfEngine().catch(() => undefined);
  // the company's starter aliases point at the shared test places (bootCompany adds them): they go first, or the places cannot go and later files meet them (CLEANUP failures in unlocode, service-rfq, service-partners)
  await sql(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch((e) => console.error('CLEANUP-HANDOVER', e.message));
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch((e) => console.error('CLEANUP-HANDOVER', e.message));
  await closeDbs();
});

describe('the hand-over PDF is kept once sent and deleted otherwise (decision 66, owner 3.3)', () => {
  it('a replaced draft: its object and its file row go; the cancelled mail stays on record; the new draft keeps its PDF', async (ctx) => {
    if (!engine) { ctx.skip(); return; }
    const id = await wonConfirmed();
    const a = await prepare(id); expect(a.status, a.text).toBe(200);
    const keyA = (await fileOf(a.json.messageId))!;
    expect(store.kept.has(keyA)).toBe(true);
    const b = await prepare(id); expect(b.status, b.text).toBe(200);
    expect(await statusOf(a.json.messageId)).toBe('cancelled');
    expect(await fileOf(a.json.messageId)).toBeNull();
    expect(store.kept.has(keyA)).toBe(false);
    const keyB = (await fileOf(b.json.messageId))!;
    expect(store.kept.has(keyB)).toBe(true);
  });

  it('a sent hand-over stays with the RFQ (object and row), also after the RFQ is reopened; an unsent draft cancelled by the reopen goes', async (ctx) => {
    if (!engine) { ctx.skip(); return; }
    const id = await wonConfirmed();
    const s = await prepare(id, 'accounts'); expect(s.status, s.text).toBe(200);
    const v = (await call('GET', `/rfqs/${id}/messages/${s.json.messageId}`, sara)).json;
    expect((await call('POST', `/rfqs/${id}/messages/${s.json.messageId}/send`, sara, { content_hash: v.hash })).status).toBe(200);
    const sentKey = (await fileOf(s.json.messageId))!;
    const d = await prepare(id, 'operations'); expect(d.status, d.text).toBe(200);
    const draftKey = (await fileOf(d.json.messageId))!;
    expect((await call('POST', `/rfqs/${id}/reopen`, sara, {})).status).toBe(200);
    expect(await statusOf(d.json.messageId)).toBe('cancelled');
    expect(await fileOf(d.json.messageId)).toBeNull();
    expect(store.kept.has(draftKey)).toBe(false);
    expect(await statusOf(s.json.messageId)).toBe('sent');
    expect(await fileOf(s.json.messageId)).toBe(sentKey);
    expect(store.kept.has(sentKey)).toBe(true);
    // the sweep leaves a sent one alone, however old
    await sweepHandoverFiles(appDb(), store, later(), { tenants: [tenant] });
    expect(store.kept.has(sentKey)).toBe(true);
  });

  it('drafting fails after the PDF was stored: the object goes in the same flow, and no row is left', async (ctx) => {
    if (!engine) { ctx.skip(); return; }
    const id = await wonConfirmed();
    const before = new Set(store.kept);
    await leaverBack();
    leaverLeavesAfterPut();
    const r = await prepare(id, 'accounts', LEAVER);
    expect(r.status, r.text).toBe(422);
    expect([...store.kept].filter((k) => !before.has(k))).toEqual([]);
    expect((await sql((tx) => tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'handover'`, [id]))).rows[0].n).toBe(0);
  });

  it('a delete that fails is logged and left to the sweep: a failed draft\'s object (no row) and a replaced draft\'s object (row kept) are both removed by it', async (ctx) => {
    if (!engine) { ctx.skip(); return; }
    // drafting fails and its own delete fails too
    const id = await wonConfirmed();
    const before = new Set(store.kept);
    await leaverBack();
    leaverLeavesAfterPut();
    store.failPurges = 1;
    expect((await prepare(id, 'accounts', LEAVER)).status).toBe(422);
    expect(store.failPurges).toBe(0);
    const orphan = [...store.kept].filter((k) => !before.has(k));
    expect(orphan).toHaveLength(1);
    // a replaced draft whose delete fails: the row stays until the sweep
    const id2 = await wonConfirmed();
    const a = await prepare(id2); const keyA = (await fileOf(a.json.messageId))!;
    store.failPurges = 1;
    expect((await prepare(id2)).status).toBe(200);
    expect(store.failPurges).toBe(0);
    expect(await fileOf(a.json.messageId)).toBe(keyA);
    expect(store.kept.has(keyA)).toBe(true);
    // a sweep within the grace period leaves the fresh orphan (it could be a draft being written) but removes the cancelled one
    let s = await sweepHandoverFiles(appDb(), store, new Date(), { tenants: [tenant] });
    expect(s).toMatchObject({ purged: 1, orphans: 0, failed: 0 });
    expect(await fileOf(a.json.messageId)).toBeNull();
    expect(store.kept.has(keyA)).toBe(false);
    expect(store.kept.has(orphan[0]!)).toBe(true);
    s = await sweepHandoverFiles(appDb(), store, later(), { tenants: [tenant] });
    expect(s).toMatchObject({ purged: 0, orphans: 1, failed: 0 });
    expect(store.kept.has(orphan[0]!)).toBe(false);
  });

  it('the RFQ is removed (its rows go): the sweep removes its stored PDFs, the sent one included; then no object without a row and no row without an object', async (ctx) => {
    if (!engine) { ctx.skip(); return; }
    const id = await wonConfirmed();
    const s = await prepare(id); expect(s.status).toBe(200);
    const v = (await call('GET', `/rfqs/${id}/messages/${s.json.messageId}`, sara)).json;
    expect((await call('POST', `/rfqs/${id}/messages/${s.json.messageId}/send`, sara, { content_hash: v.hash })).status).toBe(200);
    const key = (await fileOf(s.json.messageId))!;
    // the removal of an RFQ (no screen removes one today): its mail rows go with it; done here by the schema owner, company by company like a migration
    const c = await ownerDb().connect();
    try {
      await c.query('BEGIN'); await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
      await c.query(`DELETE FROM message_file f USING rfq_message m WHERE m.id = f.message_id AND m.tenant_id = f.tenant_id AND m.rfq_id = $1`, [id]);
      await c.query('COMMIT');
    } finally { c.release(); }
    expect(store.kept.has(key)).toBe(true);
    const r = await sweepHandoverFiles(appDb(), store, later(), { tenants: [tenant] });
    expect(r.orphans).toBeGreaterThanOrEqual(1);
    expect(store.kept.has(key)).toBe(false);
    // no orphans: every stored hand-over object has its row and every row its object, and one more sweep finds nothing
    expect(await storedKeys()).toEqual(await heldKeys());
    expect(await sweepHandoverFiles(appDb(), store, later(), { tenants: [tenant] })).toEqual({ purged: 0, orphans: 0, failed: 0 });
  });

  it('the app may delete only the file row of a CANCELLED hand-over mail (a sent one, never)', async (ctx) => {
    if (!engine) { ctx.skip(); return; }
    const id = await wonConfirmed();
    const s = await prepare(id); expect(s.status).toBe(200);
    const v = (await call('GET', `/rfqs/${id}/messages/${s.json.messageId}`, sara)).json;
    expect((await call('POST', `/rfqs/${id}/messages/${s.json.messageId}/send`, sara, { content_hash: v.hash })).status).toBe(200);
    const n = (await sql((tx) => tx.query(`DELETE FROM message_file WHERE message_id = $1`, [s.json.messageId]))).rowCount;
    expect(n).toBe(0);
    expect(await fileOf(s.json.messageId)).not.toBeNull();
  });
});
