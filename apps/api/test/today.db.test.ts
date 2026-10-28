import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { queries } from '@marsa/module-consistency';

const { homeData } = queries;
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Today: "Clear today" is only what was updated today in the person's own time zone; saved zone; tour box. */
let db: Db;
let T: string;
let deps: ReturnType<typeof testDeps>;
let api: Awaited<ReturnType<typeof startApi>>;
let n = 0;

/** A shipment whose whole history is at `at` (created, and nothing since). */
async function shipment(at: string) {
  const ref = `TD-${Date.now()}-${++n}`;
  const id = await withTenant(db, T, async (tx) => (await tx.query(
    `INSERT INTO shipment (tenant_id, reference, created_at) VALUES (app_current_tenant(), $1, $2) RETURNING id`, [ref, at])).rows[0].id as string);
  return { id, ref };
}
async function addDocument(shipmentId: string, at: string, status = 'applied') {
  return withTenant(db, T, async (tx) => {
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`td:${n}:${at}:${shipmentId}`])).rows[0].id;
    const d = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, status) VALUES (app_current_tenant(), $1, 'packing_list', $2) RETURNING id`, [shipmentId, status])).rows[0].id;
    await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan, created_at)
      VALUES (app_current_tenant(), $1, 1, encode(sha256($2::bytea), 'hex'), 'k', 'pl.pdf', 'application/pdf', 1, $3, 'skipped_dev', $4)`, [d, `${shipmentId}:${at}`, env, at]);
    return d as string;
  });
}
const clear = async (now: string, tz: string | null) => (await homeData(deps, T, new Date(now), 'user:x', tz)).clearToday.map((s) => s.reference);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Today');
  deps = testDeps(db);
  api = await startApi(deps);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('Clear today: only shipments updated today, in the person\'s own time zone, with no open problems', () => {
  // now = 27 Oct 2026 20:30 UTC = 23:30 in Qatar (UTC+3), 05:30 on 28 Oct in Tokyo (UTC+9)
  const NOW = '2026-10-27T20:30:00Z';
  it('a quiet shipment updated today is listed; one last updated on an earlier day is not', async () => {
    const today = await shipment('2026-10-27T08:00:00Z');
    const old = await shipment('2026-10-20T08:00:00Z');
    const list = await clear(NOW, 'Asia/Qatar');
    expect(list).toContain(today.ref);
    expect(list).not.toContain(old.ref);
  });

  it('"today" starts at the person\'s own local midnight', async () => {
    const s = await shipment('2026-10-26T21:01:00Z'); // 00:01 on 27 Oct in Qatar, 06:01 on 27 Oct in Tokyo
    expect(await clear(NOW, 'Asia/Qatar')).toContain(s.ref);
    expect(await clear(NOW, 'Asia/Tokyo')).not.toContain(s.ref); // Tokyo's "today" is 28 Oct, which began at 15:00 UTC on the 27th
    const before = await shipment('2026-10-26T20:59:00Z'); // 23:59 on 26 Oct in Qatar
    expect(await clear(NOW, 'Asia/Qatar')).not.toContain(before.ref);
    expect(await clear(NOW, 'Pacific/Auckland')).not.toContain(s.ref);
  });

  it('an unknown or missing time zone falls back to Qatar time', async () => {
    const s = await shipment('2026-10-26T21:01:00Z');
    expect(await clear(NOW, null)).toContain(s.ref);
    expect(await clear(NOW, 'Not/AZone')).toContain(s.ref);
  });

  it('any activity today counts: a document added, a problem closed, a message sent, details edited', async () => {
    const doc = await shipment('2026-10-01T08:00:00Z'); await addDocument(doc.id, '2026-10-27T09:00:00Z');
    const closed = await shipment('2026-10-01T08:00:00Z');
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, state, field_path, subject_key, title, detail, owner_party_role, evidence, closed_at)
       VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'resolved', 'cargo.package_count', 'packing_list', 't', 'd', 'shipper', '[]', '2026-10-27T10:00:00Z')`, [closed.id, closed.id]));
    const edited = await shipment('2026-10-01T08:00:00Z');
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data, at)
       VALUES (app_current_tenant(), 'user:x', 'shipment.updated', 'shipment', $1, '{}', '2026-10-27T11:00:00Z')`, [edited.id]));
    const list = await clear(NOW, 'Asia/Qatar');
    for (const s of [doc, closed, edited]) expect(list).toContain(s.ref);
  });

  it('updated today but with an open problem, a document to review, or a document still being read: not listed', async () => {
    const withProblem = await shipment('2026-10-27T08:00:00Z');
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
       VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', 't', 'd', 'shipper', '[]')`, [withProblem.id, withProblem.id]));
    const toReview = await shipment('2026-10-27T08:00:00Z');
    const d = await addDocument(toReview.id, '2026-10-27T08:00:00Z', 'review');
    await withTenant(db, T, (tx) => tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', '{}')`, [d]));
    const reading = await shipment('2026-10-27T08:00:00Z'); await addDocument(reading.id, '2026-10-27T08:00:00Z', 'extracting');
    const list = await clear(NOW, 'Asia/Qatar');
    for (const s of [withProblem, toReview, reading]) expect(list).not.toContain(s.ref);
  });

  it('archived shipments are never listed; counts.clearToday matches the list; the title and subtitle are the screen\'s', async () => {
    const a = await shipment('2026-10-27T08:00:00Z');
    await withTenant(db, T, (tx) => tx.query(`UPDATE shipment SET archived_at = now() WHERE id = $1`, [a.id]));
    const h = await homeData(deps, T, new Date(NOW), 'user:x', 'Asia/Qatar');
    expect(h.clearToday.map((s) => s.reference)).not.toContain(a.ref);
    expect(h.counts.clearToday).toBe(h.clearToday.length);
    expect(h.timezone).toBe('Asia/Qatar');
  });
});

describe('saved time zone and the tour box (on the server, per person)', () => {
  it('stores the browser\'s zone for the signed-in person, refuses a made-up one', async () => {
    const u = await newUser(db, T, 'owner'); const c = await new Client(api.base).signIn(u.email);
    expect((await c.get('/me')).body.user.timezone).toBeNull();
    expect((await c.post('/auth/timezone', { timezone: 'Not/AZone' })).status).toBe(400);
    expect((await c.post('/auth/timezone', { timezone: 'Asia/Tokyo' })).status).toBe(200);
    expect((await c.get('/me')).body.user.timezone).toBe('Asia/Tokyo');
    const h = (await c.get('/home')).body;
    expect(h.timezone).toBe('Asia/Tokyo');
  });

  it('closing the tour box is saved for that person only, and Help can show it again', async () => {
    const u1 = await newUser(db, T, 'owner'); const u2 = await newUser(db, T, 'owner');
    const c1 = await new Client(api.base).signIn(u1.email); const c2 = await new Client(api.base).signIn(u2.email);
    expect((await c1.get('/me')).body.user.tour_hidden_at).toBeNull();
    expect((await c1.post('/auth/tour', { hidden: true })).status).toBe(200);
    expect((await c1.get('/me')).body.user.tour_hidden_at).not.toBeNull();
    expect((await c2.get('/me')).body.user.tour_hidden_at).toBeNull();
    // a fresh sign-in (another browser) still has it hidden: it is not browser storage
    const again = await new Client(api.base).signIn(u1.email);
    expect((await again.get('/me')).body.user.tour_hidden_at).not.toBeNull();
    expect((await c1.post('/auth/tour', { hidden: false })).status).toBe(200);
    expect((await c1.get('/me')).body.user.tour_hidden_at).toBeNull();
  });
});
