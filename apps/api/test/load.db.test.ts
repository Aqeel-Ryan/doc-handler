import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, ensureCompanyDepartments } from '@marsa/access';
import { assignPlan } from '@marsa/module-workflow';
import { withTenant, withoutViewer, type Db } from '@marsa/db';
import { CassetteLlmProvider, CassetteVisionReader } from '@marsa/platform';
import { ingestUpload, llmModels, ocrFromEnv, setExtractionV2 } from '@marsa/module-consistency';
import { handleInboundMail } from '@marsa/module-workflow';
import { newTenant, setupDb, testDeps } from './helpers.ts';

/**
 * Load test for ONE company with 20 mailboxes receiving 300 mails a day each (brief section 8): a day's volume, 6,000 mails (LOAD_MAILS=6000), runs through the real inbound pipeline (rules-first sorting, jobs, drafts,
 * items) on a real Postgres with row-level security on, concurrency 8; then LOAD_DOCS documents go through the real document pipeline. The default is a smoke size that runs with every commit; the full day:
 *   LOAD_MAILS=6000 LOAD_DOCS=100 pnpm exec vitest run --project db load
 * What it measures: OUR processing time per mail and per document, the database, correctness under concurrency. What it does NOT measure (stated in docs/records/LOAD-TEST.md): the model and
 * OCR service time (recorded answers replay instantly here; the recorded live latency per call is used for the capacity estimate), the mailbox providers, the network.
 * Synthetic mail text and the made-up corpus only.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
/** Smoke size by default (it runs with every commit); the full day is `LOAD_MAILS=6000 LOAD_DOCS=100`. */
const MAILBOXES = 20, MAILS = Number(process.env.LOAD_MAILS ?? 200), DOCS = Number(process.env.LOAD_DOCS ?? 10), CONCURRENCY = 8;
const LANES = [['Busan', 'Hamad Port'], ['Jebel Ali', 'Hamad Port'], ['Shanghai', 'Hamad Port'], ['Dammam', 'Doha'], ['Nhava Sheva', 'Jebel Ali'], ['Rotterdam', 'Hamad Port']];
const body = (i: number) => {
  const [o, d] = LANES[i % LANES.length]!;
  switch (i % 5) {
    case 0: return { s: `Booking request ${i}: 2x40HC ${o} to ${d}`, b: `Please quote and book 2 x 40HC from ${o} to ${d}. Cargo: spare parts, ${10 + (i % 20)} tons, ${40 + (i % 30)} cartons, ready 5 December 2026. Incoterm FOB.` };
    case 1: return { s: `RE: JOB-2026-${1000 + (i % 400)}`, b: 'Any update on this shipment? When will it sail?' };
    case 2: return { s: `Rate request ${i}: 1x20GP ${o} to ${d}`, b: `Could you give us your best rate for 1 x 20GP from ${o} to ${d}? Cargo: dry food, 12 tons. Incoterm CIF.` };
    case 3: return { s: `Newsletter ${i}`, b: 'Our monthly update: new offices, new people. Unsubscribe below.' };
    default: return { s: `Documents ${i}`, b: 'Please find the invoice and packing list attached.' };
  }
};
const pct = (a: number[], p: number) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]! : 0;

let db: Db, T: string;
const mailMs: number[] = [], docMs: number[] = [];
let mailWall = 0, docWall = 0, mailFail = 0, docFail = 0;
const boxes: Array<{ address: string; userId: string }> = [];
const outcomes = new Map<string, number>();

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'LoadTest');
  await setExtractionV2(db, T, true, 'user:load');
  await withTenant(db, T, async (tx) => {
    await assignPlan(tx, 'system:load', 'internal', { note: 'load test', now: new Date('2026-11-21T08:00:00Z') });   // without a plan the meter holds every request unread
    await ensureCompanyDepartments(tx, 'classic', 'system:load');
    for (let i = 0; i < MAILBOXES; i++) {
      const email = `box${i}.${T.slice(0, 6)}@load.test`;
      const userId = await createUser(tx, { email, displayName: `Mailbox ${i}`, role: 'sales_manager', password: 'correct horse battery', verified: true, department: 'sales' } as never, 'system:load');
      boxes.push({ address: email, userId });
    }
  });
  // mails
  const queue = Array.from({ length: MAILS }, (_, i) => i);
  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      const box = boxes[i % MAILBOXES]!, m = body(i), t = performance.now();
      try {
        const o = await withoutViewer(() => handleInboundMail(db, T, { messageId: `<load-${T}-${i}@customer.test>`, from: `buyer${i % 50}@client${i % 15}.example`, fromName: `Buyer ${i % 50}`, to: [box.address], date: new Date('2026-11-21T08:00:00Z'), subject: m.s, body: m.b, inReplyTo: [], references: [] } as never, { reader: null, now: new Date('2026-11-21T08:00:00Z'), mailbox: box })) as { kind: string; why?: string };
        const k = o.kind === 'triage' ? `triage: ${String(o.why ?? '').slice(0, 60)}` : o.kind;
        outcomes.set(k, (outcomes.get(k) ?? 0) + 1);
      } catch { mailFail++; }
      mailMs.push(performance.now() - t);
    }
  }));
  mailWall = performance.now() - t0;
  // documents: the made-up digital PDFs, each made unique so none is a duplicate of another
  const m = llmModels();
  const dir = path.join(root, 'test-corpus-parity/documents');
  const pdfs = fs.readdirSync(dir).filter((f) => f.endsWith('.pdf'));
  const deps = testDeps(db, () => new Date('2026-11-21T08:00:00Z'));   // the same pipeline wiring as the API tests, with the recorded model answers and OCR swapped in
  deps.llm = new CassetteLlmProvider(null, path.join(root, 'fixtures/llm-cassettes'), 'cassette', m);
  deps.ocr = ocrFromEnv();
  deps.vision = new CassetteVisionReader(null, path.join(root, 'fixtures/llm-cassettes'), 'cassette', m.vision);
  const shipmentId = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), 'LOAD-1') RETURNING id`)).rows[0].id as string);
  const dq = Array.from({ length: DOCS }, (_, i) => i);
  const d0 = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let i = dq.shift(); i !== undefined; i = dq.shift()) {
      const f = pdfs[i % pdfs.length]!, t = performance.now();
      try { await ingestUpload(deps, { tenantId: T, shipmentId, filename: `${i}-${f}`, bytes: new Uint8Array(Buffer.concat([fs.readFileSync(path.join(dir, f)), Buffer.from(`\n%load-${i}\n`)])), actor: 'user:load' }); } catch { docFail++; }
      docMs.push(performance.now() - t);
    }
  }));
  docWall = performance.now() - d0;
}, 3_600_000);
afterAll(async () => db?.end());

describe(`one company, ${MAILBOXES} mailboxes, a day of mail (${MAILS}) and ${DOCS} documents`, () => {
  it('prints the numbers (see docs/records/LOAD-TEST.md)', () => {
    const row = (name: string, a: number[], wall: number, fail: number) => `${name}: ${a.length} done, ${fail} failed, ${Math.round(a.length / (wall / 1000))}/s, p50 ${pct(a, 50).toFixed(0)} ms, p95 ${pct(a, 95).toFixed(0)} ms, p99 ${pct(a, 99).toFixed(0)} ms, max ${Math.max(...a).toFixed(0)} ms, wall ${(wall / 1000).toFixed(1)} s`;
    console.log(`LOAD ${row('mail', mailMs, mailWall, mailFail)}\nLOAD ${row('document', docMs, docWall, docFail)}`);
    console.log(`LOAD outcomes ${JSON.stringify([...outcomes])}`);
    expect(mailMs.length).toBe(MAILS);
  });
  it('every mail was handled once (a unique ledger row each), nothing failed, and nothing was sent', async () => {
    expect(mailFail).toBe(0);
    const q = await withTenant(db, T, async (tx) => ({
      ledger: Number((await tx.query(`SELECT count(*) AS n FROM inbound_mail`)).rows[0].n),
      sent: Number((await tx.query(`SELECT count(*) AS n FROM job_message WHERE status IN ('sent', 'sending')`)).rows[0].n),
      jobs: Number((await tx.query(`SELECT count(*) AS n FROM job`)).rows[0].n),
    }));
    expect(q.ledger).toBe(MAILS);
    expect(q.sent).toBe(0);
    expect(q.jobs).toBeGreaterThan(0);
    console.log(`LOAD ledger ${q.ledger}, jobs ${q.jobs}`);
  });
  it('every document was read and none failed', async () => {
    expect(docFail).toBe(0);
    const n = await withTenant(db, T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM document`)).rows[0].n));
    expect(n).toBe(DOCS);
    const st = await withTenant(db, T, async (tx) => (await tx.query(`SELECT status, count(*)::int AS n FROM document GROUP BY status ORDER BY status`)).rows);
    console.log(`LOAD document status ${JSON.stringify(st)}`);
    expect(st.filter((r) => ['extracting', 'uploaded', 'queued'].includes(r.status))).toEqual([]);   // nothing left half-way
  });
  it('the company\'s rows are not visible to another company, at this size', async () => {
    const other = await newTenant(db, 'LoadOther');
    expect(await withTenant(db, other, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM inbound_mail`)).rows[0].n))).toBe(0);
  });
});
