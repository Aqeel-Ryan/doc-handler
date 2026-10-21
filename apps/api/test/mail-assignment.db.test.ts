import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { fromAuthenticationFailed, ingestMail, normaliseAddress, parseEml } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Email → people on a shipment: internal match; external ignored; case differences; the same mail twice;
 * a manual removal is never undone; the same address in another tenant does not match; a failed From
 * authentication is skipped; unverified addresses never match.
 */
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/mail');
const run = randomUUID().slice(0, 8);
const domain = `run${run}.test`;
const fixture = (name: string, ref: string) => new TextEncoder().encode(fs.readFileSync(path.join(dir, name), 'utf8')
  .replaceAll('{{REF}}', ref).replaceAll('Marsa.Local', `Run${run}.TEST`).replaceAll('marsa.local', domain)
  .replaceAll('forwarder.example.test', `fw${run}.example.test`).replaceAll('agent.example.test', `ag${run}.example.test`)
  .replaceAll('carrier.example.test', `ca${run}.example.test`).replaceAll('example.test>', `${run}.example.test>`));

let db: Db;
let T: string;
let deps: Deps;
let api: Awaited<ReturnType<typeof startApi>>;
let A: { id: string; email: string }, B: { id: string; email: string }, O: { id: string; email: string }, U: { id: string; email: string };
let shipment: string;
const ref = `MRS-${run.toUpperCase()}`;
const people = (s: string) => withTenant(db, T, async (tx) => (await tx.query(
  `SELECT user_id, source, evidence FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL ORDER BY added_at`, [s])).rows);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Mail');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  api = await startApi(deps);
  A = await newUser(db, T, 'sales_manager', { email: `sales.a@${domain}`, verified: true });
  B = await newUser(db, T, 'sales_manager', { email: `sales.b@${domain}`, verified: true });
  O = await newUser(db, T, 'owner', { email: `owner@${domain}`, verified: true });
  U = await newUser(db, T, 'documentation', { email: `ops@ag${run}.example.test`, verified: false }); // same address as the agent, but unverified
  shipment = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [ref])).rows[0].id);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('address rules', () => {
  it('normalises: trim, lowercase, drop the display name; keeps plus-tags and dots', () => {
    expect(normaliseAddress(' "Sara K" <Sara.K+Ops@Example.COM> ')).toBe('sara.k+ops@example.com');
    expect(normaliseAddress('not an address')).toBeNull();
  });
  it('From authentication fails only when the header exists and says so', () => {
    expect(fromAuthenticationFailed(null)).toBe(false);
    expect(fromAuthenticationFailed('mx; spf=pass; dkim=pass; dmarc=pass')).toBe(false);
    expect(fromAuthenticationFailed('mx; spf=fail; dkim=none; dmarc=fail')).toBe(true);
    expect(fromAuthenticationFailed('mx; spf=fail; dkim=pass')).toBe(false);
    expect(fromAuthenticationFailed('mx; spf=softfail; dkim=fail')).toBe(true);
  });
});

describe('a mail with our reference in the subject', () => {
  it('links the shipment, adds verified internal people (any case), ignores external addresses, files the PDF only', async () => {
    const mail = await parseEml(fixture('reference-in-subject.eml', ref));
    const r = await ingestMail(deps, mail, { tenantId: T, actor: 'service:mail-worker', source: 'google', mailboxOwnerId: O.id });
    expect(r.linked).toEqual([{ shipmentId: shipment, rule: 'reference', ref }]);
    expect(r.attachments.map((a) => [a.filename, a.outcome])).toEqual([
      ['packing-list.pdf', 'added'], ['logo.png', 'skipped_inline'], ['notes.docx', 'skipped_type'],
    ]);
    const p = await people(shipment);
    expect(p.map((x) => [x.user_id, x.source])).toEqual(expect.arrayContaining([[O.id, 'mailbox'], [A.id, 'email'], [B.id, 'email']]));
    expect(p.find((x) => x.user_id === A.id)!.evidence).toMatchObject({ header: 'from' });
    expect(p.find((x) => x.user_id === B.id)!.evidence).toMatchObject({ header: 'cc' });
    expect(p.map((x) => x.user_id)).not.toContain(U.id); // unverified address never matches
    expect(p).toHaveLength(3); // the external To and Cc addresses are not people
    const doc = await withTenant(db, T, async (tx) => (await tx.query(
      `SELECT e.source FROM document d JOIN document_version v ON v.document_id = d.id JOIN ingest_envelope e ON e.id = v.envelope_id WHERE d.shipment_id = $1`, [shipment])).rows);
    expect(doc.map((x) => x.source)).toEqual(['email']);
  });

  it('stores headers, subject and the attachment list, never the body', async () => {
    const row = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM mail_message WHERE subject = $1`, [`RE: Packing list for ${ref}`])).rows[0]);
    expect(row.subject).toContain(ref);
    expect(JSON.stringify(row)).not.toContain('Please find the packing list attached');
    expect(row.attachments.map((a: { filename: string }) => a.filename)).toEqual(['packing-list.pdf', 'logo.png', 'notes.docx']);
  });

  it('processing the same mail twice changes nothing', async () => {
    const before = await people(shipment);
    const r = await ingestMail(deps, await parseEml(fixture('reference-in-subject.eml', ref)), { tenantId: T, actor: 'service:mail-worker', source: 'google', mailboxOwnerId: O.id });
    expect(r.alreadyKnown).toBe(true);
    expect(r.attachments).toEqual([]);
    expect(await people(shipment)).toEqual(before);
  });

  it('a reply to a linked mail links by the reply chain; a manual removal is not undone', async () => {
    const owner = await new Client(api.base).signIn(O.email);
    expect((await owner.post(`/shipments/${shipment}/people/${A.id}/remove`)).status).toBe(200);
    const r = await ingestMail(deps, await parseEml(fixture('reply-to-linked.eml', ref)), { tenantId: T, actor: 'service:mail-worker', source: 'google' });
    expect(r.linked).toEqual([{ shipmentId: shipment, rule: 'reply', ref: null }]);
    expect((await people(shipment)).map((x) => x.user_id)).not.toContain(A.id);
  });

  it('a failed From authentication: the From address is not used', async () => {
    const s2 = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`${ref}-SP`])).rows[0].id);
    const r = await ingestMail(deps, await parseEml(fixture('spoofed-from.eml', `${ref}-SP`)), { tenantId: T, actor: 'service:mail-worker', source: 'google' });
    expect(r.linked.map((l) => l.shipmentId)).toEqual([s2]);
    expect(await people(s2)).toEqual([]);
  });

  it('the same address in another tenant never matches', async () => {
    const T2 = await newTenant(db, 'Other');
    const other = await newUser(db, T2, 'documentation', { email: `ops2@ag${run}.example.test`, verified: true });
    const s3 = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`${ref}-XT`])).rows[0].id);
    const raw = new TextDecoder().decode(fixture('reference-in-subject.eml', `${ref}-XT`))
      .replace('<ref-1@', '<ref-xt@').replace(`ops@ag${run}.example.test`, other.email);
    await ingestMail(deps, await parseEml(new TextEncoder().encode(raw)), { tenantId: T, actor: 'service:mail-worker', source: 'google' });
    expect((await people(s3)).map((x) => x.user_id)).not.toContain(other.id);
  });

  it('a container number we hold, written with spaces in the body, links the mail', async () => {
    const s4 = await withTenant(db, T, async (tx) => {
      const s = (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`${ref}-CN`])).rows[0].id;
      const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`cn-${run}`])).rows[0].id;
      const d = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, status) VALUES (app_current_tenant(), $1, 'final_bill_of_lading', 'applied') RETURNING id`, [s])).rows[0].id;
      const v = (await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
        VALUES (app_current_tenant(), $1, 1, encode(sha256($2::bytea), 'hex'), 'k', 'bl.pdf', 'application/pdf', 1, $3, 'skipped_dev') RETURNING id`, [d, `cn-${run}`, env])).rows[0].id;
      await tx.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source)
        VALUES (app_current_tenant(), $1, 'cargo.containers[0].number', 'MSKU4471880', '{"v":"MSKU4471880"}', 'container_no', 0.99, 'llm')`, [v]);
      return s;
    });
    const r = await ingestMail(deps, await parseEml(fixture('container-in-body.eml', ref)), { tenantId: T, actor: 'service:mail-worker', source: 'google' });
    expect(r.linked.map((l) => l.shipmentId)).toContain(s4);
  });

  it('no reference and no reply chain: unmatched, and only a hash of the Message-ID is kept', async () => {
    const mb = await withTenant(db, T, async (tx) => (await tx.query(
      `INSERT INTO mailbox (tenant_id, user_id, provider, address) VALUES (app_current_tenant(), $1, 'google', $2) RETURNING id`, [A.id, A.email])).rows[0].id);
    const r = await ingestMail(deps, await parseEml(fixture('no-match.eml', ref)), { tenantId: T, actor: 'service:mail-worker', source: 'google', mailboxId: mb });
    expect(r.unmatched).toBe(true);
    const rows = await withTenant(db, T, async (tx) => ({
      unmatched: (await tx.query(`SELECT * FROM mail_unmatched WHERE mailbox_id = $1`, [mb])).rows,
      stored: (await tx.query(`SELECT count(*)::int AS n FROM mail_message WHERE subject = 'Lunch?'`)).rows[0].n,
    }));
    expect(rows.stored).toBe(0);
    expect(rows.unmatched).toHaveLength(1);
    expect(Object.keys(rows.unmatched[0]).sort()).toEqual(['mailbox_id', 'message_id_hash', 'seen_at', 'tenant_id']);
  });
});

describe('manual drop of an .eml on a shipment', () => {
  it('links it to that shipment; refuses a shipment the person cannot see', async () => {
    const sales = await new Client(api.base).signIn(B.email);
    const mine = (await sales.post('/shipments', { reference: `DROP-${run}` })).body.id;
    const notMine = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`HIDDEN-${run}`])).rows[0].id);
    const send = (id: string) => {
      const fd = new FormData();
      fd.append('file', new Blob([fixture('no-match.eml', ref)], { type: 'message/rfc822' }), 'mail.eml');
      return sales.req('POST', `/shipments/${id}/mail`, fd);
    };
    expect((await send(notMine)).status).toBe(404);
    const r = await send(mine);
    expect(r.status).toBe(201);
    const list = (await sales.get(`/shipments/${mine}/mail`)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ subject: 'Lunch?', rule: 'manual' });
  });
});
