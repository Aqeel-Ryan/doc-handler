import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { purgeAllDue, purgeCandidates, purgeDeletedDue } from '@marsa/module-consistency';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * A shipment that has sent messages goes through the normal path: archive or delete (through the app), wait out the period,
 * purge. Files, extractions, findings, sent-message records and saved drafts go; a minimal purge record stays (who, when, why, counts).
 * Nothing in this file deletes anything directly in the database.
 */
let db: Db, T: string, deps: ReturnType<typeof testDeps>, api: Awaited<ReturnType<typeof startApi>>, owner: { id: string; email: string }, c: Client;
let clock = new Date();
beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Purge messages');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  api = await startApi(deps);
  owner = await newUser(db, T, 'owner');
  c = await new Client(api.base).signIn(owner.email);
});
afterAll(async () => { await api.close(); await db.end(); });

/** A shipment made through the app, with a stored file, a read document, a problem, a saved draft and two sent messages (one naming a second problem). */
async function shipmentWithMessages() {
  const reference = `PM-${randomUUID().slice(0, 8)}`;
  const sid = (await c.post('/shipments', { reference })).body.id as string;
  const bytes = new TextEncoder().encode(`%PDF-1.4 purge test ${reference}`);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const key = `tenants/${T}/raw/${sha}.pdf`;
  await deps.store.put(key, bytes, 'application/pdf');
  const ids = await withTenant(db, T, async (tx) => {
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, $2) RETURNING id`, [`pm:${reference}`, `tenants/${T}/envelopes/${reference}.json`])).rows[0].id;
    await deps.store.put(`tenants/${T}/envelopes/${reference}.json`, new TextEncoder().encode('{}'), 'application/json');
    const doc = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, 'packing_list', 'user', 'applied') RETURNING id`, [sid])).rows[0].id;
    const ver = (await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
      VALUES (app_current_tenant(), $1, 1, $2, $3, 'pl.pdf', 'application/pdf', $4, $5, 'skipped_dev') RETURNING id`, [doc, sha, key, bytes.length, env])).rows[0].id;
    await tx.query(`INSERT INTO extraction (tenant_id, content_sha256, doc_type, schema_version, provider, model, prompt_version, status, raw_output) VALUES (app_current_tenant(), $1, 'packing_list', 'v1.0.0', 't', 't', 't', 'succeeded', '{}')`, [sha]);
    await tx.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_type, confidence, source) VALUES (app_current_tenant(), $1, 'cargo.package_count', '10 CARTONS', 'integer', 0.99, 'llm')`, [ver]);
    const f1 = (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, subject_document_id, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', $3, 'Packages differ', 'detail', 'consignee', '[]') RETURNING id`, [sid, `f1-${reference}`, doc])).rows[0].id;
    const f2 = (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, subject_document_id, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R6.gross_weight', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.gross_weight_kg', 'packing_list', $3, 'Weights differ', 'detail', 'consignee', '[]') RETURNING id`, [sid, `f2-${reference}`, doc])).rows[0].id;
    const mb = (await tx.query(`SELECT id FROM mailbox WHERE user_id = $1`, [owner.id])).rows[0]?.id ?? (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address) VALUES (app_current_tenant(), $1, 'google', $2) RETURNING id`, [owner.id, `box.${randomUUID().slice(0, 6)}@example.test`])).rows[0].id;
    await tx.query(`INSERT INTO message_draft (tenant_id, finding_id, user_id, subject, body) VALUES (app_current_tenant(), $1, $2, 's', 'a saved draft')`, [f1, owner.id]);
    for (const [fid, also] of [[f1, [f2]], [f2, []]] as const) {
      await tx.query(`INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, also_finding_ids, mailbox_id, created_by, idempotency_key, status, from_addr, to_addrs, subject, body, content_hash, sandbox, delivered_to, delivered_subject, sent_at)
        VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'sent', 'a@example.test', '{b@example.test}', 's', 'the message MARSA prepared', 'h', true, '{a@example.test}', 's', now())`, [sid, fid, also, mb, `user:${owner.id}`, randomUUID()]);
    }
    return { doc, key, sha, f1, f2 };
  });
  return { sid, reference, ...ids };
}
const count = (sql: string, args: unknown[] = []) => withTenant(db, T, async (tx) => (await tx.query(sql, args)).rows[0].n as number);

async function expectGone(s: Awaited<ReturnType<typeof shipmentWithMessages>>) {
  expect(await count(`SELECT count(*)::int AS n FROM shipment WHERE id = $1`, [s.sid])).toBe(0);
  expect(await count(`SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [s.sid])).toBe(0);
  expect(await count(`SELECT count(*)::int AS n FROM finding WHERE shipment_id = $1`, [s.sid])).toBe(0);
  expect(await count(`SELECT count(*)::int AS n FROM outbound_message WHERE shipment_id = $1`, [s.sid])).toBe(0);
  expect(await count(`SELECT count(*)::int AS n FROM message_draft WHERE finding_id = ANY($1)`, [[s.f1, s.f2]])).toBe(0);
  expect(await count(`SELECT count(*)::int AS n FROM extraction WHERE content_sha256 = $1`, [s.sha])).toBe(0);
  await expect(deps.store.get(s.key, null)).rejects.toThrow();
}

describe('purging a shipment that has sent messages, through the normal path', () => {
  it('archive, wait out the retention period, purge: everything goes, a minimal record stays', async () => {
    const s = await shipmentWithMessages();
    expect((await c.post(`/shipments/${s.sid}/archive`, { archived: true })).status).toBeLessThan(300);
    clock = new Date(Date.now() + 1900 * 86_400_000); // past the 5-year retention
    expect((await purgeCandidates(deps, T, clock)).candidates.map((x) => x.reference)).toContain(s.reference);
    const results = await purgeAllDue(deps, T, `user:${owner.id}`, clock);
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(results.map((r) => r.reference)).toContain(s.reference);
    await expectGone(s);
    const rec = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM purge_record WHERE shipment_id = $1`, [s.sid])).rows[0]);
    expect(rec).toMatchObject({ reference: s.reference, documents: 1, findings: 2, messages: 2, purged_by: `user:${owner.id}`, files_deleted: 2 }); // the uploaded file and its envelope
    expect(rec.purge_reason).toMatch(/retention period/);
    expect(rec.purged_at).toBeTruthy();
    const audit = await withTenant(db, T, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'shipment.purged' AND entity_id = $1`, [s.sid])).rows[0]);
    expect(audit.data).toMatchObject({ reference: s.reference, documents: 1 }); // the counts of findings and messages are on the purge record
    expect(JSON.stringify(rec)).not.toContain('the message MARSA prepared'); // no message text in the record
  });

  it('delete with a reason, wait 30 days, purge: the same, and the record says who deleted it and why', async () => {
    clock = new Date();
    const s = await shipmentWithMessages();
    expect((await c.post(`/shipments/${s.sid}/delete`, { reference: s.reference, reason: 'created by mistake, wrong customer' })).status).toBeLessThan(300);
    expect((await purgeDeletedDue(deps, T, 'system:test', clock)).filter((r) => r.reference === s.reference)).toEqual([]); // not due yet
    expect(await count(`SELECT count(*)::int AS n FROM outbound_message WHERE shipment_id = $1`, [s.sid])).toBe(2);
    clock = new Date(Date.now() + 31 * 86_400_000);
    const results = await purgeDeletedDue(deps, T, 'system:test', clock);
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(results.map((r) => r.reference)).toContain(s.reference);
    await expectGone(s);
    const rec = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM purge_record WHERE shipment_id = $1`, [s.sid])).rows[0]);
    expect(rec).toMatchObject({ messages: 2, findings: 2, documents: 1, deletion_reason: 'created by mistake, wrong customer' });
    expect(rec.deleted_by).toBe(`user:${owner.id}`);
    expect(rec.purge_reason).toMatch(/deleted 30 days ago/);
  });

  it('a shipment that is not due is not purged and keeps its messages', async () => {
    clock = new Date();
    const s = await shipmentWithMessages();
    await c.post(`/shipments/${s.sid}/archive`, { archived: true });
    expect((await purgeAllDue(deps, T, 'user:test', clock)).map((r) => r.reference)).not.toContain(s.reference);
    expect(await count(`SELECT count(*)::int AS n FROM outbound_message WHERE shipment_id = $1`, [s.sid])).toBe(2);
  });
});
