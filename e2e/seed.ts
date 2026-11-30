// Seeds the end-to-end database (marsa_e2e): one company with every module, an Owner, three team members in a team called "Sales desk", and the
// Inbox items each journey uses (one set per language project, so the English and Arabic runs never touch the same item). Writes e2e/.state.json.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createOperator, createUser } from '@marsa/access';
import { createPool, withTenant } from '@marsa/db';
import { draftStatusReply, getConnection, handleInboundMail, jobRow, pullConnection, saveConnection, type MailText } from '@marsa/module-workflow';
import { seedReferenceTables, seedTenant } from '../tools/scripts/seed.ts';

export const PASSWORD = 'correct horse battery';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const JOURNEYS = ['take', 'handPerson', 'handTeam', 'handBack', 'closeHandled', 'closeNotShipment', 'closeDuplicate', 'closeNotMarsa', 'bookReady', 'bookGaps'] as const;
const SUBJECTS = {
  en: { take: 'Quote for 2x40HC steel coils', handPerson: 'Where is container MSKU1234565?', handTeam: 'Booking request Jebel Ali to Hamad', handBack: 'Pre-alert for MRS-4471', closeHandled: 'Documents for MRS-4448', closeNotShipment: 'Our newsletter this month', closeDuplicate: 'Rates please (sent twice)', closeNotMarsa: 'Can you advise on customs duty for a gift?', bookReady: 'Booking request: 2x40HC Busan to Hamad (complete)', bookGaps: 'Booking request: one container, details to follow' },
  ar: { take: 'طلب عرض سعر لشحن حاويتين', handPerson: 'أين الحاوية MSKU1234565؟', handTeam: 'طلب حجز من جبل علي إلى حمد', handBack: 'إشعار مسبق للشحنة MRS-4471', closeHandled: 'مستندات الشحنة MRS-4448', closeNotShipment: 'نشرتنا الشهرية', closeDuplicate: 'نرجو الأسعار (أُرسلت مرتين)', closeNotMarsa: 'هل يمكنكم إفادتنا عن الرسوم الجمركية لهدية؟', bookReady: 'طلب حجز: حاويتان 40 قدم من بوسان إلى حمد (كامل)', bookGaps: 'طلب حجز: حاوية واحدة والتفاصيل لاحقاً' },
} as const;

const INTENT: Record<(typeof JOURNEYS)[number], string> = { take: 'rate_request', handPerson: 'status_enquiry', handTeam: 'booking_request', handBack: 'pre_alert', closeHandled: 'document_delivery', closeNotShipment: 'not_shipment', closeDuplicate: 'rate_request', closeNotMarsa: 'status_enquiry', bookReady: 'booking_request', bookGaps: 'booking_request' };
const BODY: Partial<Record<(typeof JOURNEYS)[number], string>> = {
  bookReady: 'Please book 2x40HC from Busan to Hamad Port, ready 5 Dec 2026. Cargo: auto parts, 18 tons in total, 50 cartons. Incoterm FOB.\nShipper: Nova Gear Trading Co Ltd\nConsignee: Qatar Sample Imports WLL\nCR No: 55012',
  bookGaps: 'Please book a container from Busan to Hamad Port. Cargo: auto parts.\nShipper: Delta Polymers Ltd',
};
const LABEL: Record<string, string> = { booking_request: 'Booking request', rate_request: 'Rate request', status_enquiry: 'Status enquiry', booking_request: 'Booking request', pre_alert: 'Pre-alert', document_delivery: 'Documents sent', not_shipment: 'Not about a shipment' };
const ROUTE: Record<string, string | null> = { booking_request: 'sales', rate_request: 'sales', status_enquiry: 'sales', booking_request: 'sales', pre_alert: 'operations', document_delivery: 'operations', not_shipment: null };

async function main() {
  const db = createPool();
  await seedReferenceTables();
  const tenantId = randomUUID();
  await seedTenant(db, tenantId, 'E2E Freight');
  const tx = <T>(fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, tenantId, fn);
  const teamId = await tx(async (t) => (await t.query(`INSERT INTO company_department (tenant_id, name, functions, position) VALUES (app_current_tenant(), 'Sales desk', ARRAY['sales'], 0) RETURNING id`)).rows[0].id as string);
  const mk = async (name: string, role: 'owner' | 'staff') => {
    const email = `${name.toLowerCase()}@e2e.test`;
    const id = await tx((t) => createUser(t, { email, displayName: name, role, password: PASSWORD, verified: true, ...(role === 'staff' ? { departmentId: teamId } : {}) }, 'e2e'));
    await tx((t) => t.query(`UPDATE app_user SET verification_required = false WHERE id = $1`, [id]));
    return { id, email, name };
  };
  const owner = await mk('Owner', 'owner');
  const kim = await mk('Kim', 'staff'), lee = await mk('Lee', 'staff'), sam = await mk('Sam', 'staff');
  const items: Record<string, Record<string, string>> = { en: {}, ar: {} };
  await tx(async (t) => {
    for (const lang of ['en', 'ar'] as const) {
      for (const j of JOURNEYS) {
        // The hand-back journey starts with Kim, who was handed it by the Owner; the take journey starts with Kim (the Owner takes it from her); the rest start with the Owner.
        const own = j === 'handBack' || j === 'take' ? kim.id : owner.id;
        const r = await t.query(
          `INSERT INTO inbound_triage (tenant_id, kind, mail_hash, reason, subject, from_addr, assignee_user_id, handed_from_user_id, intent, priority, owner_set_at, summary, route_function, body_text)
           VALUES (app_current_tenant(), 'inbox', $1, 'e2e', $2, $3, $4, $5, $6, 'normal', now(), $7, $8, $9) RETURNING id`,
          [randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 32), SUBJECTS[lang][j], `customer.${lang}@client.example`, own, j === 'handBack' ? owner.id : null,
            INTENT[j], `${LABEL[INTENT[j]]}: ${SUBJECTS[lang][j]}`, ROUTE[INTENT[j]] ?? null, (BODY[j] ?? null)?.replace('55012', lang === 'en' ? '55012' : '55013') ?? null]);
        items[lang]![j] = r.rows[0].id as string;
        await t.query(`INSERT INTO inbox_item_event (tenant_id, item_id, kind, by_actor) VALUES (app_current_tenant(), $1, 'created', 'system:e2e')`, [r.rows[0].id]);
      }
    }
  });
  // A pair of clients per language that are the same company on paper: the CR number written two ways.
  await tx(async (t) => {
    for (const [lang, cr] of [['en', 'E2E-7001'], ['ar', 'E2E-7002']] as const) {
      for (const [n, num] of [[1, cr], [2, cr.replace('-', ' ')]] as const) {
        const name = `Dup ${lang} Trading ${n === 1 ? 'Alpha' : 'Omega'}`;
        await t.query(`INSERT INTO client (tenant_id, name, name_key, cr_no, created_by) VALUES (app_current_tenant(), $1, lower($1), $2, 'e2e')`, [name, num]);
      }
    }
  });
  // A shipment per language with a booking number, for the port-event and milestone journeys.
  const ships: Record<string, string> = {};
  const sx: Record<string, { shipment: string; job: string }> = {};
  const qj: Record<string, string> = {};
  await tx(async (t) => {
    for (const lang of ['en', 'ar'] as const) {
      const party = lang === 'en' ? 'Quentin Vandermeer' : 'سامي الفارس';
      const sid = (await t.query(`INSERT INTO shipment (tenant_id, reference, direction) VALUES (app_current_tenant(), $1, 'import') RETURNING id`, [`SX-${lang.toUpperCase()}-1`])).rows[0].id as string;
      const jid = (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, direction, hs_code, status) VALUES (app_current_tenant(), $1, 'customs', 'declaration_prep', 'seed', $2, 'sx@client.example', $3, 'import', $4, 'open') RETURNING id`, [`JOB-SX-${lang.toUpperCase()}`, party, sid, lang === 'en' ? '847130000000' : '847140000000'])).rows[0].id as string;
      sx[lang] = { shipment: sid, job: jid };
      ships[lang] = (await t.query(`INSERT INTO shipment (tenant_id, reference, booking_no, bl_no) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [`TRK-${lang.toUpperCase()}-1`, lang === 'en' ? '555100201' : '555100202', lang === 'en' ? 'HBL-E2E-EN' : 'HBL-E2E-AR'])).rows[0].id as string;
    }
  });
  await tx(async (t) => {
    for (const lang of ['en', 'ar'] as const) await t.query(`INSERT INTO client (tenant_id, name, name_key, created_by) VALUES (app_current_tenant(), $1, $2, 'seed')`, [`Notice Client ${lang.toUpperCase()}`, `noticeclient${lang}`]);
  });
  // A freight partner and a job in Sales per language, for the rate sheet and quote journeys.
  await tx(async (t) => {
    await t.query(`INSERT INTO freight_partner (tenant_id, name, kind) VALUES (app_current_tenant(), 'E2E Lines', 'shipping_line')`);
    for (const lang of ['en', 'ar'] as const) {
      qj[lang] = (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, direction, mode, origin_port, origin_country, destination_port, destination_country, container_type, container_count, incoterm, customer_name, customer_email, status)
        VALUES (app_current_tenant(), $1, 'sales', 'sourcing', 'seed', 'import', 'FCL', $2, $3, 'Hamad Port', 'QA', '40HC', 2, 'FOB', 'Quote Customer', 'q@client.example', 'open') RETURNING id`,
        [`JOB-Q-${lang.toUpperCase()}`, lang === 'en' ? 'Jebel Ali' : 'Shanghai', lang === 'en' ? 'AE' : 'CN'])).rows[0].id as string;
    }
  });
  // An emailed AIR enquiry per language, taken through the real inbound handler (rules only: no model), so the browser journey starts from the job the mail made.
  const aj: Record<string, string> = {};
  const AIR_MAIL = {
    en: { subject: 'Urgent air freight quote Incheon to Doha', body: 'Hello, please quote air freight from Incheon Airport to Doha. URGENT.\n3 pallets 120x80x100 cm, 150 kg each\n2 cartons 60x50x40 cm, 25 kg each\nCargo: spare parts. Incoterm FOB.', from: 'air.en@buyer.example' },
    ar: { subject: 'عرض سعر شحن جوي', body: 'نريد عرض سعر لشحن جوي من انشون إلى الدوحة، عاجل. ٣ منصات بأبعاد ١٢٠×٨٠×١٠٠ سم، الوزن الإجمالي ١٢٠٠ كجم. البضاعة: قطع غيار. FOB', from: 'air.ar@buyer.example' },
  } as const;
  for (const lang of ['en', 'ar'] as const) {
    const m = AIR_MAIL[lang];
    const mail = { messageId: `<air-${lang}-${randomUUID()}@buyer.example>`, from: m.from, fromName: 'Air Buyer', to: ['sales@e2e.test'], cc: [], subject: m.subject, body: m.body, date: new Date(), inReplyTo: [], references: [], attachmentNames: [] } as unknown as MailText;
    const out = await handleInboundMail(db, tenantId, mail, { reader: null, now: new Date(), mailbox: { address: owner.email, userId: owner.id } });
    if (out.kind !== 'enquiry') throw new Error(`the seeded air mail was not read as an enquiry (${out.kind})`);
    aj[lang] = out.jobId;
  }
  // Supplier invoices by email: a shipment per language to drop the email on (its references are the ones on the made-up invoices), one job the invoices name ("Your ref J-26-00777") with
  //, an agreed quote (ocean freight 3,600 USD, terminal handling 1,700 QAR) and a haulage cost. (Supplier invoices are always read from the v2 catalogue; the company's v2 setting stays off.)
  // A job in Documentation per language with a document checklist in each state (received, waiting with a next reminder, promised, received with a problem).
  const ck: Record<string, { job: string }> = {};
  await tx(async (t) => {
    for (const lang of ['en', 'ar'] as const) {
      const sid = (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`CK-${lang.toUpperCase()}-1`])).rows[0].id as string;
      const jid = (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, direction, mode, status) VALUES (app_current_tenant(), $1, 'documentation', 'file_opened', 'seed', $2, $3, $4, 'import', 'FCL', 'open') RETURNING id`, [`JOB-CK-${lang.toUpperCase()}`, `Checklist Customer ${lang.toUpperCase()}`, `ck.${lang}@client.example`, sid])).rows[0].id as string;
      await t.query(`INSERT INTO job_followup (tenant_id, job_id) VALUES (app_current_tenant(), $1)`, [jid]);
      const at = (d: number) => new Date(Date.now() + d * 86_400_000);
      const item = (type: string, status: string, f: Record<string, unknown> = {}) => t.query(
        `INSERT INTO job_document_item (tenant_id, job_id, doc_type, status, requested_at, promised_by, promise_quote, received_at, next_followup_at, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, 'seed')`,
        [jid, type, status, f.requested ?? null, f.promised ?? null, f.quote ?? null, f.received ?? null, f.next ?? null]);
      await item('commercial_invoice', 'received', { requested: at(-4), received: at(-2) });
      await item('packing_list', 'requested', { requested: at(-3), next: at(2) });
      await item('final_bill_of_lading', 'promised', { requested: at(-3), promised: at(3).toISOString().slice(0, 10), quote: 'I will send it in 3 days', next: at(4) });
      await item('certificate_of_origin', 'received_problem', { requested: at(-4), next: at(1) });
      ck[lang] = { job: jid };
    }
  });
  // Two Sales jobs per language for the email-template journey, both Kim's. The first has a status update drafted by the system (the real drafting code). On the second, the draft is marked the way the drafting code
  // marks one whose template used a required field with no value (spec.blocked_fields), so the journey can show the block and its removal.
  const tp: Record<string, { job: string; reference: string; blocked: string; blockedReference: string }> = {};
  await tx(async (t) => {
    for (const lang of ['en', 'ar'] as const) {
      const made: Array<{ id: string; reference: string }> = [];
      for (const n of [1, 2]) {
        const reference = `JOB-TP${n}-${lang.toUpperCase()}`;
        const row = (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, direction, mode, origin_port, origin_country, destination_port, destination_country, status, assignee_user_id)
          VALUES (app_current_tenant(), $1, 'sales', 'enquiry', 'seed', $2, $3, 'import', 'FCL', 'Busan', 'KR', 'Hamad', 'QA', 'open', $4) RETURNING *`, [reference, `Template Customer ${lang.toUpperCase()}`, `tp.${lang}@client.example`, kim.id])).rows[0];
        if (!(await draftStatusReply(t, jobRow(row)))) throw new Error('the status update was not drafted');
        made.push({ id: row.id as string, reference });
      }
      await t.query(`UPDATE job_message SET spec = spec || '{"blocked_fields": ["job_number"]}'::jsonb WHERE job_id = $1 AND kind = 'status_update'`, [made[1]!.id]);
      tp[lang] = { job: made[0]!.id, reference: made[0]!.reference, blocked: made[1]!.id, blockedReference: made[1]!.reference };
    }
  });
  const inv: Record<string, string> = {};
  await tx(async (t) => {
    for (const lang of ['en', 'ar'] as const) inv[lang] = (await t.query(`INSERT INTO shipment (tenant_id, reference, booking_no, bl_no) VALUES (app_current_tenant(), $1, 'BKG-SYN-77', 'SWB-SYN-3001') RETURNING id`, [`INV-${lang.toUpperCase()}-1`])).rows[0].id as string;
    const jid = (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, assignee_user_id, direction, mode) VALUES (app_current_tenant(), 'J-26-00777', 'accounts', 'invoicing', 'seed', 'Argus Trading', $1, 'import', 'FCL') RETURNING id`, [owner.id])).rows[0].id as string;
    const partner = (await t.query(`SELECT id FROM freight_partner WHERE name = 'E2E Lines'`)).rows[0].id as string;
    const build = { lines: [
      { section: 'freight', label: 'Ocean freight 40HC', total: 3600, currency: 'USD', source: { sheet: 'S', label: 'v1', line: 2 } },
      { section: 'destination', label: 'Terminal handling charge 40HC', total: 1700, currency: 'QAR', source: { sheet: 'S', label: 'v1', line: 7 } }] };
    const q = (await t.query(`INSERT INTO partner_quote (tenant_id, job_id, partner_id, currency, unit_amount, unit, total_amount, status, confidence, purpose, charges, build) VALUES (app_current_tenant(), $1, $2, 'USD', 3600, 'lump_sum', 3600, 'selected', 'certain', 'freight', '[]', $3) RETURNING id`, [jid, partner, JSON.stringify(build)])).rows[0].id as string;
    await t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [jid, q]);
    await t.query(`INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, created_by) VALUES (app_current_tenant(), $1, 'transport', 'payable', 'Trucking Hamad Port to Doha warehouse', 'Sample Road Haulage', 1400, 'QAR', 'transport', 'seed')`, [jid]);
  });
  // A DEMO company (fictional data, scenario player on): its own Owner, on the internal plan, extraction v2 on.
  const demoTenant = randomUUID();
  await seedTenant(db, demoTenant, 'Gulf Gate Logistics W.L.L (DEMO, fictional data)');
  const dtx = <T>(fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, demoTenant, fn);
  await dtx(async (t) => {
    await t.query(`INSERT INTO company_setting (tenant_id, demo, extraction_v2) VALUES (app_current_tenant(), true, true) ON CONFLICT (tenant_id) DO UPDATE SET demo = true, extraction_v2 = true`);
    await t.query(`INSERT INTO tenant_plan (tenant_id, plan_id, status, changed_by) SELECT app_current_tenant(), id, 'active', 'e2e' FROM plan WHERE code = 'internal' ON CONFLICT DO NOTHING`);
  });
  const demoId = await dtx((t) => createUser(t, { email: 'demo.owner@e2e.test', displayName: 'Demo Owner (fictional)', role: 'owner', password: PASSWORD, verified: true }, 'e2e'));
  await dtx((t) => t.query(`UPDATE app_user SET verification_required = false WHERE id = $1`, [demoId]));
  const demo = { id: demoId, email: 'demo.owner@e2e.test', name: 'Demo Owner (fictional)' };
  // Model usage for the operator's Model cost screen, in a company of its own (the journeys in E2E Freight add counted requests, which would dilute the figure): two priced calls, one unpriced, and
  // One company per module with ONLY that module on, fed by a fictional TMS file, for the standalone journeys (e2e/specs/standalone.spec.ts).
  const solo: Record<string, { email: string }> = {};
  const TMS = 'Job No,Customer,POL,Boxes,Direction,Mode,Commodity,Destination Country,Origin Country\nSOLO-1,Al Waha Trading W.L.L (fictional),Shanghai,2,import,FCL,Ceramic tiles,QA,CN\nSOLO-2,Doha Fresh Foods W.L.L (fictional),Rotterdam,1,import,FCL,Frozen fish,QA,NL\n';
  const ENTRY: Record<string, string> = { sales: 'sales', ops_docs: 'operations', customs: 'customs', transport: 'transport', accounts: 'accounts' };
  for (const m of ['sales', 'ops_docs', 'customs', 'transport', 'accounts'] as const) {
    const t = randomUUID();
    await seedTenant(db, t, `E2E ${m} only`, { modules: [m] });
    const email = `owner.${m}@e2e.test`;
    await withTenant(db, t, async (x) => {
      const id = await createUser(x, { email, displayName: `Owner ${m}`, role: 'owner', password: PASSWORD, verified: true }, 'e2e');
      await x.query(`UPDATE app_user SET verification_required = false WHERE id = $1`, [id]);
      await x.query(`INSERT INTO company_setting (tenant_id, departments_confirmed_at) VALUES (app_current_tenant(), now()) ON CONFLICT (tenant_id) DO UPDATE SET departments_confirmed_at = now()`);
      const conn = await saveConnection(x, 'system:e2e', { name: 'Demo TMS (fictional)', adapter: 'file', mapping: { id: 'Job No', fields: { customer_name: 'Customer', origin_port: 'POL', container_count: 'Boxes', direction: 'Direction', mode: 'Mode', commodity: 'Commodity', destination_country: 'Destination Country', origin_country: 'Origin Country' } }, entryDepartment: ENTRY[m]! });
      await pullConnection(x, await getConnection(x, conn), { env: process.env, fetch, now: new Date(), text: TMS });
    });
    solo[m] = { email };
  }
  // two counted requests, so it is over the ceiling the E2E environment sets (0.005 per request).
  const costId = randomUUID();
  await seedTenant(db, costId, 'E2E Costly Co');
  await withTenant(db, costId, async (t) => {
    const use = (task: string, model: string, i: number, o: number, cost: number | null) => t.query(
      `INSERT INTO llm_usage (tenant_id, task, model, input_tokens, output_tokens, cost, currency, status, at, batch) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 200, now(), false)`, [task, model, i, o, cost, cost === null ? null : 'USD']);
    await use('structure supplier_invoice', 'claude-haiku-5-5', 2000, 300, 0.0007);
    await use('vision_escalation', 'claude-sonnet-5-5', 5000, 400, 0.014);
    await use('classify', 'e2e-unpriced-model', 100, 10, null);
    for (let k = 0; k < 2; k++) await t.query(`INSERT INTO usage_request (tenant_id, dedupe_key, kind, counted, reason, at) VALUES (app_current_tenant(), $1, 'email', true, 'e2e', now())`, [`e2e-cost-${k}`]);
  });
  await createOperator(db, 'operator@e2e.test', 'E2E Operator', 'operator password 123');
  fs.writeFileSync(path.join(root, 'e2e/.state.json'), JSON.stringify({ password: PASSWORD, tenantId, teamId, users: { owner, kim, lee, sam, demo }, ships, sx, qj, aj, ck, tp, inv, items, subjects: SUBJECTS, solo }, null, 2));
  await db.end();
  console.log('e2e seeded');
}
main().catch((e) => { console.error(e); process.exit(1); });
