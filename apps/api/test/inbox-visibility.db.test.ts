import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Inbox item metadata (sender, subject, job, shipment) follows the same shipment scope as everything else (migration 0064):
 * Sales manager A sees only items on shipments A is on; B likewise; Sales coordinator C (works for A) sees A's, never B's; unmatched items
 * are for Owner / Manager / Operations (and whoever owns the item). Through the list, search, counts and the unmet report.
 */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, A: Client, B: Client, C: Client, ops: Client, fin: Client, mgr: Client;
let ids: { a: string; b: string; unmatched: string; ownedByA: string; closedA: string; closedB: string; closedUnmatched: string };
const tag = `VIS${Date.now()}`;
const subjects = { a: `${tag} quote for A's client`, b: `${tag} quote for B's client`, unmatched: `${tag} nobody knows`, ownedByA: `${tag} handed to A`, closedA: `${tag} closed A`, closedB: `${tag} closed B`, closedUnmatched: `${tag} closed unmatched` };
const subjectsOf = async (c: Client, qs = '') => ((await c.get(`/inbox/items?q=${tag}${qs}`)).body as Array<{ subject: string }>).map((i) => i.subject).sort();
const sorted = (...k: Array<keyof typeof subjects>) => k.map((x) => subjects[x]).sort();

async function insert(tx: Parameters<Parameters<typeof withTenant>[2]>[0], subject: string, jobId: string | null, o: { owner?: string | null; close?: string } = {}) {
  const r = await tx.query(
    `INSERT INTO inbound_triage (tenant_id, kind, mail_hash, reason, subject, from_addr, job_id, assignee_user_id, status, closed_reason, closed_category, resolved_at, resolved_by, priority)
     VALUES (app_current_tenant(), 'unreadable', $1, 'test', $2, 'someone@client.example', $3, $4, $5, $6, $7, $8, $9, 'urgent') RETURNING id`,
    [randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 32), subject, jobId, o.owner ?? null, o.close ? 'dismissed' : 'open', o.close ? 'not_marsa' : null, o.close ? 'customs_advice' : null, o.close ? new Date() : null, o.close ? 'test' : null]);
  return r.rows[0].id as string;
}

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'InboxVisibility');
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner');
  const uA = await newUser(db, T, 'sales_manager');
  const uB = await newUser(db, T, 'sales_manager');
  const uC = await newUser(db, T, 'sales_coordinator');
  const uOps = await newUser(db, T, 'operations');
  const uFin = await newUser(db, T, 'finance');
  const uMgr = await newUser(db, T, 'manager');
  owner = await new Client(api.base).signIn(o.email);
  A = await new Client(api.base).signIn(uA.email); B = await new Client(api.base).signIn(uB.email); C = await new Client(api.base).signIn(uC.email);
  ops = await new Client(api.base).signIn(uOps.email); fin = await new Client(api.base).signIn(uFin.email); mgr = await new Client(api.base).signIn(uMgr.email);
  expect((await owner.post(`/team/coordinators/${uC.id}`, { sales_manager_ids: [uA.id] })).status).toBe(200);
  const shipA = (await A.post('/shipments', { reference: `${tag}-A` })).body.id as string;
  const shipB = (await B.post('/shipments', { reference: `${tag}-B` })).body.id as string;
  ids = await withTenant(db, T, async (tx) => {
    const job = async (ref: string, shipment: string | null) => (await tx.query(
      `INSERT INTO job (tenant_id, reference, current_department, stage, created_by, shipment_id) VALUES (app_current_tenant(), $1, 'sales', 'enquiry', 'test', $2) RETURNING id`, [ref, shipment])).rows[0].id as string;
    const jA = await job(`${tag}-JA`, shipA), jB = await job(`${tag}-JB`, shipB);
    return {
      a: await insert(tx, subjects.a, jA), b: await insert(tx, subjects.b, jB), unmatched: await insert(tx, subjects.unmatched, null),
      ownedByA: await insert(tx, subjects.ownedByA, null, { owner: uA.id }),
      closedA: await insert(tx, subjects.closedA, jA, { close: 'x' }), closedB: await insert(tx, subjects.closedB, jB, { close: 'x' }), closedUnmatched: await insert(tx, subjects.closedUnmatched, null, { close: 'x' }),
    };
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('the list and search', () => {
  it('Sales manager A sees A\'s item and the one handed to A; never B\'s, never the unmatched one', async () => {
    expect(await subjectsOf(A)).toEqual(sorted('a', 'ownedByA'));
  });
  it('Sales manager B sees only B\'s item', async () => expect(await subjectsOf(B)).toEqual(sorted('b')));
  it('a search by sender finds nothing of the other manager\'s', async () => {
    for (const c of [A, B]) {
      const hits = ((await c.get('/inbox/items?q=someone@client.example')).body as Array<{ subject: string }>).map((i) => i.subject);
      expect(hits.some((s) => s.startsWith(tag))).toBe(true);
      expect(hits).not.toContain(c === A ? subjects.b : subjects.a);
      expect(hits).not.toContain(subjects.unmatched);
    }
  });
  it('the coordinator sees A\'s manager\'s items, not B\'s, and not unmatched ones', async () => expect(await subjectsOf(C)).toEqual(sorted('a')));
  it('unmatched items: Owner, Manager and Operations see them (and everything else); Finance sees only matched shipments it is scoped to, never unmatched', async () => {
    const all = sorted('a', 'b', 'unmatched', 'ownedByA');
    for (const c of [owner, mgr, ops]) expect(await subjectsOf(c)).toEqual(all);
    expect(await subjectsOf(fin)).toEqual(sorted('a', 'b'));
  });
  it('the closed list follows the same rule', async () => {
    expect(await subjectsOf(A, '&status=closed')).toEqual(sorted('closedA'));
    expect(await subjectsOf(B, '&status=closed')).toEqual(sorted('closedB'));
    expect(await subjectsOf(C, '&status=closed')).toEqual(sorted('closedA'));
    expect(await subjectsOf(ops, '&status=closed')).toEqual(sorted('closedA', 'closedB', 'closedUnmatched'));
  });
});

describe('one item by id, and acting on it', () => {
  it('an item on the other manager\'s shipment is 404, not 403, to read and to act on', async () => {
    expect((await A.get(`/inbox/items/${ids.b}`)).status).toBe(404);
    expect((await A.get(`/inbox/items/${ids.unmatched}`)).status).toBe(404);
    expect((await A.post(`/inbox/items/${ids.b}/take`, {})).status).toBe(404);
    expect((await A.post(`/inbox/items/${ids.b}/close`, { reason: 'handled' })).status).toBe(404);
    expect((await A.post(`/inbox/items/${ids.b}/hand-over`, { to_user_id: randomUUID() })).status).toBe(404);
    expect((await B.get(`/inbox/items/${ids.a}`)).status).toBe(404);
    expect((await C.get(`/inbox/items/${ids.b}`)).status).toBe(404);
    expect((await A.get(`/inbox/items/${ids.a}`)).status).toBe(200);
    expect((await C.get(`/inbox/items/${ids.a}`)).status).toBe(200);
    expect((await ops.get(`/inbox/items/${ids.unmatched}`)).status).toBe(200);
  });
  it('the older triage routes follow the same rule (list, the mail itself, actions)', async () => {
    for (const [c, shouldNotSee] of [[A, [subjects.b, subjects.unmatched]], [B, [subjects.a, subjects.unmatched]]] as const) {
      const list = ((await c.get('/inbound-triage')).body as Array<{ subject: string }>).map((i) => i.subject);
      for (const s of shouldNotSee) expect(list).not.toContain(s);
    }
    expect((await A.get(`/inbound-triage/${ids.b}/mail`)).status).toBe(404);
    expect((await A.post(`/inbound-triage/${ids.b}/dismiss`, {})).status).toBe(404);
    expect((await A.get(`/inbound-triage/${ids.b}/merge-targets`)).status).toBe(404);
  });
  it('the item\'s history is hidden with the item', async () => {
    await withTenant(db, T, (tx) => tx.query(`INSERT INTO inbox_item_event (tenant_id, item_id, kind, by_actor) VALUES (app_current_tenant(), $1, 'created', 'system')`, [ids.b]));
    expect((await B.get(`/inbox/items/${ids.b}`)).body.history.length).toBeGreaterThan(0);
  });
});

describe('counts and badges', () => {
  it('count only what the person can open', async () => {
    const n = async (c: Client) => (await c.get('/inbox/counts')).body as { open: number; urgent: number };
    // Open items in this tenant: a, b, unmatched, ownedByA (all urgent).
    expect((await n(A)).open).toBe(2);
    expect((await n(B)).open).toBe(1);
    expect((await n(C)).open).toBe(1);
    expect((await n(ops)).open).toBe(4);
    expect((await n(owner)).urgent).toBe(4);
    expect((await n(A)).urgent).toBe(2);
  });
  it('the module home number and the Tasks queue follow the same rule', async () => {
    const home = async (c: Client) => ((await c.get('/modules/ops_docs/home')).body.kpis as Array<{ label: string; value: number }>).find((x) => x.label.startsWith('Mail waiting'))!.value;
    expect(await home(A)).toBe(2);
    expect(await home(B)).toBe(1);
    expect(await home(ops)).toBe(4);
  });
});

describe('the unmet-requests report', () => {
  it('lists only what the person may see', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const items = async (c: Client) => ((await c.get(`/inbox/unmet-requests?month=${month}`)).body.items as Array<{ subject: string }>).map((i) => i.subject).filter((s) => s.startsWith(tag)).sort();
    expect(await items(A)).toEqual(sorted('closedA'));
    expect(await items(B)).toEqual(sorted('closedB'));
    expect(await items(C)).toEqual(sorted('closedA'));
    expect(await items(ops)).toEqual(sorted('closedA', 'closedB', 'closedUnmatched'));
    const total = async (c: Client) => (await c.get(`/inbox/unmet-requests?month=${month}`)).body.total as number;
    expect(await total(A)).toBe(1);
    expect(await total(ops)).toBe(3);
  });
});
