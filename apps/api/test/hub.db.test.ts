import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import {
  applyFieldWrites, approveAndPush, fetchRecords, getConnection, ingestRecords, listConnections, openConflicts, outboundView, previewMapping, pullConnection, queueOutbound, resolveConflict, retryOutbound,
  saveConnection, sendAutomatic, setSourceRule, WorkflowError, fieldSources, type Connection,
} from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The data hub against sandbox servers (nothing real): the job record fed by a TMS (REST, file, CargoWise-style XML), who wins when sources disagree, writes back to the TMS through the
 * ApprovalGate, loops, failures and retry, and a module that is off.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, srv: Server, base = '';
let O: Client;
const ME = `user:${randomUUID()}`;
const calls: Array<{ method: string; url: string; body: string; headers: Record<string, unknown> }> = [];
let mode: 'ok' | 'fail' = 'ok';
let pullMode: 'ok' | 'fail' = 'ok';
const RECORDS = [
  { ref: `T-${run}-1`, customer: 'Argus Trading', email: 'buyer@argus.example', from: 'Busan', to: 'Hamad Port', kg: 18_000, incoterm: 'FOB' },
  { ref: `T-${run}-2`, customer: 'Beta Foods', email: 'ops@beta.example', from: 'Shanghai', to: 'Jebel Ali', kg: 6_500, incoterm: 'CIF' },
];
const XML = `<Shipments>${RECORDS.map((r) => `<Shipment><Key>${r.ref}</Key><Client>${r.customer}</Client><Weight>${r.kg}</Weight></Shipment>`).join('')}</Shipments>`;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withoutViewer(() => withTenant(db, T, fn));
const ctx = (extra: Partial<{ sleep: (ms: number) => Promise<void> }> = {}) => ({ env: { ...process.env, TMS_ALLOW_PRIVATE: '1' }, fetch, now: () => new Date(), sleep: async () => undefined, ...extra });
const restMapping = { id: 'ref', fields: { customer_name: 'customer', customer_email: 'email', origin_port: 'from', destination_port: 'to', weight_kg: 'kg', incoterm: 'incoterm' } };
let rest: Connection, cw: string, file: string;
const jobBy = (ext: string) => tx(async (t) => (await t.query(`SELECT j.* FROM job j JOIN hub_external_ref r ON r.job_id = j.id WHERE r.external_id = $1`, [ext])).rows[0]);

beforeAll(async () => {
  process.env.TMS_ALLOW_PRIVATE = '1';
  db = await setupDb();
  T = await newTenant(db, 'Hub');
  srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c as Buffer));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      calls.push({ method: req.method ?? '', url: req.url ?? '', body, headers: req.headers });
      if (req.url?.startsWith('/cw')) { res.writeHead(200, { 'content-type': 'application/xml' }); return void res.end(XML); }
      if (req.method === 'GET' && pullMode === 'fail') { res.writeHead(503); return void res.end('maintenance'); }
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ data: RECORDS })); }
      if (mode === 'fail') { res.writeHead(500); return void res.end('boom'); }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: `X-${calls.length}` }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  api = await startApi(testDeps(db));
  const owner = await newUser(db, T, 'owner', { email: `owner.${run}@hub.example` });
  O = await new Client(api.base).signIn(owner.email);
  const id = await tx((t) => saveConnection(t, ME, { name: 'Sandbox REST', adapter: 'rest', settings: { url: `${base}/jobs`, push_url: `${base}/push` }, mapping: { ...restMapping, list: 'data' }, entryDepartment: 'customs' }));
  rest = await tx((t) => getConnection(t, id));
  cw = await tx((t) => saveConnection(t, ME, { name: 'Sandbox CargoWise', adapter: 'cargowise', settings: { url: `${base}/cw`, query_template: '<Query/>' }, mapping: { id: 'Key', list: 'Shipment', fields: { customer_name: 'Client', weight_kg: 'Weight' } } }));
  file = await tx((t) => saveConnection(t, ME, { name: 'Uploaded file', adapter: 'file', mapping: { id: 'Job No', fields: { customer_name: 'Customer', origin_port: 'POL', container_count: 'Boxes' } } }));
});
afterAll(async () => { await api.close(); await new Promise((r) => srv.close(r)); await db.end(); });

describe('inbound: the job record fed by a TMS', () => {
  it('REST: jobs arrive in the connection’s entry department, each field remembers its source, and a second pull makes no duplicates', async () => {
    const r = await tx((t) => pullConnection(t, rest, { env: ctx().env, fetch, now: new Date() }));
    expect(r).toMatchObject({ records: 2, created: 2, conflicts: 0 });
    const j = await jobBy(RECORDS[0]!.ref);
    expect(j).toMatchObject({ customer_name: 'Argus Trading', origin_port: 'Busan', current_department: 'customs', weight_kg: 18000 });
    const src = await tx((t) => fieldSources(t, j.id));
    expect(src.find((s) => s.field === 'weight_kg')).toMatchObject({ source_kind: 'tms', source_ref: rest.id });
    const again = await tx((t) => pullConnection(t, rest, { env: ctx().env, fetch, now: new Date() }));
    expect(again).toMatchObject({ created: 0, updated: 2, conflicts: 0 });
    expect(await tx(async (t) => Number((await t.query(`SELECT count(*) AS n FROM hub_external_ref WHERE connection_id = $1`, [rest.id])).rows[0].n))).toBe(2);
    expect((await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'hub.field_changed' AND entity_id = $1`, [j.id])).rows[0].n))).toBeGreaterThan(3);
  });

  it('CargoWise-style XML: the mapping reads shipment records; without the customer’s message it refuses (not connected)', async () => {
    const c = await tx((t) => getConnection(t, cw));
    const recs = await fetchRecords(c, { env: ctx().env, fetch, now: new Date() });
    expect(previewMapping(recs, c.mapping)).toEqual([{ external_id: RECORDS[0]!.ref, fields: { customer_name: 'Argus Trading', weight_kg: '18000' }, problems: [] }, expect.objectContaining({ external_id: RECORDS[1]!.ref })]);
    const bare = { ...c, settings: { url: c.settings.url } };
    await expect(fetchRecords(bare, { env: ctx().env, fetch, now: new Date() })).rejects.toThrow(/CargoWise needs the XML query message/);
  });

  it('a file: the documented CSV, mapped by the company; the preview shows what a column becomes', async () => {
    const text = 'Job No,Customer,POL,Boxes\nF-1,Gamma Steel,Ningbo,4\nF-2,Delta Tiles,Qingdao,2\n';
    const c = await tx((t) => getConnection(t, file));
    expect(previewMapping(await fetchRecords(c, { env: ctx().env, fetch, now: new Date(), text }), c.mapping)[0]).toMatchObject({ external_id: 'F-1', fields: { customer_name: 'Gamma Steel', container_count: '4' } });
    const r = await tx((t) => pullConnection(t, c, { env: ctx().env, fetch, now: new Date(), text }));
    expect(r).toMatchObject({ created: 2 });
    expect(await jobBy('F-2')).toMatchObject({ customer_name: 'Delta Tiles', origin_port: 'Qingdao', container_count: 2 });
  });
});

describe('when sources disagree', () => {
  it('a document wins the cargo facts: the TMS value is not written, a conflict is raised, nothing is silently overwritten', async () => {
    const j = await jobBy(RECORDS[1]!.ref);
    await tx((t) => applyFieldWrites(t, 'service:docs', j.id, [{ field: 'weight_kg', value: 6400, source: { kind: 'document', ref: 'bl', evidence: { page: 1 } } }]));
    expect((await jobBy(RECORDS[1]!.ref)).weight_kg).toBe(6400); // the document is a higher source than the TMS for cargo facts: it replaced the TMS value by the rule
    const r = await tx((t) => ingestRecords(t, rest, [RECORDS[1]!], new Date()));
    expect(r.conflicts).toBe(1);
    expect((await jobBy(RECORDS[1]!.ref)).weight_kg).toBe(6400);
    const c = (await tx((t) => openConflicts(t, j.id)))[0]!;
    expect(c).toMatchObject({ field: 'weight_kg', current_value: '6400', proposed_value: '6500', current_source: 'document:bl' });
    // the disagreement is a problem on the Tasks screen, with both values and where each came from, until a person settles it
    const row = ((await O.get('/tasks')).body.tasks as Array<{ id: string; title: string; explanation: string; segment: string; source: string }>).find((x) => x.id === `conflict:${c.id}`)!;
    expect(row).toMatchObject({ source: 'finding', segment: 'review', title: 'The sources disagree on weight kg' });
    expect(row.explanation).toContain('document:bl: 6400');
    expect(row.explanation).toMatch(/tms:[^:]+: 6500/); // the proposed value and its source: the TMS connection
    // the same disagreement again does not raise a second conflict
    await tx((t) => ingestRecords(t, rest, [RECORDS[1]!], new Date()));
    expect(await tx((t) => openConflicts(t, j.id))).toHaveLength(1);
    // it has an owner (the job's owner, else an Owner or Manager), a deadline of one working day, and both values for the one-click choice
    const full = ((await O.get('/tasks')).body.tasks as Array<{ id: string; owner: { user_id: string; name: string }; deadline: string | null; since: string; conflict?: { a: { value: string; source: string }; b: { value: string; source: string }; field: string } }>).find((x) => x.id === `conflict:${c.id}`)!;
    expect(full.owner.user_id).toBeTruthy();
    expect(new Date(full.deadline!).getTime()).toBeGreaterThan(new Date(full.since).getTime());
    expect(new Date(full.deadline!).getTime() - new Date(full.since).getTime()).toBeLessThanOrEqual(4 * 86_400_000); // one working day: at most over a weekend and a holiday
    expect(full.conflict).toMatchObject({ field: 'weight_kg', a: { value: '6400', source: 'document:bl' }, b: { value: '6500' } });
    // one click: edit to a value that is not a number is refused; the right value typed is taken as a person's
    expect((await O.post(`/hub/conflicts/${c.id}/resolve`, { take: 'edit', value: 'heavy' })).status).toBe(400);
    expect((await O.post(`/hub/conflicts/${c.id}/resolve`, { take: 'edit', value: '6450' })).status).toBe(200);
    expect(await tx((t) => openConflicts(t, j.id))).toHaveLength(0);
    expect(((await O.get('/tasks')).body.tasks as Array<{ id: string }>).some((x) => x.id === `conflict:${c.id}`)).toBe(false);
    expect((await jobBy(RECORDS[1]!.ref)).weight_kg).toBe(6450);
    expect((await tx((t) => t.query(`SELECT source_kind FROM job_field_source WHERE job_id = $1 AND field = 'weight_kg'`, [j.id]))).rows[0].source_kind).toBe('person');
    // keep A: no reason needed, the choice is recorded
    await tx((t) => ingestRecords(t, rest, [RECORDS[1]!], new Date()));
    const c2 = (await tx((t) => openConflicts(t, j.id)))[0]!;
    expect((await O.post(`/hub/conflicts/${c2.id}/resolve`, { take: 'current' })).status).toBe(200);
    expect((await jobBy(RECORDS[1]!.ref)).weight_kg).toBe(6450);
    expect((await tx((t) => t.query(`SELECT resolution, reason FROM hub_conflict WHERE id = $1`, [c2.id]))).rows[0]).toMatchObject({ resolution: 'kept_current', reason: expect.stringMatching(/^kept /) });
    // keep B: the proposed value is taken, with its source
    await tx((t) => ingestRecords(t, rest, [RECORDS[1]!], new Date()));
    const c3 = (await tx((t) => openConflicts(t, j.id)))[0]!;
    expect((await O.post(`/hub/conflicts/${c3.id}/resolve`, { take: 'proposed' })).status).toBe(200);
    expect((await jobBy(RECORDS[1]!.ref)).weight_kg).toBe(6500);
    void resolveConflict; void WorkflowError; void ME;
  });

  it('the TMS wins commercial fields over MARSA’s own value, by the rule; the Owner can change the rule', async () => {
    const j = await jobBy(RECORDS[0]!.ref);
    await tx((t) => applyFieldWrites(t, 'service:x', j.id, [{ field: 'incoterm', value: 'EXW', source: { kind: 'email' } }]));
    expect((await jobBy(RECORDS[0]!.ref)).incoterm).toBe('FOB'); // an email is the weakest source; the TMS value stays
    await tx((t) => setSourceRule(t, ME, 'commercial', ['person', 'module', 'tms', 'document', 'email']));
    await tx((t) => applyFieldWrites(t, 'service:x', j.id, [{ field: 'incoterm', value: 'CFR', source: { kind: 'module', ref: 'sales' } }]));
    expect((await jobBy(RECORDS[0]!.ref)).incoterm).toBe('CFR'); // now MARSA's module outranks the TMS
    await tx((t) => setSourceRule(t, ME, 'commercial', ['person', 'tms', 'module', 'document', 'email']));
  });
});

describe('outbound: what MARSA writes to the TMS', () => {
  it('needs a person’s approval through the gate; money and customs fields can never be let go on their own', async () => {
    await expect(tx((t) => saveConnection(t, ME, { id: rest.id, name: rest.name, adapter: 'rest', autoApprove: ['charges'] }))).rejects.toThrow(/always needs a person/);
    await expect(tx((t) => saveConnection(t, ME, { id: rest.id, name: rest.name, adapter: 'rest', autoApprove: ['customs'] }))).rejects.toThrow(/always needs a person/);
    const j = await jobBy(RECORDS[0]!.ref);
    const q = await tx((t) => queueOutbound(t, { connectionId: rest.id, jobId: j.id, group: 'status', payload: { status: 'documents_in_order' } }));
    expect(q).toMatchObject({ queued: expect.any(String), auto: false });
    expect(await tx((t) => sendAutomatic(t, ctx()))).toBe(0); // the Owner has not let status go on its own
    const sent = calls.filter((c) => c.method === 'POST').length;
    const id = (q as { queued: string }).queued;
    expect(await tx((t) => approveAndPush(t, ME, id, ctx()))).toEqual({ status: 'sent' });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(sent + 1);
    const posted = JSON.parse(calls.filter((c) => c.method === 'POST').at(-1)!.body);
    expect(posted).toEqual({ group: 'status', job: { reference: j.reference }, fields: { status: 'documents_in_order' } });
    expect(await tx((t) => approveAndPush(t, ME, id, ctx()))).toEqual({ status: 'sent' }); // idempotent
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(sent + 1);
    expect((await queueOutbound2(j.id, 'status', { status: 'documents_in_order' }))).toEqual({ skipped: 'already' });
  });

  it('the Owner can let the status group go on its own, and only that', async () => {
    await tx((t) => saveConnection(t, ME, { id: rest.id, name: rest.name, adapter: 'rest', settings: rest.settings, mapping: rest.mapping, autoApprove: ['status'], entryDepartment: 'customs' }));
    const j = await jobBy(RECORDS[0]!.ref);
    const q = await queueOutbound2(j.id, 'status', { status: 'in_transit' });
    expect(q).toMatchObject({ auto: true });
    expect(await tx((t) => sendAutomatic(t, ctx()))).toBe(1);
    const c = await queueOutbound2(j.id, 'charges', { duty_paid: 120 });
    expect(c).toMatchObject({ auto: false });
    expect(await tx((t) => sendAutomatic(t, ctx()))).toBe(0);
    await tx((t) => saveConnection(t, ME, { id: rest.id, name: rest.name, adapter: 'rest', settings: rest.settings, mapping: rest.mapping, autoApprove: [], entryDepartment: 'customs' }));
  });

  it('a value that came from the TMS is never sent back unchanged; a changed one is', async () => {
    const j = await jobBy(RECORDS[0]!.ref);
    expect(await queueOutbound2(j.id, 'booking', { customer_name: 'Argus Trading', origin_port: 'Busan' })).toEqual({ skipped: 'nothing_new' });
    await tx((t) => applyFieldWrites(t, ME, j.id, [{ field: 'origin_port', value: 'Incheon', source: { kind: 'person' } }]));
    const q = await queueOutbound2(j.id, 'booking', { customer_name: 'Argus Trading', origin_port: 'Incheon' });
    expect(q).toMatchObject({ queued: expect.any(String) });
    const ob = (await tx((t) => outboundView(t, 'pending_approval'))).find((o) => o.id === (q as { queued: string }).queued)!;
    expect(ob.payload).toEqual({ origin_port: 'Incheon' }); // only what the TMS does not already have
  });

  it('a failing endpoint is tried three times, then gives up: it shows in Tasks > Errors with Retry, and Retry sends once the endpoint is back', async () => {
    mode = 'fail';
    const j = await jobBy(RECORDS[0]!.ref);
    const q = (await queueOutbound2(j.id, 'transport', { delivery_date: '2026-12-01' })) as { queued: string };
    const before = calls.length;
    const r = await tx((t) => approveAndPush(t, ME, q.queued, ctx()));
    expect(r).toMatchObject({ status: 'dead', error: expect.stringMatching(/500/) });
    expect(calls.length - before).toBe(3);
    const errors = ((await O.get('/tasks')).body.tasks as Array<{ id: string; segment: string; failure?: { retry: { path: string } | null } }>).filter((i) => i.segment === 'errors' && i.id.startsWith('failure:hub:'));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]!.failure!.retry!.path).toMatch(/^\/hub\/outbound\/.+\/retry$/);
    mode = 'ok';
    const retried = await O.post(errors[0]!.failure!.retry!.path);
    expect(retried.body).toMatchObject({ status: 'sent' });
    expect(await tx((t) => outboundView(t, 'dead'))).toHaveLength(0);
  });

  it('every sync is audit-logged, in both directions, with the fields and the source', async () => {
    const a = await tx(async (t) => (await t.query(`SELECT action FROM audit_entry WHERE action LIKE 'hub.%' GROUP BY action`)).rows.map((r) => r.action as string));
    expect(a).toEqual(expect.arrayContaining(['hub.sync_in', 'hub.field_changed', 'hub.conflict_raised', 'hub.conflict_resolved', 'hub.outbound_queued', 'hub.sync_out', 'hub.sync_out_failed']));
    const log = await tx(async (t) => (await t.query(`SELECT direction, result FROM hub_sync_log`)).rows);
    expect(log.some((l) => l.direction === 'in') && log.some((l) => l.direction === 'out')).toBe(true);
  });
});

describe('modules: a module that is off sends nothing, inbound keeps flowing', () => {
  it('without Operations and Documentation its groups are not queued; the TMS can still feed the job record; back on, they are', async () => {
    await tx((t) => t.query(`UPDATE tenant_entitlement SET enabled = false WHERE module = 'ops_docs'`));
    const j = await jobBy(RECORDS[0]!.ref);
    expect(await queueOutbound2(j.id, 'status', { status: 'arrived' })).toEqual({ skipped: 'module_off' });
    const r = await tx((t) => pullConnection(t, rest, { env: ctx().env, fetch, now: new Date() }));
    expect(r).toMatchObject({ records: 2 });
    expect(await tx(async (t) => (await listConnections(t)).find((c) => c.id === rest.id)!.status)).toBe('connected');
    await tx((t) => t.query(`UPDATE tenant_entitlement SET enabled = true WHERE module = 'ops_docs'`));
    expect(await queueOutbound2(j.id, 'status', { status: 'arrived' })).toMatchObject({ queued: expect.any(String) });
  });
  void retryOutbound;
});

describe('what goes wrong is visible: a failed pull is an error with its reason and a Retry', () => {
  it('Tasks > Errors says why the pull failed and offers Retry; Retry that works clears it', async () => {
    pullMode = 'fail';
    const r = await tx((t) => pullConnection(t, rest, { env: ctx().env, fetch, now: new Date() }));
    expect(r).toHaveProperty('error');
    const failed = ((await O.get('/tasks')).body.tasks as Array<{ id: string; title: string; segment: string; failure: { reason: string; retry: { method: string; path: string } | null } }>).find((x) => x.id === `failure:pull:${rest.id}`)!;
    expect(failed).toMatchObject({ segment: 'errors', title: 'Pulling from Sandbox REST failed' });
    expect(failed.failure.reason).toMatch(/503|maintenance|answered/i);
    expect(failed.failure.retry).toEqual({ method: 'POST', path: `/hub/connections/${rest.id}/refresh` });
    expect((await O.post(failed.failure.retry!.path, {})).status).toBe(200); // it fails again: still there
    expect(((await O.get('/tasks')).body.tasks as Array<{ id: string }>).some((x) => x.id === `failure:pull:${rest.id}`)).toBe(true);
    pullMode = 'ok';
    const ok = await O.post(failed.failure.retry!.path, {});
    expect(ok.status).toBe(200);
    expect(((await O.get('/tasks')).body.tasks as Array<{ id: string }>).some((x) => x.id === `failure:pull:${rest.id}`)).toBe(false);
  });
  it('a file connection that failed has no Retry (it waits for a file)', async () => {
    await tx((t) => t.query(`UPDATE hub_connection SET status = 'error', last_error = 'The file had no rows.' WHERE id = $1`, [file]));
    const row = ((await O.get('/tasks')).body.tasks as Array<{ id: string; failure: { retry: unknown } }>).find((x) => x.id === `failure:pull:${file}`)!;
    expect(row.failure.retry).toBeNull();
    await tx((t) => t.query(`UPDATE hub_connection SET status = 'connected', last_error = NULL WHERE id = $1`, [file]));
  });
});

const queueOutbound2 = (jobId: string, group: 'booking' | 'status' | 'customs' | 'transport' | 'charges' | 'quote', payload: Record<string, unknown>) => tx((t) => queueOutbound(t, { connectionId: rest.id, jobId, group, payload }));
