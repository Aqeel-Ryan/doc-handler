// Seeds the e2e database: reference places, one company, an Owner and a coordinator with known passwords, and two cards under "Mail that needs a person"
// (synthetic, test only). The starter place aliases are given to the company by createCompany when the places exist, so the places are loaded first.
import fs from 'node:fs';
import pg from 'pg';
import { acceptInvite, createCompany, createInvite } from '@spot/access';
import { createPool, withTenant } from '@spot/db';
import { createRfq } from '@spot/intake/service';
import { importList, screenRfq } from '@spot/sanctions/service';
import { loadEnv } from '@spot/db/env';
import { loadUnlocode, parseUnlocodeCsv } from '@spot/db/unlocode';
import { UNLOCODE_SEED_PATH } from '@spot/kernel';

loadEnv();
if ((process.env.NODE_ENV ?? '') === 'production') throw new Error('the e2e seed never runs in production');
await loadUnlocode(parseUnlocodeCsv(fs.readFileSync(UNLOCODE_SEED_PATH, 'utf8')).rows, { version: 'e2e-seed', source: 'seed' });
const db = createPool();
// Shanghai (CNSHA) is not in the committed places sample; Hamad (QAHMD) is. The sourcing specs need both as confirmed places.
const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });   // reference places are written by the owner role, not the app's
await owner.connect();
await owner.query(`INSERT INTO ref_unlocode (code, country, name, name_ascii, subdivision, functions, source) VALUES ('CNSHA', 'CN', 'Shanghai', 'Shanghai', 'SH', '12345---', 'e2e') ON CONFLICT (code) DO NOTHING`);
await owner.end();
const c = await createCompany(db, { name: 'E2E Freight', country: 'QA', ownerEmail: 'owner@e2e.test' }, 'system:e2e-seed');
await acceptInvite(db, c.inviteToken, 'Olivia Owner', 'e2e-owner-password-1');
const inv = await withTenant(db, c.tenantId, (tx) => createInvite(tx, 'sara@e2e.test', 'coordinator', 'system:e2e-seed'));
await acceptInvite(db, inv.token, 'Sara Coordinator', 'e2e-coordinator-password-1');
await withTenant(db, c.tenantId, async (tx) => {
  for (const [kind, from, subject, reason] of [
    ['inside_other', 'boss@e2e.test', 'FYI lunch', 'From inside the company and not a request or a forward.'],
    ['unreadable', 'zed@carriers.test', 'Need a price', 'It could not be read as an enquiry, but it may be one.'],
  ]) await tx.query(`INSERT INTO triage_item (tenant_id, kind, from_addr, subject, received_at, reason) VALUES (app_current_tenant(), $1, $2, $3, now(), $4)`, [kind, from, subject, reason]);
  // a card the classifier labelled: it stays, shows the label and sorts last (the newest card of all, to prove the sort is by label first)
  await tx.query(`INSERT INTO triage_item (tenant_id, kind, from_addr, subject, received_at, reason, label, model_kind) VALUES (app_current_tenant(), 'unreadable', 'rates@seaway.test', 'New rates effective 1 Dec', now(), 'It names a route and cargo, but could not be read as an enquiry.', 'probably_not_rfq', 'partner_rates')`);
});
// "Mail not read as RFQs": two noise rows per language project (an invoice and a thank-you), with no mailbox, so "Make an RFQ from it" is disabled on them
await withTenant(db, c.tenantId, async (tx) => {
  for (const lang of ['en', 'ar']) {
    for (const [i, from, subject, reason] of [
      [1, `billing-${lang}@invoices.test`, `Invoice 4471 ${lang}`, 'an invoice or receipt, not an enquiry'],
      [2, `thanks-${lang}@carriers.test`, `Thank you ${lang}`, 'not an enquiry (a thank-you with no request)'],
    ] as const) await tx.query(
      `INSERT INTO inbound_ledger (tenant_id, message_key, from_addr, subject, received_at, outcome, reason, finished_at) VALUES (app_current_tenant(), $1, $2, $3, now(), 'noise', $4, now())`,
      [`${lang === 'en' ? 'e' : 'a'}${i}`.padEnd(64, '0'), from, subject, reason]);
  }
});
// two RFQs whose customer name was made from a mail and is "not confirmed" (one to confirm with a click, one to correct)
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const name of ['Unconfirmed Click Co en', 'Unconfirmed Edit Co en', 'Unconfirmed Click Co ar', 'Unconfirmed Edit Co ar']) {   // one set per language project: a test changes its own
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed, name_source) VALUES (app_current_tenant(), $1, $2, false, 'domain') RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `c@${name.split(' ')[1]!.toLowerCase()}-${name.split(' ')[3]}.test`]);
    await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: null, destText: 'Hamad', destLocode: null, equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
  }
});
// Round 3: one freight partner (China to Qatar, full container) and, per language, an RFQ that is ready for partner requests (customer 'Sourcing Ready en' / 'ar', Shanghai to Hamad confirmed)
await withTenant(db, c.tenantId, async (tx) => {
  const owner = (await tx.query(`SELECT id FROM app_user WHERE email = 'owner@e2e.test'`)).rows[0].id as string;
  const pid = (await tx.query(
    `INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by) VALUES (app_current_tenant(), 'E2E Seaway Lines', 'e2e seaway lines', 'shipping_line', 'CN', ARRAY['rates@e2e-seaway.test'], 'en', 'Wei Rates', 'system:e2e-seed') RETURNING id`)).rows[0].id as string;
  await tx.query(`INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'FCL', 'CN', 'QA')`, [pid]);
  for (const lang of ['en', 'ar']) {   // one per language project: a spec changes its own
    const name = `Sourcing Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@sourcing-ready-${lang}.test`]);
    await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: owner, how: 'own_mailbox', note: null } });
  }
});
// Round 4: the company's own tiny list (synthetic) and, per language, two RFQs whose customer's name matches its one entry: one to clear ("not the same party"), one to confirm (the RFQ is stopped)
await withTenant(db, c.tenantId, async (tx) => {
  const owner = (await tx.query(`SELECT id FROM app_user WHERE email = 'owner@e2e.test'`)).rows[0].id as string;
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const csv = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nE2E-1,individual,Mohammed Al Rashid,محمد الراشد,Abu Rashid,QA,1970-01-01,P1234567,SYNTHETIC test entry: not a real person\n';
  await importList(tx, `user:${owner}`, { name: 'E2E Watch', format: 'csv', bytes: new TextEncoder().encode(csv), listDate: yesterday });
  for (const name of ['Mohammed Al Rashid', 'Mohammad Alrashid', 'Muhammed Al Rashid', 'Mohamed Al-Rashid']) {   // en clear, en stop, ar clear, ar stop
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: owner, how: 'own_mailbox', note: null } });
    await screenRfq(tx, 'system:e2e-seed', rfq.id, 'manual');
  }
});
// Round 4 (compare): per language, an RFQ at "sourcing" with four partner prices (FOB, our customer the buyer): one complete and the cheapest that is complete, one that leaves out the destination
// charges (incomplete), one that expired (not eligible) and one that is dearer. Rows are written by SQL, as the sourcing specs expect.
await withTenant(db, c.tenantId, async (tx) => {
  const owner = (await tx.query(`SELECT id FROM app_user WHERE email = 'owner@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Compare Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@compare-ready-${lang}.test`]);
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, incoterm: 'FOB', customerRole: 'buyer', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: owner, how: 'own_mailbox', note: null } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
    const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
    const dest = (amount: number) => JSON.stringify([{ section: 'destination', label: 'THC', currency: 'USD', amount, basis: 'flat', total: amount }]);
    for (const [partner, total, charges, valid] of [['Alpha', 1000, dest(300), '2099-01-01'], ['Beta', 900, '[]', '2099-01-01'], ['Gamma', 1100, dest(100), '2020-01-01'], ['Delta', 1300, dest(100), '2099-01-01']] as const) {
      const pname = `E2E Compare ${partner} ${lang}`;
      const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@e2e-compare-${partner.toLowerCase()}-${lang}.test`])).rows[0].id as string;
      await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
         VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 28, $5, 'direct', '{"from":"port","to":"port","covers_to":null,"text":null}', $6, 'read')`, [rfq.id, lane, pid, total, valid, charges]);
    }
  }
});
// Round 4: per language an RFQ with a CHOSEN, complete, eligible option (cost 1000 USD, a partner with a distinctive name) so the quotation spec starts at step 3, and the Owner's own mailbox allowed to send
// (the e2e stack sends through the fake door: nothing leaves the machine).
await withTenant(db, c.tenantId, async (tx) => {
  const owner = (await tx.query(`SELECT id FROM app_user WHERE email = 'owner@e2e.test'`)).rows[0].id as string;
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'owner@e2e.test', true)`, [owner]);
  for (const lang of ['en', 'ar']) {
    const name = `Quotation Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@quotation-ready-${lang}.test`])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@quotation-ready-${lang}.test`, goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: owner, how: 'own_mailbox', note: null } });
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, components, complete, eligible, suggested, rank, valid_until, transit_days, routing, incoterm)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzalcoatl Shipping Partner'], 'USD', 1000, $2, true, true, true, 1, '2099-01-01', 20, 'direct', 'FOB') RETURNING id`,
      [rfq.id, JSON.stringify({ origin: { state: 'not_needed' }, freight: { state: 'priced', amount: 1000, currency: 'USD', from: 'partner' }, destination: { state: 'not_needed' } })])).rows[0].id as string;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfq.id, o]);
  }
});
console.log('e2e seed: places, company, owner@e2e.test, sara@e2e.test, two cards');
await db.end();
