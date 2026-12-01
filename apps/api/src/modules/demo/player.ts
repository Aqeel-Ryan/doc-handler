import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createUser, ensureCompanyDepartments } from '@marsa/access';
import { fileHeld, receiveFiles, type ChannelAdapter, type LinkedPerson } from '@marsa/channels';
import { withTenant, withoutViewer, type Db } from '@marsa/db';
import { audit, MODULES } from '@marsa/kernel';
import { ingestUpload, queries, type Deps } from '@marsa/module-consistency';
import { recordMilestone } from '@marsa/module-tracking';
import { getConnection, pullConnection, saveConnection, assignPlan, createJob, customsTick, rates, draftStatusReply, getDeclaration, setDeclarationKind, handleInboundMail, importPartners, parsePartnerCsv, WorkflowError } from '@marsa/module-workflow';
import { scenarioById, type Scenario, type Step } from './scenarios.ts';

/**
 * The demo company and the scenario player. The company is FICTIONAL (made-up Qatar and GCC names; its name says so and the app shows a banner). The player runs a scenario's steps through the
 * same code a customer's mail, upload, chat photo or milestone would use: nothing is faked past the point where the pipeline takes over. It runs only in a company marked demo, as a person
 * of that company, and sends nothing to anyone: drafts stay drafts.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const PARTNERS = `partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode
Han River Shipping (fictional),rates@hanriver.example.test,overseas_agent,KR,KR,Busan,QA,Hamad,
Gulf Star Lines (fictional),quote@gulfstar.example.test,shipping_line,AE,AE,,QA,,
`;
export const DEMO_NAME = 'Gulf Gate Logistics W.L.L (DEMO, fictional data)';

/** Makes the demo company with its fictional people, clients and partners. Returns the sign-in details ONCE; nothing is kept in clear. */
const ENTRY: Record<string, string> = { sales: 'sales', ops_docs: 'operations', customs: 'customs', transport: 'transport', accounts: 'accounts' };
/** A fictional TMS export: what a company's booking system would send, so a department module has job data to work on without any other module having created it. */
const MOCK_TMS = `Job No,Customer,POL,Boxes,Direction,Mode,Commodity,Destination Country,Origin Country
TMS-DEMO-1001,Al Waha Trading W.L.L (fictional),Shanghai,2,import,FCL,Ceramic tiles,QA,CN
TMS-DEMO-1002,Doha Fresh Foods W.L.L (fictional),Rotterdam,1,import,FCL,Frozen fish,QA,NL
TMS-DEMO-1003,Qatar Sample Imports W.L.L (fictional),Jebel Ali,3,import,FCL,Spare parts,QA,AE
`;

/**
 * Makes the demo company with its fictional people, clients and partners. With `modules` (a demo of one or some modules) only those modules are on, only the people who belong to them are made,
 * and a fictional TMS feed supplies the jobs, so each module can be shown on its own. Without it, every module is on as before.
 */
export async function createDemoCompany(db: Db, now: Date = new Date(), only?: readonly (typeof MODULES)[number][]): Promise<{ tenantId: string; people: Array<{ role: string; email: string; password: string }> }> {
  const tenantId = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
  const password = `demo-${randomBytes(9).toString('base64url')}`;
  const people: Array<{ role: string; email: string; password: string }> = [];
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO tenant (id, name, country) VALUES ($1, $2, 'QA')`, [tenantId, DEMO_NAME]);
    const on = new Set<string>(only ?? MODULES);
    for (const m of MODULES) await tx.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled, status) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [tenantId, m, on.has(m), on.has(m) ? 'active' : 'off']);
    // Extraction v2 on: the document types the scenarios use (air waybill, CMR, health certificate, VGM) are read from the v2 catalogue. Demo flag on: the player runs only here.
    await tx.query(`INSERT INTO company_setting (tenant_id, demo, extraction_v2) VALUES ($1, true, true) ON CONFLICT (tenant_id) DO UPDATE SET demo = true, extraction_v2 = true`, [tenantId]);
    await ensureCompanyDepartments(tx, 'classic', 'system:demo');
    const everyone: Array<readonly [string, string | undefined, string, string | null]> = [['owner', undefined, 'Demo Owner', null], ['sales_manager', 'sales', 'Demo Sales', 'sales'], ['operations', 'operations', 'Demo Operations', 'ops_docs'], ['staff', 'accounts', 'Demo Accounts', 'accounts']];
    if (only?.includes('customs')) everyone.push(['customs_declarant', 'customs', 'Demo Declarant', 'customs']);
    if (only?.includes('transport')) everyone.push(['staff', 'transport', 'Demo Transport', 'transport']);
    for (const [role, dept, name] of everyone.filter((x) => !only || !x[3] || only.includes(x[3] as never))) {
      const email = `${role}.${tenantId.slice(0, 8)}@demo.marsa.invalid`;
      await createUser(tx, { email, displayName: `${name} (fictional)`, role, password, verified: true, department: dept } as never, 'system:demo');
      people.push({ role, email, password });
    }
    // Fictional clients and partners (example.test addresses never receive anything).
    for (const [n, k] of [['Al Waha Trading W.L.L (fictional)', 'alwaha'], ['Doha Fresh Foods W.L.L (fictional)', 'dohafresh'], ['Qatar Sample Imports W.L.L (fictional)', 'qsi']]) await tx.query(`INSERT INTO client (tenant_id, name, name_key, created_by) VALUES (app_current_tenant(), $1, $2, 'system:demo')`, [n, k]);
    await importPartners(tx, parsePartnerCsv(PARTNERS).rows, 'system:demo');
    await assignPlan(tx, 'system:demo', 'internal', { note: 'demo company', now });
    if (only) {
      // The mock TMS feed: one file connection, read now, so the module has jobs of its own to work on.
      const entry = ENTRY[only[0]!] ?? 'sales';
      const conn = await saveConnection(tx, 'system:demo', { name: 'Demo TMS (fictional)', adapter: 'file', mapping: { id: 'Job No', fields: { customer_name: 'Customer', origin_port: 'POL', container_count: 'Boxes', direction: 'Direction', mode: 'Mode', commodity: 'Commodity', destination_country: 'Destination Country', origin_country: 'Origin Country' } }, entryDepartment: entry });
      await pullConnection(tx, await getConnection(tx, conn), { env: process.env, fetch, now, text: MOCK_TMS });
    }
    await audit(tx, { actor: 'system:demo', action: 'demo.created', entity: 'tenant', entityId: tenantId, data: {} });
  });
  return { tenantId, people };
}

export const isDemo = (db: Db, tenantId: string) => withTenant(db, tenantId, async (tx) => !!(await tx.query(`SELECT demo AS v FROM company_setting`)).rows[0]?.v);

export interface StepResult { label: string; ok: boolean; detail: string; link?: string }
export interface PlayResult { scenario: string; steps: StepResult[]; ok: boolean }

const fileBytes = (rel: string) => new Uint8Array(fs.readFileSync(path.join(root, rel)));
const unique = (bytes: Uint8Array, salt: string) => { if (!/\.pdf$/i.test(salt)) return bytes; return new Uint8Array(Buffer.concat([Buffer.from(bytes), Buffer.from(`\n%demo-${salt}\n`)])); };   // each play is its own document, never a duplicate of an earlier play

export async function play(deps: Deps, tenantId: string, actorUserId: string, actorLabel: string, scenarioId: string): Promise<PlayResult> {
  if (!(await isDemo(deps.db, tenantId))) throw new WorkflowError('forbidden', 'Scenarios run only in the demo company.');
  const sc: Scenario | undefined = scenarioById(scenarioId);
  if (!sc) throw new WorkflowError('not_found', 'No such scenario.');
  const run = randomUUID().slice(0, 4);
  const ships = new Map<string, { id: string; reference: string; job?: string }>();
  const out: StepResult[] = [];
  for (const step of sc.steps) {
    try { out.push(await runStep(deps, tenantId, actorUserId, actorLabel, step, ships, run)); }
    catch (e) { out.push({ label: 'label' in step ? step.label : step.kind, ok: false, detail: `Stopped: ${(e as Error).message}` }); break; }
  }
  await withTenant(deps.db, tenantId, (tx) => audit(tx, { actor: actorLabel, action: 'demo.scenario_played', entity: 'demo', entityId: sc.id, data: { ok: out.every((s) => s.ok), steps: out.length } }));
  return { scenario: sc.id, steps: out, ok: out.every((s) => s.ok) };
}

async function runStep(deps: Deps, tenantId: string, userId: string, actor: string, step: Step, ships: Map<string, { id: string; reference: string; job?: string }>, run: string): Promise<StepResult> {
  const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(deps.db, tenantId, fn);
  const need = (k: string) => { const s = ships.get(k); if (!s) throw new Error(`no shipment "${k}"`); return s; };
  switch (step.kind) {
    case 'shipment': {
      const reference = `${step.reference}-${run}`;
      const id = await sql(async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference, direction) VALUES (app_current_tenant(), $1, $2) RETURNING id`, [reference, step.direction ?? null])).rows[0].id as string);
      let job: string | undefined;
      if (step.withJob) job = await sql(async (tx) => (await tx.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, assignee_user_id, direction, status) VALUES (app_current_tenant(), $1, 'operations', 'track', $2, $3, $4, $5, $6, 'import', 'open') RETURNING id`, [`J-${reference}`, actor, step.withJob!.customer, step.withJob!.email, id, userId])).rows[0].id as string);
      ships.set(step.key, { id, reference, job });
      return { label: `Shipment ${reference} opened`, ok: true, detail: 'A shipment file was made for this scenario.', link: `/shipments/${id}` };
    }
    case 'mail': {
      const mailbox = await sql(async (tx) => (await tx.query(`SELECT email FROM app_user WHERE id = $1`, [userId])).rows[0].email as string);
      const o = await withoutViewer(() => handleInboundMail(deps.db, tenantId, { messageId: `<demo-${run}-${randomUUID()}@customer.example.test>`, from: step.from, fromName: step.fromName, to: [mailbox], date: deps.now(), subject: step.subject, body: step.body, inReplyTo: [], references: [] } as never, { reader: null, now: deps.now(), mailbox: { address: mailbox, userId } }));
      if (o.kind === 'enquiry') return { label: step.label, ok: true, detail: `A job ${o.reference} was opened and ${o.drafted} rate request(s) were drafted to your partners${o.asked ? '; questions for the customer were drafted' : ''}. Nothing was sent: a person reads and sends them.`, link: `/jobs/${o.jobId}` };
      if (o.kind === 'triage') return { label: step.label, ok: true, detail: `Put in front of a person with the reason: ${o.why}`, link: '/inbox' };
      return { label: step.label, ok: true, detail: `Handled as: ${o.kind}.`, link: '/inbox' };
    }
    case 'upload': {
      const sh = need(step.shipment);
      const name = path.basename(step.file);
      const r = await withoutViewer(() => ingestUpload(deps, { tenantId, shipmentId: sh.id, filename: name, bytes: unique(fileBytes(step.file), `${run}-${name}`), actor }));
      return { label: step.label, ok: true, detail: `${name} was added and is being read${r.duplicate ? ' (it was already there)' : ''}. Open the shipment to see what MARSA found and where it read each value.`, link: `/shipments/${sh.id}` };
    }
    case 'chat_file': {
      const sh = need(step.shipment);
      const person = await demoPerson(deps.db, tenantId, userId);
      const bytes = fileBytes(step.file), name = path.basename(step.file);
      const adapter: ChannelAdapter = { kind: 'whatsapp', verify: () => ({ ok: true }), parse: () => [], send: async () => ({ ok: true }), fetchMedia: async () => ({ bytes: unique(bytes, run), mimeType: 'image/png' }) };
      const held = await receiveFiles(deps, adapter, person, { kind: 'whatsapp', providerMessageId: `demo-${run}-${randomUUID()}`, from: person.address, replyTo: person.address, at: deps.now(), files: [{ mediaId: 'demo', filename: name, mimeType: 'image/png' }] });
      const filed = await fileHeld(deps, person, sh.reference, 'whatsapp');
      const said = [...held, ...filed].map((o) => ('text' in o ? o.text : '')).filter(Boolean);
      return { label: step.label, ok: true, detail: `${said.join(' ')} The photo was cleaned and read like any scan.`, link: `/shipments/${sh.id}` };
    }
    case 'milestone_draft': {
      const sh = need(step.shipment);
      await recordMilestone(deps.db, tenantId, sh.id, { kind: step.milestone, occurredAt: deps.now(), source: 'manual', detail: 'demo' }, actor, deps.now());
      const drafted = await sql(async (tx) => { const job = (await tx.query(`SELECT * FROM job WHERE shipment_id = $1`, [sh.id])).rows[0]; return job ? draftStatusReply(tx, job) : false; });
      return { label: step.label, ok: true, detail: drafted ? 'The milestone is on the timeline and a status update to the customer was drafted. It is a draft: a person reads it and sends it.' : 'The milestone is on the timeline (a status update draft was already waiting).', link: sh.job ? `/jobs/${sh.job}` : `/shipments/${sh.id}` };
    }
    case 'declaration': {
      const sh = need(step.shipment);
      const jobId = await sql(async (tx) => (await tx.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, assignee_user_id, direction, status) VALUES (app_current_tenant(), $1, 'customs', 'declaration_prep', $2, $3, $4, $5, $6, $7, 'open') RETURNING id`, [`J-${sh.reference}`, actor, step.customer, step.email, sh.id, userId, step.declaration])).rows[0].id as string);
      const signals = await withoutViewer(() => queries.fileSignals(deps.db, tenantId, sh.id, deps.rules));
      if (!signals) throw new Error('the shipment file could not be read');
      const did = await sql((tx) => customsTick(tx, jobId, signals, null, deps.now()));
      await sql((tx) => setDeclarationKind(tx, { label: actor, userId, role: 'owner', functions: ['customs'] } as never, jobId, step.declaration));
      const d = await sql((tx) => getDeclaration(tx, jobId));
      const missing = d?.missing ?? [];
      return { label: step.label, ok: true, detail: `${did.join(', ') || 'The worksheet was prepared'}. Kind: ${step.declaration === 'export' ? 'Export clearance' : 'Import clearance'}. ${missing.length ? `Still missing before it can be entered: ${missing.join('; ')}.` : 'Nothing is missing.'} The pack for the declarant is on the Customs screen of the job; MARSA files nothing.`, link: `/jobs/${jobId}` };
    }
    case 'sheet_quote': {
      // The made-up sheets are imported once per demo company, their dates moved to today so the demo never goes stale; then the quote is built by the same code as the Build button.
      const today = deps.now(), iso = (d: Date) => d.toISOString().slice(0, 10), add = (n: number) => new Date(today.getTime() + n * 86_400_000);
      const partnerId = await sql(async (tx) => (await tx.query(`SELECT id FROM freight_partner WHERE name = $1`, [step.partner])).rows[0]?.id as string | undefined
        ?? (await tx.query(`INSERT INTO freight_partner (tenant_id, name, kind) VALUES (app_current_tenant(), $1, 'other') RETURNING id`, [step.partner])).rows[0].id as string);
      for (const s of step.sheets) {
        if (await sql(async (tx) => (await tx.query(`SELECT 1 FROM rate_sheet WHERE partner_id = $1 AND name = $2 AND status = 'active'`, [partnerId, s.name])).rows[0])) continue;
        const dated = (rel: string) => new TextEncoder().encode(fs.readFileSync(path.join(root, rel), 'utf8').replaceAll('2026-10-01', iso(add(-30))).replaceAll('2027-03-31', iso(add(150))));
        const ports = await sql((tx) => rates.loadPortResolver(tx));
        const rb = dated(s.rates), rt = await rates.parseRateTable(rb, 'rates.csv');
        const rrep = rates.validateRates(rt, rates.suggestMapping('rates', rt.headers), {}, iso(today), ports);
        const sheet = await rates.commitRates(deps.db, tenantId, { partnerId, name: s.name, label: `Demo ${iso(today)}`, kind: 'contract', sourceNote: 'made-up demo sheet' }, rrep, rb, actor);
        const sb = dated(s.surcharges), st = await rates.parseRateTable(sb, 'surcharges.csv');
        await rates.commitSurcharges(deps.db, tenantId, sheet.id, rates.validateSurcharges(st, rates.suggestMapping('surcharges', st.headers), {}, iso(today), ports), actor);
      }
      const built = await sql(async (tx) => {
        const actorObj = { label: actor, userId, role: 'owner', functions: ['sales'] } as never;
        const j = await createJob(tx, actorObj, step.job as never, { now: deps.now() });
        const r = await rates.buildQuotesFromSheets(tx, actorObj, j, deps.now());
        return { job: j, r };
      });
      const o = built.r.options[0];
      if (!o) return { label: step.label, ok: false, detail: `No quote could be built: ${[...built.r.notes, ...built.r.skipped.map((x) => x.reason)].join(' ') || 'no matching rate'}`, link: `/jobs/${built.job.id}` };
      return { label: step.label, ok: true, detail: `A job ${built.job.reference} was opened and a quote built only from the imported sheet (${o.sheetName}): ${o.freightAllIn} ${o.currency} all-in freight from ${o.lines.length} sheet line(s), each pointing at its row. ${o.warnings[0] ?? ''} Nothing was sent: Sales reviews it, sets the margin and sends it.`.replace(/\s+/g, ' '), link: `/jobs/${built.job.id}` };
    }
    case 'checklist': {
      const sh = need(step.shipment);
      const file = await queries.shipmentFile(deps.db, tenantId, sh.id, deps.rules);
      const on = (file?.checklist.rows ?? []).filter((r) => r.state !== 'missing').map((r) => r.label);
      return { label: step.label, ok: true, detail: on.length ? `On file: ${on.join(', ')}.` : 'No document is on file yet (they are being read).', link: `/shipments/${sh.id}` };
    }
  }
}

/** The demo owner as a linked WhatsApp person (a simulated number), made on first use. */
async function demoPerson(db: Db, tenantId: string, userId: string): Promise<LinkedPerson> {
  const u = await withTenant(db, tenantId, async (tx) => {
    const pc = (await tx.query(`INSERT INTO person_channel (tenant_id, user_id, kind, address, verified_at, opted_in_at, created_by) VALUES (app_current_tenant(), $1, 'whatsapp_sim', $2, now(), now(), 'system:demo') ON CONFLICT (tenant_id, user_id, kind) DO UPDATE SET verified_at = now() RETURNING id, address`, [userId, `sim:demo-${userId.slice(0, 8)}`])).rows[0];
    const r = (await tx.query(`SELECT u.id, u.role, u.department, u.shipment_scope, u.email, u.display_name, u.timezone, u.capabilities, d.functions AS dfn FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.id = $1`, [userId])).rows[0];
    return { pc, r };
  });
  return { personChannelId: u.pc.id, kind: 'whatsapp', address: u.pc.address, userId, tenantId, role: u.r.role, scope: u.r.shipment_scope, department: u.r.department, functions: u.r.dfn ?? (u.r.department ? [u.r.department] : []), capabilities: u.r.capabilities ?? [], displayName: u.r.display_name, email: u.r.email, timezone: u.r.timezone ?? null, previousInboundAt: null } as LinkedPerson;
}
