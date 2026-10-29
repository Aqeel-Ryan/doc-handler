import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { viewer, withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Sales managers A and B; shipments only-A, only-B, shared and unassigned. A must never get B's
 * shipment through any path: lists, counts, search, a direct id, a document link, provenance, a problem,
 * Review, Today, the audit log, an export, people, or the create-clash message.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// The sample PDF is local data, kept out of git (CI has none). The upload here is refused before the file is read, so any PDF-looking bytes do.
const PDF = path.join(root, 'fixtures/pdf/05_packing_list.pdf');
const pdf = fs.existsSync(PDF) ? fs.readFileSync(PDF) : Buffer.from('%PDF-1.4\n%%EOF\n');

let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, A: Client, B: Client;
let ids: { a: string; b: string; ab: string; un: string };
let userA: { id: string; email: string }, userB: { id: string; email: string };
const refs = { a: `ONLY-A-${Date.now()}`, b: `ONLY-B-${Date.now()}`, ab: `SHARED-${Date.now()}`, un: `UNASSIGNED-${Date.now()}` };
const seeded: Record<string, { documentId: string; fieldId: string; findingId: string }> = {};

/** A document with a field, an open problem and an open review item on a shipment (written directly). */
async function seedContent(shipmentId: string, tag: string, ownerRole = 'shipper') {
  return withTenant(db, T, async (tx) => {
    await tx.query(`UPDATE shipment SET direction = 'import' WHERE id = $1`, [shipmentId]);
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`seed:${tag}`])).rows[0].id;
    const documentId = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, status) VALUES (app_current_tenant(), $1, 'packing_list', 'review') RETURNING id`, [shipmentId])).rows[0].id;
    const ver = (await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
      VALUES (app_current_tenant(), $1, 1, encode(sha256($2::bytea), 'hex'), 'k', $3, 'application/pdf', 1, $4, 'skipped_dev') RETURNING id`, [documentId, tag, `${tag}.pdf`, env])).rows[0].id;
    const fieldId = (await tx.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source)
      VALUES (app_current_tenant(), $1, 'parties.consignee_name', $2, '{"v":"x"}', 'party_name', 0.99, 'llm') RETURNING id`, [ver, `SECRET PARTY ${tag}`])).rows[0].id;
    await tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', '{"message":"check"}')`, [documentId]);
    const findingId = (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', $3, 'detail', $4, '[]') RETURNING id`,
      [shipmentId, tag, `Problem ${tag}`, ownerRole])).rows[0].id;
    return { documentId, fieldId, findingId };
  });
}

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Scope');
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner');
  userA = await newUser(db, T, 'sales_manager');
  userB = await newUser(db, T, 'sales_manager');
  owner = await new Client(api.base).signIn(o.email);
  A = await new Client(api.base).signIn(userA.email);
  B = await new Client(api.base).signIn(userB.email);
  // A and B create their own shipments (creator = participant); the owner creates the other two.
  const a = (await A.post('/shipments', { reference: refs.a })).body.id;
  const b = (await B.post('/shipments', { reference: refs.b })).body.id;
  const ab = (await A.post('/shipments', { reference: refs.ab })).body.id;
  const un = (await owner.post('/shipments', { reference: refs.un })).body.id;
  ids = { a, b, ab, un };
  expect((await A.post(`/shipments/${ab}/people`, { user_id: userB.id })).status).toBe(200);
  // The owner created "unassigned"; remove the owner so it truly has nobody.
  expect((await owner.post(`/shipments/${un}/people/${o.id}/remove`)).status).toBe(200);
  for (const k of ['a', 'b', 'ab', 'un'] as const) seeded[k] = await seedContent(ids[k], `${k}-${Date.now()}`, k === 'ab' ? 'consignee' : 'shipper');
});
afterAll(async () => { await api.close(); await db.end(); });

const listRefs = async (c: Client, q = '') => ((await c.get(`/shipments${q}`)).body as Array<{ reference: string }>).map((r) => r.reference);

describe('A never gets B\'s shipment', () => {
  it('lists and search', async () => {
    const refsA = await listRefs(A);
    expect(refsA).toEqual(expect.arrayContaining([refs.a, refs.ab]));
    expect(refsA).not.toContain(refs.b);
    expect(refsA).not.toContain(refs.un);
    expect(await listRefs(A, `?q=${encodeURIComponent(refs.b)}`)).toEqual([]);
    expect(await listRefs(A, `?q=SECRET%20PARTY%20b-`)).toEqual([]);
    expect(await listRefs(A, `?unassigned=1`)).not.toContain(refs.un);
  });

  it('a direct id, every sub-route and the people panel: 404, not 403', async () => {
    expect((await A.get(`/shipments/${ids.b}`)).status).toBe(404);
    expect((await A.get(`/shipments/${ids.b}/people`)).status).toBe(404);
    expect((await A.req('PATCH', `/shipments/${ids.b}`, { booking_no: 'X' })).status).toBe(404);
    // A sales manager may not archive at all: 403 for every id, so nothing is revealed about B's shipment.
    expect((await A.post(`/shipments/${ids.b}/archive`, { archived: true })).status).toBe(403);
    expect((await A.post(`/shipments/00000000-0000-4000-8000-000000000000/archive`, { archived: true })).status).toBe(403);
    // Delete is open to everyone, and an invisible shipment is 404 (see lifecycle.db.test.ts).
    expect((await A.post(`/shipments/${ids.b}/delete`, { reason: 'Trying to delete it', reference: refs.b })).status).toBe(404);
    expect((await A.post(`/shipments/${ids.b}/people`, { user_id: userA.id })).status).toBe(404);
    const fd = new FormData();
    fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'pl.pdf');
    expect((await A.req('POST', `/shipments/${ids.b}/documents`, fd)).status).toBe(404);
  });

  it('document links, review screen, provenance and problems: 404', async () => {
    const s = seeded.b!;
    expect((await A.get(`/documents/${s.documentId}/file`)).status).toBe(404);
    expect((await A.get(`/documents/${s.documentId}/review`)).status).toBe(404);
    expect((await A.get(`/fields/${s.fieldId}/provenance`)).status).toBe(404);
    expect((await A.post(`/findings/${s.findingId}/comments`, { text: 'hi' })).status).toBe(404);
    expect((await A.post(`/findings/${s.findingId}/draft/approve`, { text: 'hi' })).status).toBe(404);
  });

  it('Review, Today and the counts', async () => {
    const tasks = (await A.get('/review-tasks')).body as Array<{ shipment_id: string }>;
    expect(new Set(tasks.map((t) => t.shipment_id))).toEqual(new Set([ids.a, ids.ab]));
    const home = (await A.get('/home')).body;
    const seen = JSON.stringify(home);
    expect(seen).not.toContain(refs.b);
    expect(seen).not.toContain(refs.un);
    expect(home.documents).toHaveLength(2);
    const counts = (await A.get('/home/counts')).body;
    expect(counts.review).toBe(2);
    const today = (await A.get('/today')).body as Array<{ shipment_id: string }>;
    expect(today.every((f) => f.shipment_id === ids.a || f.shipment_id === ids.ab)).toBe(true);
  });

  it('the create-clash message does not reveal B\'s shipment', async () => {
    const r = await A.post('/shipments', { reference: refs.b });
    expect(r.status).toBe(409);
    expect(r.body.message).toBe('That reference is already in use. Choose another one.');
    expect(JSON.stringify(r.body)).not.toContain(ids.b);
  });

  it('the audit log and the export, for people with those permissions but an "assigned" scope', async () => {
    const v = await newUser(db, T, 'viewer', { scope: 'assigned' });
    const f = await newUser(db, T, 'finance', { scope: 'assigned' });
    for (const u of [v, f]) await owner.post(`/shipments/${ids.a}/people`, { user_id: u.id });
    const viewerC = await new Client(api.base).signIn(v.email);
    const log = (await viewerC.get('/audit')).body as Array<{ entity_id: string }>;
    expect(log.length).toBeGreaterThan(0);
    expect(log.some((e) => [ids.b, ids.ab, ids.un, seeded.b!.documentId, seeded.b!.findingId].includes(e.entity_id))).toBe(false);
    const financeC = await new Client(api.base).signIn(f.email);
    const csv = (await financeC.get('/export/shipments.csv')).body as string;
    expect(csv).toContain(refs.a);
    expect(csv).not.toContain(refs.b);
    expect(csv).not.toContain(refs.un);
  });

  it('row-level security underneath: raw reads as A return only visible rows in every child table', async () => {
    const counts = await viewer.run({ userId: userA.id, scope: 'assigned' }, () => withTenant(db, T, async (tx) => {
      const out: Record<string, number> = {};
      for (const t of ['shipment', 'document', 'document_version', 'extracted_field', 'review_task', 'finding']) {
        out[t] = (await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
      }
      return out;
    }));
    expect(counts).toEqual({ shipment: 2, document: 2, document_version: 2, extracted_field: 2, review_task: 2, finding: 2 });
  });

  it('a viewer context with no user and an "assigned" scope is refused outright', async () => {
    await expect(viewer.run({ userId: null, scope: 'assigned' }, () => withTenant(db, T, async () => 1))).rejects.toThrow(/needs a user/);
    await expect(viewer.run({ userId: userA.id, scope: 'everything' as 'all' }, () => withTenant(db, T, async () => 1))).rejects.toThrow(/invalid shipment scope/);
  });
});

describe('people on a shipment', () => {
  it('the Owner (scope all) sees the unassigned shipment and the Unassigned filter', async () => {
    expect(await listRefs(owner)).toEqual(expect.arrayContaining([refs.a, refs.b, refs.ab, refs.un]));
    const un = await listRefs(owner, '?unassigned=1');
    expect(un).toContain(refs.un);
    expect(un).not.toContain(refs.a);
  });

  it('A may add a colleague to a shipment A is on; B then sees it with its earlier documents; it is logged', async () => {
    expect((await B.get(`/shipments/${ids.a}`)).status).toBe(404);
    expect((await A.post(`/shipments/${ids.a}/people`, { user_id: userB.id })).status).toBe(200);
    const file = await B.get(`/shipments/${ids.a}`);
    expect(file.status).toBe(200);
    expect(file.body.documents.map((d: { id: string }) => d.id)).toContain(seeded.a!.documentId);
    const entry = await withTenant(db, T, async (tx) => (await tx.query(
      `SELECT data FROM audit_entry WHERE action = 'shipment.participant_added' AND entity_id = $1 AND data->>'user_id' = $2`, [ids.a, userB.id])).rows[0]);
    expect(entry.data).toMatchObject({ source: 'manual', earlier_documents: 1 });
  });

  it('a Sales manager cannot remove anyone (refusal audited)', async () => {
    expect((await A.post(`/shipments/${ids.a}/people/${userB.id}/remove`)).status).toBe(403);
  });

  it('adding someone who is not on the team says "Invite them first"', async () => {
    const r = await owner.post(`/shipments/${ids.a}/people`, { user_id: '00000000-0000-4000-8000-00000000dead' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Invite them first/);
  });

  it('Owner bulk "Assign to…" puts a person on many shipments', async () => {
    const c = await newUser(db, T, 'sales_manager');
    const r = await owner.post('/shipments/assign', { shipment_ids: [ids.b, ids.un], user_id: c.id });
    expect(r.body.added).toBe(2);
    expect((await A.post('/shipments/assign', { shipment_ids: [ids.a], user_id: c.id })).status).toBe(403);
  });

  it('a Sales manager may approve a customer message on a shipment they are on, and nothing else', async () => {
    // shared shipment: import, problem owned by the consignee = the customer
    expect((await A.post(`/findings/${seeded.ab!.findingId}/draft/approve`, { text: 'Please fix' })).status).toBe(200);
    // only-A: problem owned by the shipper on an import = not the customer
    expect((await A.post(`/findings/${seeded.a!.findingId}/draft/approve`, { text: 'Please fix' })).status).toBe(403);
  });
});
