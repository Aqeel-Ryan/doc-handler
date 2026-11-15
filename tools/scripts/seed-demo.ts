// DEVELOPMENT ONLY. Puts one sample job in each department's queue so the whole workflow can be tried by hand:
//   Sales (an enquiry email, drafts to partners) · Operations (a shipment with its documents read) · Customs · Transport · Accounts (with charges).
// Documents come from test-corpus-synthetic/ (synthetic data only; with LLM_MODE=live they are sent to Anthropic, see D-08).
// Safe to re-run: a job already seeded (details.demo_key) is left alone.   pnpm db:seed:demo
import fs from 'node:fs';
import path from 'node:path';
import { createPool, withTenant } from '@marsa/db';
import type { Department } from '@marsa/access';
import { createDeps, handleJob, ingestUpload, InlineQueue, reconcileShipment } from '@marsa/module-consistency';
import {
  addCharge, createJob, handleInboundMail, handOff, importHauliers, importPartners, parseHaulierCsv, parsePartnerCsv, setStage, lastStage,
  type Actor, type JobRow,
} from '../../packages/module-workflow/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { DEV_TENANT_ID } from './seed.ts';

loadEnv();
if (process.env.NODE_ENV === 'production') throw new Error('seed-demo refused: NODE_ENV=production');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const CORPUS = path.join(root, 'test-corpus-synthetic', 'shipments');
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const db = createPool();
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, DEV_TENANT_ID, fn);

const actors = new Map<Department, Actor>();
await tx(async (t) => {
  for (const d of ['sales', 'operations', 'customs', 'transport', 'accounts'] as const) {
    const u = (await t.query(`SELECT id FROM app_user WHERE email = $1`, [`${d}@marsa.local`])).rows[0];
    if (!u) throw new Error(`${d}@marsa.local not found: run pnpm db:seed first`);
    actors.set(d, { label: `user:${u.id}`, userId: u.id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] });
  }
});
// The demo Operations login is in the Operations and documentation department, so it also acts for Documentation.
const A = (d: Department) => actors.get(d === 'documentation' ? 'operations' : d)!;

// Partner and haulier directories.
const read = (f: string) => fs.readFileSync(path.join(root, 'fixtures', 'demo', f), 'utf8');
const partners = parsePartnerCsv(read('partners.csv'));
const hauliers = parseHaulierCsv(read('hauliers.csv'));
if (partners.problems.length || hauliers.problems.length) throw new Error(JSON.stringify([...partners.problems, ...hauliers.problems]));
await tx((t) => importPartners(t, partners.rows, 'system:seed-demo'));
await tx((t) => importHauliers(t, hauliers.rows, 'system:seed-demo'));
console.log(`partners: ${partners.rows.length} rows, hauliers: ${hauliers.rows.length} rows`);

const queue = new InlineQueue();
const deps = await createDeps({ db, queue });
queue.handler = (job) => handleJob(deps, job);

const exists = (key: string) => tx(async (t) => (await t.query(`SELECT id FROM job WHERE details->>'demo_key' = $1`, [key])).rows[0]?.id as string | undefined);

/** Creates a job in Sales and walks it forward, handing it on, until it sits at the first step of `target`. */
async function jobAt(key: string, target: Department, input: Parameters<typeof createJob>[2], docsFrom?: { folder: string; only?: RegExp }) {
  if (await exists(key)) return console.log(`skip ${key} (already there)`);
  const path_: Department[] = { sales: [], documentation: ['documentation'], operations: ['documentation', 'operations'], customs: ['documentation', 'operations', 'customs'], transport: ['documentation', 'operations', 'customs', 'transport'], accounts: ['documentation', 'operations', 'customs', 'transport', 'accounts'] }[target] as Department[];
  let job: JobRow = await tx((t) => createJob(t, A('sales'), { ...input, details: { demo_key: key } }));
  let shipmentId: string | null = null;
  let from: Department = 'sales';
  for (const to of path_) {
    await tx((t) => setStage(t, A(from), job.id, lastStage(from)));
    const r = await tx((t) => handOff(t, A(from), job.id, to, 'Sample data'));
    job = r.job; shipmentId = r.shipmentId ?? shipmentId; from = to;
  }
  console.log(`${job.reference}  ${target.padEnd(10)} ${key}`);
  if (docsFrom && shipmentId) {
    const dir = path.join(CORPUS, docsFrom.folder);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.pdf') && (!docsFrom.only || docsFrom.only.test(x))).sort()) {
      const r = await ingestUpload(deps, { tenantId: DEV_TENANT_ID, shipmentId, filename: f, bytes: fs.readFileSync(path.join(dir, f)), actor: 'user:seed-demo' });
      console.log(`    ${f}${r.duplicate ? ' (duplicate)' : ''}`);
    }
    await reconcileShipment(deps, DEV_TENANT_ID, shipmentId);
  }
  return job;
}

// 1. SALES: a real enquiry email read by the automation; partner rate requests are drafted for a person to send.
if (!(await exists('sales-enquiry'))) {
  const mailbox = { address: 'sales@marsa.local', userId: A('sales').userId! };
  const out = await handleInboundMail(db, DEV_TENANT_ID, {
    messageId: '<demo-enquiry-1@argus.example>', from: 'sara@argus.example', fromName: 'Sara Khan', to: ['sales@marsa.local'], date: new Date(),
    subject: 'Quote request: 2 pallets of auto spare parts, Busan to Doha',
    body: `Hello,\n\nCould you please quote for LCL shipment from Busan, South Korea to Hamad Port, Doha, Qatar.\n\nCommodity: automotive spare parts (brake pads)\nQuantity: 6 pallets, about 3,200 kg, 7.5 CBM\nIncoterm: FOB Busan\nCargo ready: ${day(14)}\nNeeded in Doha by: ${day(45)}\n\nThanks,\nSara Khan\nArgus Trading W.L.L\n`,
    inReplyTo: [], references: [],
  }, { reader: null, now: new Date(), mailbox });
  console.log(`sales enquiry: ${JSON.stringify(out).slice(0, 160)}`);
}

// 2. OPERATIONS: booked job with a full import document set (MRS-4448 has planted discrepancies for the checks to find).
await jobAt('ops-import', 'documentation', {
  customer_name: 'Al Noor Scaffolding Trading', customer_email: 'imports@alnoor.example', direction: 'import', mode: 'FCL',
  origin_country: 'CN', origin_port: 'Ningbo', destination_country: 'QA', destination_port: 'Hamad', commodity: 'Steel scaffolding',
  container_type: '40HC', container_count: 1, weight_kg: 21000, incoterm: 'CIF', ready_date: day(-20), required_by: day(10),
}, { folder: 'MRS-4448_Al' });

// 3. CUSTOMS: the clean control shipment's core documents (nothing planted), so the declaration worksheet should assemble.
await jobAt('customs-clean', 'customs', {
  customer_name: 'Gulf Steel Industries', customer_email: 'logistics@gulfsteel.example', direction: 'import', mode: 'FCL',
  origin_country: 'AE', origin_port: 'Jebel Ali', destination_country: 'QA', destination_port: 'Hamad', commodity: 'Steel coils',
  container_type: '40HC', container_count: 1, weight_kg: 24000, incoterm: 'CIF', ready_date: day(-25), required_by: day(5),
}, { folder: 'MRS-4468_Gulf', only: /_(04_commercial_invoice|05_packing_list|09_draft_bill_of_lading|10_certificate_of_origin)\.pdf$/ });

// 4. TRANSPORT: cleared, waiting for a delivery address (then hauliers are asked for prices).
await jobAt('transport-cleared', 'transport', {
  customer_name: 'Doha Tiles & Sanitary', customer_email: 'ops@dohatiles.example', direction: 'import', mode: 'FCL',
  origin_country: 'IN', origin_port: 'Mundra', destination_country: 'QA', destination_port: 'Hamad', commodity: 'Ceramic tiles',
  container_type: '20GP', container_count: 2, weight_kg: 36000, incoterm: 'CFR', ready_date: day(-30), required_by: day(2),
});

// 5. ACCOUNTS: delivered; the ledger has freight, duty and haulage ready to invoice.
const acc = await jobAt('accounts-delivered', 'accounts', {
  customer_name: 'Al Rayyan Trading', customer_email: 'finance@alrayyan.example', direction: 'import', mode: 'LCL',
  origin_country: 'CN', origin_port: 'Shanghai', destination_country: 'QA', destination_port: 'Hamad', commodity: 'Office furniture',
  weight_kg: 4200, volume_cbm: 18, incoterm: 'FOB', ready_date: day(-45), required_by: day(-5),
});
if (acc) {
  await tx(async (t) => {
    const c = (k: Parameters<typeof addCharge>[2]['kind'], direction: 'receivable' | 'payable', description: string, amount: number, dept: Department, counterparty: string | null) =>
      addCharge(t, acc.id, { kind: k, direction, description, amount, currency: 'USD', dept, counterparty, sourceRef: `demo:${description}:${direction}`, by: 'system:seed-demo' });
    await c('freight', 'payable', 'Ocean freight Shanghai-Hamad (LCL)', 1450, 'sales', 'Shanghai Bridge');
    await c('freight', 'receivable', 'Ocean freight Shanghai-Hamad (LCL)', 1624, 'sales', null);
    await c('duty', 'payable', 'Customs duty paid', 310, 'customs', 'Qatar Customs');
    await c('duty', 'receivable', 'Customs duty re-billed', 310, 'customs', null);
    await c('transport', 'payable', 'Haulage Hamad to Doha', 220, 'transport', 'Al Safa Trucking');
    await c('transport', 'receivable', 'Haulage Hamad to Doha', 246.4, 'transport', null);
  });
  console.log('    charges added');
}
await db.end();
console.log('\nDone. Sign in as sales@/operations@/customs@/transport@/accounts@marsa.local (passwords in .local-credentials).');
