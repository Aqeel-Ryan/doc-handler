import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Sample PDFs are local data, kept out of git (CI has none): tests that need them are skipped without them.
const PDF = path.join(root, 'test-corpus/documents/05_packing_list.pdf');
const havePdf = fs.existsSync(PDF);
const base = havePdf ? fs.readFileSync(PDF) : Buffer.alloc(0);

let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, A: Client, B: Client;

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Dupes');
  const deps = testDeps(db);
  deps.queue.handler = async () => {}; // no reading in these tests
  api = await startApi(deps);
  owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  A = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  B = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
});
afterAll(async () => { await api.close(); await db.end(); });

const upload = (c: Client, shipmentId: string, bytes: Uint8Array, name = 'pl.pdf') => {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  return c.req('POST', `/shipments/${shipmentId}/documents`, fd);
};

describe.skipIf(!havePdf)('duplicate upload warning', () => {
  it('never blocks; names the earlier shipment only when the person can see it', async () => {
    const bytes = new Uint8Array([...base, 0x0a, 0x25, 0x41]);
    const sB = (await B.post('/shipments', { reference: `DUP-B-${Date.now()}` })).body.id;
    const sA = (await A.post('/shipments', { reference: `DUP-A-${Date.now()}` })).body.id;
    const sA2 = (await A.post('/shipments', { reference: `DUP-A2-${Date.now()}` })).body.id;
    expect((await upload(B, sB, bytes)).status).toBe(201);
    const r = await upload(A, sA, bytes);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ duplicate: true, sameShipment: false, earlier: null });
    expect(JSON.stringify(r.body)).not.toContain(sB);
    const r2 = await upload(A, sA2, bytes);
    expect(r2.body.duplicate).toBe(true);
    expect(r2.body.earlier.shipmentId).toBe(sA); // the copy A can see, never B's
    // the file is attached to the shipment A chose
    const file = await A.get(`/shipments/${sA}`);
    expect(file.body.documents).toHaveLength(1);
  });
});

describe('purge retention setting', () => {
  const lastAudit = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'settings.purge_retention_changed' ORDER BY id DESC LIMIT 1`)).rows[0]);

  it('shows 5 years by default; shortening needs confirmation and is audited; Owner only', async () => {
    expect((await owner.get('/purge')).body.retentionDays).toBe(1825);
    expect((await owner.post('/settings/retention', { days: 365 })).status).toBe(409);
    expect((await owner.post('/settings/retention', { days: 365, confirm_shorter: true })).status).toBe(200);
    expect((await lastAudit()).data).toEqual({ from: 1825, to: 365, shortened: true });
    expect((await owner.post('/settings/retention', { days: 1825 })).status).toBe(200);
    expect((await lastAudit()).data).toEqual({ from: 365, to: 1825, shortened: false });
    expect((await A.post('/settings/retention', { days: 30, confirm_shorter: true })).status).toBe(403);
  });
});

describe('a file that cannot be opened', () => {
  it('a corrupt PDF gets a plain message, not a server error, and nothing is added', async () => {
    const s = (await A.post('/shipments', { reference: `CORRUPT-${Date.now()}` })).body.id;
    // Starts like a PDF (passes the type check) but is not one.
    const r = await upload(A, s, new Uint8Array(Buffer.from('%PDF-1.7\nthis is not really a pdf\n')), 'scan.pdf');
    expect(r.status).toBe(422);
    expect(r.body.message).toBe('This file could not be opened. Try uploading it again or take a new photo.');
    // A PDF cut short part-way through
    if (havePdf) {
      const cut = await upload(A, s, new Uint8Array(base.subarray(0, Math.floor(base.length / 3))), 'cut.pdf');
      expect([201, 422]).toContain(cut.status);
      if (cut.status === 422) expect(cut.body.message).toMatch(/could not be opened/);
    }
    expect((await A.get(`/shipments/${s}`)).body.documents.filter((d: { filename?: string }) => d.filename === 'scan.pdf')).toHaveLength(0);
  });
});
