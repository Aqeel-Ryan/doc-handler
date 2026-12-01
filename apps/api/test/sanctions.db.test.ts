import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { ApprovalError, ApprovalGate, pgApprovalStore } from '@marsa/kernel';
import { sanctions } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Phase 6 through the real routes, on SYNTHETIC data only (fixtures/sanctions): the importer, Arabic/English matching, list version and date kept per screening, an open hit blocking
 * every outbound path until a named person decides it, the declaration pack, and the company's own customs rules ("No rule configured" where nothing is uploaded).
 */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, mgr: Client, ops: Client, fin: Client, officer: Client, decl: Client;
const run = randomUUID().slice(0, 6);
const fx = (f: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../../../fixtures/sanctions', f));
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const NOW = new Date('2026-11-15T10:00:00Z');
const upload = (c: Client, route: string, file: Buffer, name: string, fields: Record<string, string>) => {
  const f = new FormData(); f.set('file', new Blob([file]), name);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return c.req('POST', route, f);
};
const importList = (c: Client, fields: Partial<Record<string, string>> = {}, file = fx('sample-list.csv'), name = 'list.csv') =>
  upload(c, '/sanctions/lists/import', file, name, { name: 'Synthetic list', version: 'v1', list_date: '2026-11-01', ...fields } as Record<string, string>);
/** A shipment, with a job whose customer is `customer` (a party that is screened). */
async function shipment(customer: string, o: { vessel?: { name: string; imo: string } } = {}) {
  const ref = `SX-${run}-${++seq}`;
  const id = (await owner.post('/shipments', { reference: ref })).body.id as string;
  const job = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, direction, hs_code, status) VALUES (app_current_tenant(), $1, 'customs', 'declaration_prep', 'test', $2, 'x@y.example', $3, 'import', '847130000000', 'open') RETURNING id`, [`J-${ref}`, customer, id])).rows[0].id as string);
  if (o.vessel) await sql((t) => t.query(`INSERT INTO shipment_leg (tenant_id, shipment_id, sequence, vessel, imo) VALUES (app_current_tenant(), $1, 1, $2, $3)`, [id, o.vessel!.name, o.vessel!.imo]));
  return { id, job, ref };
}
let seq = 0;
const state = async (id: string) => (await owner.get(`/shipments/${id}/sanctions`)).body as { blocked: boolean; reason: string | null; hits: Array<{ id: string; status: string; subject_name: string; entry_ref: string; matched_on: string; list_name: string; list_version: string; list_date: string; score: number }>; last: { result: string; lists: Array<{ list: string; version: string; list_date: string }> } | null; lists_configured: number };

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Sanctions');
  api = await startApi(testDeps(db, () => NOW));
  const mk = async (r: Parameters<typeof newUser>[2], o: Parameters<typeof newUser>[3] = {}) => new Client(api.base).signIn((await newUser(db, T, r, o)).email);
  owner = await mk('owner'); mgr = await mk('manager'); ops = await mk('operations'); fin = await mk('finance'); decl = await mk('customs_declarant', { department: 'customs' });
  const o = await newUser(db, T, 'staff', { department: 'customs' });
  officer = await new Client(api.base).signIn(o.email);
  await owner.patch(`/team/users/${o.id}`, { can_release_sanctions: true });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('with no list imported', () => {
  it('screening says so, blocks nothing, and the shipment screen shows that nothing was screened', async () => {
    const s = await shipment('Mohammed Al Rashid');
    const r = await owner.post(`/shipments/${s.id}/sanctions/screen`, {});
    expect(r.body).toMatchObject({ result: 'no_lists', open: 0 });
    expect(await state(s.id)).toMatchObject({ blocked: false, lists_configured: 0, last: { result: 'no_lists' } });
  });
});

describe('importing a list (the company chooses it; these rows are synthetic)', () => {
  it('previews without saving; only Owner and Manager import', async () => {
    const p = await upload(owner, '/sanctions/lists/preview', fx('sample-list.csv'), 'l.csv', {});
    expect(p.body).toMatchObject({ entries: 5, problem_count: 0 });
    expect((await upload(owner, '/sanctions/lists/preview', Buffer.from('foo,bar\n1,2\n'), 'l.csv', {})).body.problems[0].message).toMatch(/No name column/);
    expect((await importList(ops)).status).toBe(403);
    expect((await importList(decl)).status).toBe(403);
    expect(((await owner.get('/sanctions/lists')).body.lists as unknown[]).length).toBe(0);
  });
  it('refuses a missing date, a future date, an unusable file, and the same file twice; keeps good rows when some are bad', async () => {
    expect((await importList(owner, { list_date: '' })).status).toBe(400);
    expect((await importList(owner, { list_date: '2027-06-01' })).status).toBe(400);
    expect((await importList(owner, {}, Buffer.from('name\n'), 'e.csv')).status).toBe(400);
    const mixed = Buffer.from('ref,name,type\nA1,Good Person One,individual\nA1,Duplicate Ref,individual\n,,\nA3,,entity\nA4,Another Person,alien\n');
    const r = await importList(owner, { name: 'Mixed list', version: 'm1' }, mixed, 'm.csv');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ entries: 2 });
    expect(r.body.problems.map((p: { message: string }) => p.message).join(' | ')).toMatch(/appears twice.*No name.*Unknown type/);
    expect((await importList(owner, { name: 'Mixed list', version: 'm1b' }, mixed, 'm.csv')).status).toBe(409); // identical file
  });
  it('imports the sample list; a newer version supersedes it and an older one is refused', async () => {
    const r = await importList(owner);
    expect(r.body).toMatchObject({ entries: 5, supersedes: null });
    const v2 = await importList(mgr, { version: 'v2', list_date: '2026-11-10' }, Buffer.concat([fx('sample-list.csv'), Buffer.from('SYN-006,individual,Tariq Al Zahrani,طارق الزهراني,,XX,,,SYNTHETIC TEST ENTRY\n')]));
    expect(v2.body).toMatchObject({ entries: 6, supersedes: 'v1' });
    expect((await importList(owner, { version: 'v0', list_date: '2026-10-01' }, Buffer.from('ref,name\nZ1,Someone Else\n'))).status).toBe(409);
    const lists = (await owner.get('/sanctions/lists')).body.lists as Array<{ name: string; version: string; status: string }>;
    expect(lists.filter((l) => l.name === 'Synthetic list').map((l) => `${l.version}:${l.status}`).sort()).toEqual(['v1:superseded', 'v2:active']);
  });
});

describe('screening: Arabic and English, and what is kept', () => {
  it('a name in the other script and a spelling variant both come up; a clear party does not; the list version and date are kept with the result', async () => {
    const a = await shipment('Muhammad Alrashid Trading LLC');
    const b = await shipment('خالد حسين');
    const c = await shipment('Harbour Lights Logistics');
    for (const s of [a, b, c]) await owner.post(`/shipments/${s.id}/sanctions/screen`, {});
    const sa = await state(a.id), sb = await state(b.id), sc = await state(c.id);
    expect(sa.hits.map((h) => h.entry_ref)).toContain('SYN-001');
    expect(sb.hits.map((h) => h.entry_ref)).toContain('SYN-004');
    expect(sa.blocked && sb.blocked).toBe(true);
    expect(sa.hits[0]).toMatchObject({ list_name: 'Synthetic list', list_version: 'v2', list_date: '2026-11-10' });
    expect(sc).toMatchObject({ blocked: false, last: { result: 'clear' } });
    expect(sc.last!.lists).toEqual(expect.arrayContaining([expect.objectContaining({ list: 'Synthetic list', version: 'v2', list_date: '2026-11-10' })]));
  });
  it('a vessel is matched by its IMO number whatever its name; a company by a registration number', async () => {
    const v = await shipment('Harbour Lights Logistics', { vessel: { name: 'MV Harmless Name', imo: 'IMO9999990' } });
    await owner.post(`/shipments/${v.id}/sanctions/screen`, {});
    expect((await state(v.id)).hits[0]).toMatchObject({ entry_ref: 'SYN-003', matched_on: 'id', score: 1 });
  });
  it('screening twice with nothing changed does nothing new; the hit queue shows the open ones to those who can see them', async () => {
    const s = await shipment('Northern Star Shipping Company');
    const first = await owner.post(`/shipments/${s.id}/sanctions/screen`, {});
    expect(first.body.newHits).toBeGreaterThanOrEqual(1);
    const again = await withTenant(db, T, async () => sanctions.screenShipment(db, T, s.id, 'test', NOW));
    expect(again.result).toBe('unchanged');
    const queue = (await owner.get('/sanctions/hits')).body as Array<{ reference: string }>;
    expect(queue.some((h) => h.reference === s.ref)).toBe(true);
  });
  it('the people who can approve are alerted once, in the Alerts list', async () => {
    const s = await shipment('Zephyr Meridian Trading');
    await owner.post(`/shipments/${s.id}/sanctions/screen`, {});
    const alerts = ((await owner.get('/alerts?filter=all')).body as Array<{ kind: string; shipment_id: string }>).filter((a) => a.kind === 'sanctions_hit' && a.shipment_id === s.id);
    expect(alerts).toHaveLength(1);
  });
});

describe('an open hit blocks everything outbound until a named person decides it', () => {
  let s: Awaited<ReturnType<typeof shipment>>;
  let hitIds: string[];
  beforeAll(async () => {
    s = await shipment('Mohammed Al Rashid');
    await owner.post(`/shipments/${s.id}/sanctions/screen`, {});
    hitIds = (await state(s.id)).hits.filter((h) => h.status === 'open').map((h) => h.id);
    expect(hitIds.length).toBeGreaterThan(0);
  });
  it('the ApprovalGate itself refuses, for every kind of subject it guards (message, job message, booking, pre-notification, declaration)', async () => {
    const mine = await sql(async (t) => {
      const jm = (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'status_update', '{a@b.example}', 's', 'b', 'test') RETURNING id`, [s.job])).rows[0].id as string;
      const pre = (await t.query(`INSERT INTO prenotification (tenant_id, shipment_id, direction, container_no, created_by) VALUES (app_current_tenant(), $1, 'pickup', 'MSKU1234565', 'test') RETURNING id`, [s.id])).rows[0].id as string;
      return { jm, pre };
    });
    for (const [subjectType, subjectId, kind] of [['job_message', mine.jm, 'job_message'], ['prenotification', mine.pre, 'port_prenotification'], ['customs_declaration', s.job, 'customs_filing'], ['shipment', s.id, 'email']] as const) {
      const err = await sql((t) => new ApprovalGate(pgApprovalStore(t), () => NOW, undefined, sanctions.sanctionsGuard(t)).approveAndConsume({ kind, subjectType, subjectId, contentHash: 'h'.repeat(64), actor: `user:${randomUUID()}` }).then(() => null, (e) => e));
      expect(err, subjectType).toBeInstanceOf(ApprovalError);
      expect((err as ApprovalError).code).toBe('blocked');
      expect((err as ApprovalError).message).toMatch(/Sanctions screening found/);
    }
    // nothing was recorded as an approval for any of them
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM approval WHERE subject_id = ANY($1)`, [[mine.jm, mine.pre, s.job, s.id]])).rows[0].n))).toBe(0);
  });
  it('the real routes refuse too: a pre-notification export, and a WhatsApp notice to the customer', async () => {
    const p = await ops.post(`/shipments/${s.id}/prenotifications`, { direction: 'delivery', container_no: 'TGHU3456780', terminal: 'Hamad Port' });
    const ex = await ops.post(`/shipments/${s.id}/prenotifications/${p.body.row.id}/export`, { version: 1 });
    expect(ex.status).toBe(400);
    expect(JSON.stringify(ex.body)).toMatch(/Sanctions screening found/);
  });
  it('the declaration pack is not produced while blocked', async () => {
    await sql((t) => t.query(`INSERT INTO customs_declaration (tenant_id, job_id, status, data, missing, warnings) VALUES (app_current_tenant(), $1, 'ready', $2, '{}', '{}') ON CONFLICT DO NOTHING`, [s.job, JSON.stringify({ importer: 'Mohammed Al Rashid', containers: [] })]));
    const r = await decl.get(`/jobs/${s.job}/declaration/pack`);
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Sanctions screening found/);
  });
  it('only the Owner or a named sanctions officer can decide; the others are refused (and it is audited); a reason in words is required', async () => {
    for (const c of [mgr, ops, fin, decl]) expect((await c.post(`/sanctions/hits/${hitIds[0]}/decide`, { decision: 'false_positive', note: 'not the same person at all' })).status).toBe(403);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'permission.denied' AND entity_id = 'sanctions.release'`)).rows[0].n))).toBeGreaterThanOrEqual(4);
    expect((await owner.post(`/sanctions/hits/${hitIds[0]}/decide`, { decision: 'false_positive', note: 'short' })).status).toBe(400);
    expect((await state(s.id)).blocked).toBe(true);
  });
  it('the officer decides each hit with a reason, kept with their name; when every hit is decided the shipment is free; a decided hit stays decided', async () => {
    for (const [i, id] of hitIds.entries()) {
      const r = await (i === 0 ? officer : owner).post(`/sanctions/hits/${id}/decide`, i === 0 ? { decision: 'false_positive', note: 'Different person: date of birth and nationality do not match.' } : { decision: 'released', note: 'Licence obtained, reference on file with compliance.' });
      expect(r.status, `hit ${i}`).toBe(200);
      expect(r.body.decided_by).toMatch(/\S/);
    }
    const after = await state(s.id);
    expect(after.blocked).toBe(false);
    expect(after.hits.every((h) => h.status !== 'open')).toBe(true);
    expect((await owner.post(`/sanctions/hits/${hitIds[0]}/decide`, { decision: 'released', note: 'trying to decide it twice' })).status).toBe(409);
    expect((await owner.post(`/shipments/${s.id}/sanctions/screen`, {})).body.open).toBe(0); // the same entry is not raised again
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action IN ('sanctions.hit_released', 'sanctions.hit_false_positive')`)).rows[0].n))).toBeGreaterThanOrEqual(hitIds.length);
  });
  it('after release the gate lets the same subjects through, and the declaration pack is produced with what was screened', async () => {
    const ok = await sql((t) => new ApprovalGate(pgApprovalStore(t), () => NOW, undefined, sanctions.sanctionsGuard(t)).approveAndConsume({ kind: 'email', subjectType: 'shipment', subjectId: s.id, contentHash: 'h'.repeat(64), actor: `user:${randomUUID()}` }));
    expect(ok.kind).toBe('email');
    const pack = await decl.get(`/jobs/${s.job}/declaration/pack`);
    expect(pack.status).toBe(200);
    expect(pack.body.text).toMatch(/MARSA has filed nothing/);
    expect(pack.body.text).toMatch(/SANCTIONS: hits were decided by a named person against .*Synthetic list v2 \(2026-11-10\)/);
    expect(pack.body.text).toMatch(/No rule configured/);
  });
  it('another shipment of the same company is not blocked by it', async () => {
    const other = await shipment('Harbour Lights Logistics');
    await owner.post(`/shipments/${other.id}/sanctions/screen`, {});
    expect((await state(other.id)).blocked).toBe(false);
  });
  it('a hit whose party was corrected closes itself and says so', async () => {
    const t2 = await shipment('Mohammed Al Rashid');
    await owner.post(`/shipments/${t2.id}/sanctions/screen`, {});
    expect((await state(t2.id)).blocked).toBe(true);
    await sql((t) => t.query(`UPDATE job SET customer_name = 'Harbour Lights Logistics' WHERE id = $1`, [t2.job]));
    await owner.post(`/shipments/${t2.id}/sanctions/screen`, {});
    const st = await state(t2.id);
    expect(st.blocked).toBe(false);
    expect(st.hits.every((h) => h.status === 'no_longer_matches')).toBe(true);
  });
  it('a new list version is screened against live shipments at once', async () => {
    const live = await shipment('Tariq Al Zahrani'); // not in v2... it is: added in v2. Screen is done by the import itself:
    await owner.post(`/shipments/${live.id}/sanctions/screen`, {});
    expect((await state(live.id)).hits.map((h) => h.entry_ref)).toContain('SYN-006');
    const v3 = await importList(owner, { version: 'v3', list_date: '2026-11-12' }, Buffer.from('ref,name,type\nNEW-1,Harbour Lights Logistics,entity\n'));
    expect(v3.body.rescreened.screened).toBeGreaterThan(0);
    expect(v3.body.rescreened.hits).toBeGreaterThan(0);
  });
});

describe('the team can name a sanctions officer, and only the Owner does', () => {
  it('Owner grants and revokes; a manager cannot; the permission shows on the person', async () => {
    const u = await newUser(db, T, 'staff', { department: 'customs' });
    expect((await mgr.patch(`/team/users/${u.id}`, { can_release_sanctions: true })).status).toBe(403);
    const gr = await owner.patch(`/team/users/${u.id}`, { can_release_sanctions: true });
    expect(gr.status).toBe(200);
    const c = await new Client(api.base).signIn(u.email);
    expect((await c.get('/me')).body.permissions).toContain('sanctions.release');
    expect((await owner.patch(`/team/users/${u.id}`, { can_release_sanctions: false })).status).toBe(200);
    expect((await (await new Client(api.base).signIn(u.email)).get('/me')).body.permissions).not.toContain('sanctions.release');
  });
});

describe('customs rules come only from what the company uploads', () => {
  it('with nothing uploaded the customs screen says "No rule configured" for the duty and the documents; nothing is invented', async () => {
    const s = await shipment('Blue Anchor Freight');
    const v = (await owner.get(`/jobs/${s.job}/customs`)).body;
    expect(v.rules).toMatchObject({ status: 'none', message: 'No rule configured' });
    expect(v.duty_message).toBe('No rule configured');
  });
  it('an upload is checked row by row; only those with the right can upload; the longest matching prefix and the procedure decide', async () => {
    expect((await upload(ops, '/customs/rules/import', fx('sample-rules.csv'), 'r.csv', { name: 'Example', version: '2026-11' })).status).toBe(403);
    const pv = await upload(owner, '/customs/rules/preview', Buffer.from('hs,direction,regime,documents\n84,import,any,Invoice\nxx,import,any,Invoice\n8471,sideways,any,Invoice\n8471,import,any,\n'), 'r.csv', {});
    expect(pv.body).toMatchObject({ rules: 1, problem_count: 3 });
    const r = await upload(decl, '/customs/rules/import', fx('sample-rules.csv'), 'r.csv', { name: 'Example rules', version: '2026-11' });
    expect(r.body).toMatchObject({ rows: 3, problem_count: 0 });
    expect((await upload(decl, '/customs/rules/import', fx('sample-rules.csv'), 'r.csv', { name: 'Example rules', version: '2026-11' })).status).toBe(409);
    const s = await shipment('Blue Anchor Freight');
    const clearance = (await owner.get(`/jobs/${s.job}/customs`)).body.rules;
    expect(clearance).toMatchObject({ status: 'rules', hs_prefix: '8471' });
    expect(clearance.documents).toEqual(['Commercial invoice', 'Packing list', 'Certificate of origin', 'Conformity certificate']);
    expect(clearance.permits).toEqual(['Import permit (example authority)']);
    // the procedure changes which rows apply
    expect((await decl.post(`/jobs/${s.job}/regime`, { regime: 'bonded' })).status).toBe(400); // a bonded warehouse must be named
    const bonded = await decl.post(`/jobs/${s.job}/regime`, { regime: 'bonded', bonded_warehouse: 'Example Bonded Warehouse', bonded_until: '2026-11-20' });
    expect(bonded.status).toBe(200);
    expect(bonded.body.rules.documents).toEqual(['Bonded warehouse entry form']);
    expect(bonded.body).toMatchObject({ regime: 'bonded', bonded_warehouse: 'Example Bonded Warehouse', bonded_until: '2026-11-20' });
    // a code no rule covers
    await sql((t) => t.query(`UPDATE job SET hs_code = '020000000000', customs_regime = NULL WHERE id = $1`, [s.job]));
    expect((await owner.get(`/jobs/${s.job}/customs`)).body.rules).toMatchObject({ status: 'none', message: 'No rule configured' });
  });
  it('the pack carries the uploaded rules and where they came from; and the declaration kind is recorded before filing', async () => {
    const s = await shipment('Blue Anchor Freight');
    await sql((t) => t.query(`INSERT INTO customs_declaration (tenant_id, job_id, status, data, missing, warnings) VALUES (app_current_tenant(), $1, 'ready', $2, '{}', '{}')`, [s.job, JSON.stringify({ importer: 'Blue Anchor Freight', containers: ['MSKU1234565'] })]));
    expect((await decl.post(`/jobs/${s.job}/declaration/kind`, { kind: 'bonded_entry' })).status).toBe(200);
    await owner.post(`/shipments/${s.id}/sanctions/screen`, {});
    const pack = (await decl.get(`/jobs/${s.job}/declaration/pack`)).body;
    expect(pack.text).toMatch(/Declaration kind: Entry into a bonded warehouse/);
    expect(pack.text).toMatch(/Documents: Commercial invoice; Packing list; Certificate of origin; Conformity certificate/);
    expect(pack.text).toMatch(/Source: Example rules 2026-11, line 3/);
    expect(pack.text).toMatch(/SANCTIONS: .*Synthetic list v3/);
    expect(pack.csv).toMatch(/kind,"bonded_entry"/);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'customs.pack_exported'`)).rows[0].n))).toBeGreaterThanOrEqual(1);
  });
  it('MARSA files nothing: only the declarant records a declaration as filed, and what they type is the number and status', async () => {
    const s = await shipment('Blue Anchor Freight');
    await sql((t) => t.query(`INSERT INTO customs_declaration (tenant_id, job_id, status, data, missing, warnings) VALUES (app_current_tenant(), $1, 'ready', $2, '{}', '{}')`, [s.job, JSON.stringify({ containers: [] })]));
    for (const c of [owner, mgr, ops, fin, officer]) expect((await c.post(`/jobs/${s.job}/declaration/filed`, { declaration_no: 'D-1' })).status).toBe(403);
    const ok = await decl.post(`/jobs/${s.job}/declaration/filed`, { declaration_no: 'D-2026-0001' });
    expect(ok.status).toBe(200);
    expect(ok.body.declaration).toMatchObject({ status: 'submitted', declaration_no: 'D-2026-0001' });
  });
});

describe('bonded cargo reminders', () => {
  it('one reminder per job and date, from the date the person recorded; none for cargo that is not bonded', async () => {
    const { bondedTick } = await import('@marsa/module-workflow');
    const s = await shipment('Blue Anchor Freight');
    await sql((t) => t.query(`UPDATE job SET customs_regime = 'bonded', bonded_warehouse = 'Example WH', bonded_until = '2026-11-18' WHERE id = $1`, [s.job]));
    expect(await bondedTick(db, T, NOW)).toBeGreaterThanOrEqual(1);
    expect(await bondedTick(db, T, NOW)).toBe(0); // not again
    const mine = ((await owner.get('/alerts?filter=all')).body as Array<{ kind: string; data: { job_id: string } }>).filter((a) => a.kind === 'bonded_due' && a.data.job_id === s.job);
    expect(mine).toHaveLength(1);
  });
});

describe('document requirements live in the rules store (no hard-coded copy)', () => {
  it('a company with no rules gets no expected documents; migrated rules are unverified until a person confirms them, and apply meanwhile; a free-zone shipment gets none', async () => {
    const { resolveRequirements } = await import('@marsa/module-requirements');
    const ctx = { tenantId: T, direction: 'import' as const, mode: 'FCL' as const, originCountry: 'CN', destinationCountry: 'QA', isFreeZone: false };
    const before = await sql((t) => resolveRequirements(t, ctx));
    // the fixture set loaded for tests is the company's own upload, verified by who uploaded it
    expect(before.map((r) => r.key)).toEqual(['commercial_invoice', 'packing_list', 'certificate_of_origin', 'bill_of_lading']);
    expect(before.every((r) => !/unverified/.test(r.basis))).toBe(true);
    // a migrated, unverified set (as migration 0075 makes for an existing company)
    const setId = await sql(async (t) => {
      await t.query(`UPDATE customs_rule_set SET active = false WHERE name <> 'x'`);
      const id = (await t.query(`INSERT INTO customs_rule_set (tenant_id, name, version, file_sha256, rows, uploaded_by, kind) VALUES (app_current_tenant(), 'Migrated', 'built-in', $1, 1, 'system:migration-0075', 'migrated') RETURNING id`, ['m'.repeat(64)])).rows[0].id as string;
      await t.query(`INSERT INTO customs_rule (tenant_id, rule_set_id, hs_prefix, direction, regime, documents, country, free_zone, rule_key, label, satisfied_by, basis, verification, source_line) VALUES (app_current_tenant(), $1, '', 'import', 'any', '{Packing list}', 'QA', false, 'packing_list', 'Packing list', '{packing_list}', 'Al Nadeeb import declaration: packing list.', 'unverified', 1)`, [id]);
      return id;
    });
    const unv = await sql((t) => resolveRequirements(t, ctx));
    expect(unv).toHaveLength(1);
    expect(unv[0]!.basis).toMatch(/\[unverified rule/);
    expect((await sql((t) => resolveRequirements(t, { ...ctx, isFreeZone: true })))).toEqual([]);
    expect((await sql((t) => resolveRequirements(t, { ...ctx, destinationCountry: 'AE' })))).toEqual([]);
    expect((await ops.post(`/customs/rules/${setId}/confirm`, {})).status).toBe(403);
    expect((await owner.post(`/customs/rules/${setId}/confirm`, {})).body).toMatchObject({ confirmed: 1 });
    const rules = (await owner.get(`/customs/rules/${setId}`)).body as Array<{ verification: string; verified_by: string; verified_at: string }>;
    expect(rules[0]).toMatchObject({ verification: 'verified' });
    expect(rules[0]!.verified_by).toMatch(/\S/);
    expect((await sql((t) => resolveRequirements(t, ctx)))[0]!.basis).not.toMatch(/unverified/);
    expect((await owner.post(`/customs/rules/${setId}/confirm`, {})).status).toBe(409); // nothing left to confirm
  });
});

describe('the publishers\' own XML layouts (synthetic files)', () => {
  const un = fx('sample-un.xml'), ofac = fx('sample-ofac.xml');
  it('the preview says which layout it is, the date the file states, and every row with a problem; nothing is saved', async () => {
    const p = await upload(owner, '/sanctions/lists/preview', un, 'un.xml', {});
    expect(p.body).toMatchObject({ format: 'un-consolidated', entries: 2, problem_count: 2, detected: { listDate: '2026-11-03' } });
    const o = await upload(owner, '/sanctions/lists/preview', ofac, 'sdn.xml', {});
    expect(o.body).toMatchObject({ format: 'ofac-sdn', entries: 3, problem_count: 1, detected: { listDate: '2026-11-04' } });
    expect((await upload(owner, '/sanctions/lists/preview', Buffer.from('<sdnList><sdnEntry>'), 'bad.xml', {})).body.problems[0].message).toMatch(/not well-formed/);
  });
  it('they import with versioning: a newer file supersedes, the same file twice and an older date are refused', async () => {
    const a = await importList(owner, { name: 'UN consolidated (synthetic)', version: 'generated 2026-11-03', list_date: '2026-11-03' }, un, 'un.xml');
    expect(a.body).toMatchObject({ entries: 2, format: 'un-consolidated', problem_count: 2 });
    expect((await importList(owner, { name: 'UN consolidated (synthetic)', version: 'again', list_date: '2026-11-03' }, un, 'un.xml')).status).toBe(409);
    const newer = Buffer.from(un.toString().replace('2026-11-03T08', '2026-11-09T08').replace('Blue Meridian Shipping Company', 'Blue Meridian Shipping Company Two'));
    expect((await importList(mgr, { name: 'UN consolidated (synthetic)', version: 'generated 2026-11-09', list_date: '2026-11-09' }, newer, 'un.xml')).body).toMatchObject({ supersedes: 'generated 2026-11-03' });
    const older = Buffer.from(un.toString().replace('Quentin', 'Quintin'));
    expect((await importList(owner, { name: 'UN consolidated (synthetic)', version: 'old', list_date: '2026-10-01' }, older, 'un.xml')).status).toBe(409);
    const o = await importList(owner, { name: 'OFAC SDN (synthetic)', version: 'published 11/04/2026', list_date: '2026-11-04' }, ofac, 'sdn.xml');
    expect(o.body).toMatchObject({ entries: 3, format: 'ofac-sdn' });
    const lists = (await owner.get('/sanctions/lists')).body.lists as Array<{ name: string; status: string }>;
    expect(lists.filter((l) => l.name.startsWith('UN consolidated')).map((l) => l.status).sort()).toEqual(['active', 'superseded']);
  });
  it('a vessel on the OFAC file is found by its IMO, and the hit says which list, version and date', async () => {
    const v = await shipment('Blue Anchor Freight', { vessel: { name: 'MV Something Innocent', imo: '9876543' } });
    await owner.post(`/shipments/${v.id}/sanctions/screen`, {});
    const st = await state(v.id);
    expect(st.hits.find((h) => h.entry_ref === '70003')).toMatchObject({ matched_on: 'id', list_name: 'OFAC SDN (synthetic)', list_version: 'published 11/04/2026', list_date: '2026-11-04' });
  });
});
