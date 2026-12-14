// Seeds the e2e database: reference places, one company, an Admin, a plain Owner (policy and reports only: no RFQ work), two coordinators (sara@ holds the seeded RFQs and mailbox, omar@ is the other person)
// and a Manager (mina@; the Managers switch is OFF and nobody is assigned to her: the specs that need her turn it on as the Admin) with known passwords, and the inbox scenarios (RFQ bunches, Possible
// RFQs, urgency; synthetic, test only). The starter place aliases are given to the company by createCompany when the places exist, so the places are loaded first.
import fs from 'node:fs';
import pg from 'pg';
import { acceptInvite, createCompany, createInvite } from '@spot/access';
import { createPool, withTenant } from '@spot/db';
import { addSecondLane, createRfq, markImageRead, raiseCustomerLegReview, upsertQuestionsDraft } from '@spot/intake/service';
import { importList, screenRfq } from '@spot/sanctions/service';
import { loadEnv } from '@spot/db/env';
import { loadUnlocode, parseUnlocodeCsv } from '@spot/db/unlocode';
import { sealedObjectStore, UNLOCODE_SEED_PATH } from '@spot/kernel';
import { createHash } from 'node:crypto';
import { objectStoreFromEnv } from '../packages/storage/src/index.ts';
import { SEEDED_PHOTO } from './seed-files.ts';

loadEnv();
if ((process.env.NODE_ENV ?? '') === 'production') throw new Error('the e2e seed never runs in production');
await loadUnlocode(parseUnlocodeCsv(fs.readFileSync(UNLOCODE_SEED_PATH, 'utf8')).rows, { version: 'e2e-seed', source: 'seed' });
const db = createPool();
// Shanghai (CNSHA) is not in the committed places sample; Hamad (QAHMD) is. The sourcing specs need both as confirmed places.
const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });   // reference places are written by the owner role, not the app's
await owner.connect();
await owner.query(`INSERT INTO ref_unlocode (code, country, name, name_ascii, subdivision, functions, source) VALUES ('CNSHA', 'CN', 'Shanghai', 'Shanghai', 'SH', '12345---', 'e2e') ON CONFLICT (code) DO NOTHING`);
await owner.end();
const c = await createCompany(db, { name: 'E2E Freight', country: 'QA', adminEmail: 'admin@e2e.test' }, 'system:e2e-seed');
await acceptInvite(db, c.inviteToken, 'Ada Admin', 'e2e-admin-password-1');
// the people the Admin would invite. Two-step sign-in is waived for the stack (SPOT_TEST_SKIP_STAFF_MFA in e2e/run.ts); the MFA spec turns it on for itself.
const invite = async (email: string, role: 'owner' | 'coordinator' | 'manager', name: string, password: string, alsoCoordinator = false) => {
  const inv = await withTenant(db, c.tenantId, (tx) => createInvite(tx, email, role, 'system:e2e-seed', new Date(), { alsoCoordinator }));
  await acceptInvite(db, inv.token, name, password);
};
await invite('owner@e2e.test', 'owner', 'Olivia Owner', 'e2e-owner-password-1');
await invite('sara@e2e.test', 'coordinator', 'Sara Coordinator', 'e2e-coordinator-password-1');
await invite('omar@e2e.test', 'coordinator', 'Omar Coordinator', 'e2e-coordinator-password-1');
await invite('mina@e2e.test', 'manager', 'Mina Manager', 'e2e-manager-password-1');
await withTenant(db, c.tenantId, (tx) => tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE email = 'sara@e2e.test'`));   // the Owner named Sara a sanctions reviewer (Omar is not one: only named reviewers clear a match)
// Sara's own mailbox (connected with the manage tier; the mail itself is the fake provider's). Nothing is stored about ordinary mail (decision 13): no ledger rows with senders or subjects.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@e2e.test', 'manage')`, [sara]);
});
// two RFQs whose customer name was made from a mail and is "not confirmed" (one to confirm with a tick, one to correct); their places are confirmed, so "Looks right" can ask the partners
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const name of ['Unconfirmed Click Co en', 'Unconfirmed Edit Co en', 'Unconfirmed Click Co ar', 'Unconfirmed Edit Co ar']) {   // one set per language project: a test changes its own
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed, name_source) VALUES (app_current_tenant(), $1, $2, false, 'domain') RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `c@${name.split(' ')[1]!.toLowerCase()}-${name.split(' ')[3]}.test`]);
    await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
  }
});
// Round 3: one freight partner (China to Qatar, full container) and, per language, an RFQ that is ready for partner requests (customer 'Sourcing Ready en' / 'ar', Shanghai to Hamad confirmed)
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const pid = (await tx.query(
    `INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by) VALUES (app_current_tenant(), 'E2E Seaway Lines', 'e2e seaway lines', 'shipping_line', 'CN', ARRAY['rates@e2e-seaway.test'], 'en', 'Wei Rates', 'system:e2e-seed') RETURNING id`)).rows[0].id as string;
  await tx.query(`INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'FCL', 'CN', 'QA')`, [pid]);
  for (const lang of ['en', 'ar']) {   // one per language project: a spec changes its own
    const name = `Sourcing Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@sourcing-ready-${lang}.test`]);
    await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
  }
});
// Round 4: the company's own tiny list (synthetic) and, per language, two RFQs whose customer's name matches its one entry: one to clear ("not the same party"), one to confirm (the RFQ is stopped)
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const csv = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nE2E-1,individual,Mohammed Al Rashid,محمد الراشد,Abu Rashid,QA,1970-01-01,P1234567,SYNTHETIC test entry: not a real person\n';
  await importList(tx, `system:e2e-seed`, { name: 'E2E Watch', format: 'csv', bytes: new TextEncoder().encode(csv), listDate: yesterday });
  for (const name of ['Mohammed Al Rashid', 'Mohammad Alrashid', 'Muhammed Al Rashid', 'Mohamed Al-Rashid']) {   // en clear, en stop, ar clear, ar stop
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await screenRfq(tx, 'system:e2e-seed', rfq.id, 'manual');
  }
});
// Round 8 (sanctions): per language, an RFQ whose consignee was READ FROM A MAIL (rfq_party, source 'mail'); the parties spec edits the shipper of its own
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Parties Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await tx.query(`INSERT INTO rfq_party (tenant_id, rfq_id, role, name, source, read_by, created_by) VALUES (app_current_tenant(), $1, 'consignee', $2, 'mail', 'rules', 'system:e2e-seed')`, [rfq.id, lang === 'ar' ? 'شركة النور للتجارة' : 'Al Noor Trading LLC']);
  }
});
// Round 4 (compare): per language, an RFQ at "sourcing" with four partner prices (FOB, our customer the buyer): one complete and the cheapest that is complete, one that leaves out the destination
// charges (incomplete), one that expired (not eligible) and one that is dearer. Rows are written by SQL, as the sourcing specs expect.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Compare Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@compare-ready-${lang}.test`]);
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, incoterm: 'FOB', customerRole: 'buyer', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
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
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  await tx.query(`UPDATE mailbox SET send_allowed = true WHERE user_id = $1`, [sara]);
  // the approval specs use their own: 'Approval Send' (approved, then sent), 'Approval Decline' (declined with a reason, then asked again with a note), 'Approval Withdraw' (the coordinator takes the request back) and 'Approval Change' (the terms change, the approval is cancelled)
  for (const kind of ['Quotation Ready', 'Approval Send', 'Approval Decline', 'Approval Withdraw', 'Approval Change', 'Footer Ready']) for (const lang of ['en', 'ar']) {   // 'Footer Ready': the footer spec's own RFQ (a quotation draft and its Send, with the footer)
    const name = `${kind} ${lang}`, slug = kind.toLowerCase().replace(' ', '-');
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@${slug}-${lang}.test`])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@${slug}-${lang}.test`, goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, components, complete, eligible, suggested, rank, valid_until, transit_days, routing, incoterm)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzalcoatl Shipping Partner'], 'USD', 1000, $2, true, true, true, 1, '2099-01-01', 20, 'direct', 'FOB') RETURNING id`,
      [rfq.id, JSON.stringify({ origin: { state: 'not_needed' }, freight: { state: 'priced', amount: 1000, currency: 'USD', from: 'partner' }, destination: { state: 'not_needed' } })])).rows[0].id as string;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfq.id, o]);
  }
});
// Round 8 (payment terms): per language three RFQs with a chosen option (cost 1000 USD) for the payment-terms spec: "Terms Off" (a customer with no terms of its own),
// "Terms None" (the same) and "Terms Ready" (the Owner gave this customer credit of 30 days and a limit of 500 USD). The company switch is OFF here; the spec turns it on and back off.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    for (const [label, own] of [['Terms Off', false], ['Terms None', false], ['Terms Ready', true]] as const) {
      const name = `${label} ${lang}`, slug = `${label.toLowerCase().replace(' ', '-')}-${lang}`;
      const cust = (await tx.query(
        `INSERT INTO customer (tenant_id, name, name_norm, name_confirmed, terms_kind, terms_days, credit_limit, credit_currency, credit_note) VALUES (app_current_tenant(), $1, $2, true, $3, $4, $5, $6, $7) RETURNING id`,
        [name, name.toLowerCase(), own ? 'credit' : null, own ? 30 : null, own ? 500 : null, own ? 'USD' : null, own ? 'Pays late in Ramadan' : null])).rows[0].id as string;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@${slug}.test`])).rows[0].id as string;
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@${slug}.test`, goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      const o = (await tx.query(
        `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, components, complete, eligible, suggested, rank, valid_until, transit_days, routing, incoterm)
         VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzalcoatl Shipping Partner'], 'USD', 1000, $2, true, true, true, 1, '2099-01-01', 20, 'direct', 'FOB') RETURNING id`,
        [rfq.id, JSON.stringify({ origin: { state: 'not_needed' }, freight: { state: 'priced', amount: 1000, currency: 'USD', from: 'partner' }, destination: { state: 'not_needed' } })])).rows[0].id as string;
      await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfq.id, o]);
    }
  }
});
// Round 4 fixes: per language (1) an RFQ at "sourcing" for the incomplete-choice spec (FOB, our customer the buyer): one partner priced the freight only (cheaper, incomplete), one priced the destination too
// (complete); (2) an RFQ at "sourcing" with no price yet, for the hand-entry spec (the boxes of what the typed price covers).
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    for (const kind of ['Incomplete Choice', 'Hand Entry']) {
      const name = `${kind} ${lang}`;
      const slug = kind.toLowerCase().replace(' ', '-');
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@${slug}-${lang}.test`])).rows[0].id as string;
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@${slug}-${lang}.test`, goods: 'ceramic tiles', incoterm: 'FOB', customerRole: 'buyer', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      // hand entry is offered once a request has gone out (decision 78)
      if (kind === 'Hand Entry') await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, sent_at, created_by) SELECT app_current_tenant(), $1, 'partner_request', 'sent', 'partner', emails, 'Rate request', 'Please quote.', id, now() - interval '1 hour', 'system:e2e-seed' FROM freight_partner WHERE name = 'E2E Seaway Lines'`, [rfq.id]);
      if (kind !== 'Incomplete Choice') continue;
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      const dest = JSON.stringify([{ section: 'destination', label: 'THC', currency: 'USD', amount: 300, basis: 'flat', total: 300 }]);
      for (const [partner, charges] of [['Cheap', '[]'], ['Full', dest]] as const) {
        const pname = `E2E Incomplete ${partner} ${lang}`;
        const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@e2e-incomplete-${partner.toLowerCase()}-${lang}.test`])).rows[0].id as string;
        await tx.query(
          `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source, evidence)
           VALUES (app_current_tenant(), $1, $2, $3, 'USD', 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":null}', $4, 'read', $5)`,
          // the sentences the values were read from (Round 7: each value shows the sentence it came from): English, as the partner's mail is
          [rfq.id, lane, pid, charges, JSON.stringify({ price: 'Our all-in rate is USD 1,000 for the whole shipment, port to port.', transit: 'Transit time 28 days.', routing: 'Direct service to Hamad.', coverage: 'port to port' })]);
      }
    }
  }
});
// Round 6 (coverage safeguard): per language two RFQs at "sourcing" (no Incoterm: the freight is what is compared) with ONE partner price whose coverage is not stated: choosing it asks
// "This rate covers delivery to <destination>?" (one RFQ answered Yes, the other No); the coverage is confirmed on EVERY chosen quote, so a third RFQ states door to door with the partner's sentence (pre-answer Yes), a fourth states a stop-short (pre-answer No) and a fifth has limiting words (nothing is pre-answered).
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    for (const kind of ['Coverage Yes', 'Coverage No', 'Coverage Stated', 'Coverage Short', 'Coverage Open']) {
      const name = `${kind} ${lang}`;
      const slug = kind.toLowerCase().replace(' ', '-');
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@${slug}-${lang}.test`])).rows[0].id as string;
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@${slug}-${lang}.test`, goods: 'ceramic tiles', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      const pname = `E2E ${kind} Partner ${lang}`;
      const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@e2e-${slug}-${lang}.test`])).rows[0].id as string;
      await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
         VALUES (app_current_tenant(), $1, $2, $3, 'USD', 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct', $4, '[]', 'read')`, [rfq.id, lane, pid, kind === 'Coverage Stated' ? JSON.stringify({ from: 'door', to: 'door', covers_to: null, text: 'door to door' }) : kind === 'Coverage Open' ? JSON.stringify({ from: 'port', to: 'port', covers_to: null, text: 'port to port' }) : kind === 'Coverage Short' ? JSON.stringify({ from: 'port', to: 'port', covers_to: 'Shanghai', text: 'valid to Shanghai only', limited: true }) : null]);
      // the sentence of the mail the coverage was read from (shown, quoted, in the choose dialog)
      if (kind === 'Coverage Stated' || kind === 'Coverage Short' || kind === 'Coverage Open') await tx.query(`UPDATE partner_quote SET evidence = $2 WHERE rfq_id = $1`, [rfq.id, JSON.stringify({ coverage: kind === 'Coverage Stated' ? 'Our rate is door to door.' : kind === 'Coverage Open' ? (lang === 'ar' ? 'السعر من ميناء إلى ميناء، والنقل اللاحق على حساب المرسل إليه.' : 'Our rate is port to port, THC excluded.') : 'Rate valid to Shanghai only.' })]);
    }
  }
});
// Round 8 (images): per language, "Image Read" holds a price read from a photo (unconfirmed, with its reply and file and the sentence the model transcribed) beside a typed price;
// "Image Unreadable" holds a reply whose file could not be read, so the way in is entering the price by hand.
const store = sealedObjectStore(objectStoreFromEnv(process.env));   // the same object store the API reads from (run.ts points both at the MinIO container), sealed as the API's is (round 5.2)
await store.ensureReady();
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    for (const kind of ['Image Read', 'Image Unreadable']) {
      const name = `${kind} ${lang}`;
      const slug = kind.toLowerCase().replace(' ', '-');
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@${slug}-${lang}.test`])).rows[0].id as string;
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@${slug}-${lang}.test`, goods: 'ceramic tiles', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      const pname = `E2E ${kind} Partner ${lang}`;
      const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@e2e-${slug}-${lang}.test`])).rows[0].id as string;
      const reply = (await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, outcome, read_by, note, received_at) VALUES (app_current_tenant(), $1, $2, 'mail', 'Re: rate', 'See the attached photo.', $3, $4, $5, now()) RETURNING id`,
        [rfq.id, pid, kind === 'Image Read' ? 'quote' : 'nothing', kind === 'Image Read' ? 'model' : null, kind === 'Image Read' ? null : 'This file could not be read: the photo is too blurred to read the numbers. Enter the price by hand.'])).rows[0].id as string;
      const file = (await tx.query(`INSERT INTO partner_reply_file (tenant_id, reply_id, filename, mime_type, bytes, sha256, object_key, status, read_status, read_note) VALUES (app_current_tenant(), $1, 'rates-photo.jpg', 'image/jpeg', $5, $6, $2, 'stored', $3, $4) RETURNING id`,
        [reply, `partner-replies/${c.tenantId}/${reply}/rates-photo.jpg`, kind === 'Image Read' ? 'read' : 'not_read', kind === 'Image Read' ? null : 'not read: the photo is too blurred to read the numbers', SEEDED_PHOTO.length, createHash('sha256').update(SEEDED_PHOTO).digest('hex')])).rows[0].id as string;
      await store.put(`partner-replies/${c.tenantId}/${reply}/rates-photo.jpg`, SEEDED_PHOTO, 'image/jpeg');   // the product's key shape: a sealed file is bound to its company
      if (kind === 'Image Unreadable') continue;
      await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, reply_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source, confidence, evidence, read_from_image, image_files)
         VALUES (app_current_tenant(), $1, $2, $3, $4, 'USD', 800, 'lump_sum', 800, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":"port to port"}', $7, 'read', 'unsure', $5, true, $6)`,
        // round 4.0: the image's own lines add up (650 + 150 = the all-in 800: rule 7 (b)), and a second reading gave the transit time otherwise (evidence two_readings)
        [rfq.id, lane, pid, reply, JSON.stringify({ price: 'Shanghai to Hamad USD 800 lump sum', from_image: 'Transcribed by the model from an image: there is no text to check the figures against', two_readings: 'transit_days' }), JSON.stringify([{ id: file, filename: 'rates-photo.jpg' }]),
          JSON.stringify([{ section: 'freight', label: 'All in', currency: 'USD', amount: 800, basis: 'flat', all_in: true }, { section: 'freight', label: 'O/F', currency: 'USD', amount: 650, basis: 'flat', part: true }, { section: 'freight', label: 'BAF', currency: 'USD', amount: 150, basis: 'flat', part: true }])]);
      const p2 = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [`E2E Image Typed ${lang}`, `e2e image typed ${lang}`, `rates@e2e-image-typed-${lang}.test`])).rows[0].id as string;
      await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
         VALUES (app_current_tenant(), $1, $2, $3, 'USD', 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":"port to port"}', '[]', 'read')`, [rfq.id, lane, p2]);
    }
  }
});
// Round 5: the bell. Per language, the Owner has one alert of each kind (the first one about an RFQ, so the link can be followed); the alerts spec makes its own fresh ones too.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const rfq = (await tx.query(`SELECT id, reference FROM rfq ORDER BY created_at LIMIT 1`)).rows[0] as { id: string; reference: string } | undefined;
  for (const lang of ['en', 'ar']) {
    for (const [i, [kind, text]] of ([['rfq_new', 'a new RFQ for you.'], ['mail_on_rfq', 'a new mail arrived on this RFQ.'], ['partner_replied', 'E2E Seaway Lines sent a quote.'], ['sanctions', 'A possible sanctions match is waiting for review.']] as const).entries()) {
      await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text, created_at) VALUES (app_current_tenant(), $1, $2, $3, $4, now() - ($5 || ' minutes')::interval)`, [sara, kind, i === 0 ? (rfq?.id ?? null) : null, `${rfq?.reference ?? 'RFQ-0'}: ${text}`, String(i + (lang === 'ar' ? 10 : 0))]);
    }
  }
});
// Round 5 (customer answers): per language, three RFQs with the customer's answers already read (SQL, as the specs expect): one with a "yes with a condition" and a change proposal (containers 1 to 3) to apply,
// one with a proposal to dismiss, and one paused after the customer asked to cancel (to confirm). No mail text exists anywhere: only what each mail was read as.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    for (const kind of ['apply', 'dismiss', 'cancel']) {
      const name = `Answer ${kind} ${lang}`;
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@answer-${kind}-${lang}.test`]);
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      const intent = kind === 'cancel' ? 'cancel' : kind === 'apply' ? 'change' : 'counter';
      const ans = (await tx.query(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by) VALUES (app_current_tenant(), $1, $2, 'rules') RETURNING id`, [rfq.id, intent])).rows[0].id as string;
      if (kind !== 'cancel') await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, answer_id, kind, changes) VALUES (app_current_tenant(), $1, $2, 'change', $3)`, [rfq.id, ans, JSON.stringify({ containers: { from: 1, to: 3 } })]);
      else {
        await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, answer_id, kind) VALUES (app_current_tenant(), $1, $2, 'cancel')`, [rfq.id, ans]);
        await tx.query(`UPDATE rfq SET status = 'paused', paused_by = 'system:automation', paused_at = now(), pause_reason = 'The customer asked to cancel.' WHERE id = $1`, [rfq.id]);
      }
    }
  }
});
// Round 5 (after sending): per language, open RFQs for the outcome spec (one to lose, one to win with a SENT quotation so the hand-over links show, one to pause and cancel) and closed RFQs for the
// archive spec (a won one with its accepted quotation, a lost one, one to reopen). Rows are written by SQL; nothing is sent.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const quoteFor = async (rfqId: string, status: string) => {
    const pname = `E2E Outcome Partner ${rfqId.slice(0, 6)}`;
    const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@${rfqId.slice(0, 6)}-outcome.test`])).rows[0].id as string;
    const pq = (await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, source, status) VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 'lump_sum', 1000, 28, 'hand', 'selected') RETURNING id`, [rfqId, pid])).rows[0].id as string;
    const o = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, routing, transit_days) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[$2::uuid], ARRAY[$3], 'USD', 1000, true, 'direct', 28) RETURNING id`, [rfqId, pq, pname])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, created_by, sent_at) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 1000, 12, 1120, $3, '2099-01-01', 'en', $4, $3, now())`, [rfqId, o, sara, status]);
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'awaiting' WHERE id = $1`, [rfqId, o]);
  };
  for (const lang of ['en', 'ar']) {
    for (const [kind, closed] of [['Outcome Lost', null], ['Outcome Won', null], ['Outcome Pause', null], ['After Won', null], ['After Won Skip', null], ['Archive Won', 'won'], ['Archive Lost', 'lost'], ['Archive Reopen', 'cancelled']] as const) {
      const name = `${kind} ${lang}`;
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@${kind.toLowerCase().replace(' ', '-')}-${lang}.test`])).rows[0].id as string;
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      if (kind === 'Outcome Won') await quoteFor(rfq.id, 'sent');
      if (kind.startsWith('After Won')) {
        // round 2.3 (After Won): a SENT quotation with one partner, and the shipper and consignee as the customer's mail named them (source 'mail': a person checks them once on the Booking card)
        await quoteFor(rfq.id, 'sent');
        await tx.query(`INSERT INTO rfq_party (tenant_id, rfq_id, role, name, country, address_text, source, created_by) VALUES (app_current_tenant(), $1, 'shipper', 'Hanbo Manufacturing Ltd', 'CN', '12 Harbour Road, Ningbo', 'mail', 'system:e2e-seed'), (app_current_tenant(), $1, 'consignee', 'Doha Imports LLC', 'QA', 'Salwa Road, Doha', 'mail', 'system:e2e-seed')`, [rfq.id]);
      }
      if (closed === 'won') await quoteFor(rfq.id, 'accepted');
      if (closed) {
        await tx.query(`UPDATE rfq SET status = $2, stage = 'closed', closed_at = now(), won_at = CASE WHEN $2 = 'won' THEN now() END, lost_at = CASE WHEN $2 = 'lost' THEN now() END, lost_reason = CASE WHEN $2 = 'lost' THEN 'price' END WHERE id = $1`, [rfq.id, closed]);
        await tx.query(`INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, reason_code, how, recorded_by) VALUES (app_current_tenant(), $1, $2, CASE WHEN $2 = 'lost' THEN 'price' WHEN $2 = 'cancelled' THEN 'customer_cancelled' WHEN $2 = 'expired' THEN 'no_response' END, 'hand', 'system:e2e-seed')`, [rfq.id, closed]);
      }
    }
  }
});
// Round 5 (destination tariff and the ambiguous figure): per language (1) an RFQ at "sourcing", FOB, our customer the buyer, 2 x 40HC Shanghai to Doha, with one partner price that leaves the destination
// out, and a tariff line for Doha (our THC, USD 120 per container: the destination is filled "our tariff"); (2) an RFQ at "sourcing" with a partner reply read as two options (3.700 is 3.7 or 3,700).
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  await tx.query(`INSERT INTO destination_tariff (tenant_id, locode, mode, equipment_key, label, amount, currency, basis, valid_from, created_by) VALUES (app_current_tenant(), 'QADOH', 'FCL', '40HC', 'Terminal handling', 120, 'USD', 'per_container', '2020-01-01', 'system:e2e-seed')`);
  for (const lang of ['en', 'ar']) {
    for (const kind of ['Tariff Ready', 'Ambiguous Figure', 'Blank Currency']) {
      const name = `${kind} ${lang}`;
      const slug = kind.toLowerCase().replace(' ', '-');
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@${slug}-${lang}.test`]);
      const tariff = kind === 'Tariff Ready';
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, incoterm: 'FOB', customerRole: 'buyer', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: tariff ? 'Doha' : 'Hamad', destLocode: tariff ? 'QADOH' : 'QAHMD', equipment: { containerType: '40HC', count: 2 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      const pname = `E2E ${kind} Partner ${lang}`;
      const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@e2e-${slug}-${lang}.test`])).rows[0].id as string;
      if (tariff) {
        const qid = (await tx.query(
          `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
           VALUES (app_current_tenant(), $1, $2, $3, 'USD', 900, 'lump_sum', 900, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":null}', '[]', 'read') RETURNING id`, [rfq.id, lane, pid])).rows[0].id as string;
        // round 5.0 (DESTINATION-CHARGES.md row E1): a port-to-port rate does not say whether the port's charges are included, so a person is asked; this RFQ is about the tariff fill, so the
        // answer a person gives ("Not included: add our tariff") is recorded here, as packages/quoting/test/dest-answer-kit.ts does
        await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfq.id, JSON.stringify([{ field: 'dest_charges', option_id: '00000000-0000-0000-0000-000000000000', quote_ids: [qid], answer: 'not_included', by: 'system:e2e-seed', at: '2026-01-01T00:00:00.000Z', destination: 'Doha', basis: 'person' }])]);
      } else if (kind === 'Blank Currency') {
        // a rate table with no currency stated: the rows are offered blank and the person sets the currency
        const note = JSON.stringify({ why: 'no currency', reason: 'needs_currency', options: [
          { currency: '', unit_amount: 1150, unit: 'per_container', label: 'Shanghai to Hamad, 40HC (the lane asked)', evidence: 'Hamad Port 1,150' }, { currency: '', unit_amount: 940, unit: 'per_container', label: 'Shanghai to Hamad, 20GP' }] });
        await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, outcome, read_by, note) VALUES (app_current_tenant(), $1, $2, 'pasted', 'Rate', 'Hamad Port 1,150', 'options', 'model', $3)`, [rfq.id, pid, note]);
      } else {
        const note = JSON.stringify({ why: 'two readings', reason: 'ambiguous_figure', options: [
          { currency: 'USD', unit_amount: 3.7, unit: 'per_container', label: '3.700 (three point seven)' }, { currency: 'USD', unit_amount: 3700, unit: 'per_container', label: '3,700 (three thousand seven hundred)' }] });
        await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, outcome, read_by, note) VALUES (app_current_tenant(), $1, $2, 'pasted', 'Rate', 'USD 3.700 per container', 'options', 'rules', $3)`, [rfq.id, pid, note]);
      }
    }
  }
});
// Round 6 (exchange rates): per language a STALE rate (20 days old) in a currency of its own (EGP in English, JOD in Arabic: a spec only touches its own language's data) and an RFQ at "sourcing"
// with one partner price in that currency, so the comparison shows the stale-rate warning on a row that still ranks.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const old = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
  for (const lang of ['en', 'ar']) {
    const cur = lang === 'en' ? 'EGP' : 'JOD';
    await tx.query(`INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by, source_note) VALUES (app_current_tenant(), $1, 'USD', $2, $3, $4, 'e2e seed')`, [cur, lang === 'en' ? 0.02 : 1.41, old, sara]);
    const name = `Fx Stale ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@fx-stale-${lang}.test`]);
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
    const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
    const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [`E2E Fx Partner ${lang}`, `e2e fx partner ${lang}`, `rates@e2e-fx-${lang}.test`])).rows[0].id as string;
    await tx.query(
      `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
       VALUES (app_current_tenant(), $1, $2, $3, $4, 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":null}', '[]', 'read')`, [rfq.id, lane, pid, cur]);
  }
});
// Round 7 (reason links): per language an RFQ at "sourcing" with one partner price in a currency that has NO exchange rate (CHF in English, SEK in Arabic), so the comparison shows the no_rate reason with its link.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const cur = lang === 'en' ? 'CHF' : 'SEK';   // a currency with NO exchange rate: the comparison says so (the no_rate reason)
    const name = `Reason Link ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@reason-link-${lang}.test`]);
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
    const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
    const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [`E2E Reason Partner ${lang}`, `e2e reason partner ${lang}`, `rates@e2e-reason-${lang}.test`])).rows[0].id as string;
    await tx.query(
      `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
       VALUES (app_current_tenant(), $1, $2, $3, $4, 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":null}', '[]', 'read')`, [rfq.id, lane, pid, cur]);
  }
});
// Round 6 (rate sheets): per language an ACTIVE FCL sheet "E2E Shanghai FCL <lang>" (Shanghai to Hamad, USD 2,400 per 40HC in English and 1,500 per 20GP in Arabic: each language's RFQ matches only its own sheet,
// plus a destination THC of 300 per container) and an RFQ at "sourcing" for 2 containers of that size on that lane (FOB, our customer the buyer), so "Use my rate sheets" makes a labelled quote the comparison can complete.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const sheet = (await tx.query(
      `INSERT INTO rate_sheet (tenant_id, name, mode, currency, valid_from, valid_to, version, status, created_by, activated_at) VALUES (app_current_tenant(), $1, 'FCL', 'USD', '2026-01-01', '2099-12-31', 1, 'active', 'system:e2e-seed', now()) RETURNING id`, [`E2E Shanghai FCL ${lang}`])).rows[0].id as string;
    const size = lang === 'en' ? '40HC' : '20GP';
    await tx.query(`INSERT INTO rate_line (tenant_id, sheet_id, line_no, section, origin_locode, dest_locode, equipment_key, basis, amount, transit_days, label) VALUES (app_current_tenant(), $1, 2, 'freight', 'CNSHA', 'QAHMD', $2, 'per_container', $3, 24, 'Ocean freight')`, [sheet, size, lang === 'en' ? 2400 : 1500]);
    await tx.query(`INSERT INTO rate_surcharge (tenant_id, sheet_id, line_no, kind, section, applies_to, label, amount, basis, currency) VALUES (app_current_tenant(), $1, 3, 'surcharge', 'destination', 'all', 'THC', 300, 'per_container', 'USD')`, [sheet]);
    const name = `Sheet Ready ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@sheet-ready-${lang}.test`]);
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, incoterm: 'FOB', customerRole: 'buyer', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: size, count: 2 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  }
});
// Round 7 (two lanes): one partner that covers both lanes (China to Qatar by sea, Qatar to Qatar by road), and per language (1) a two-lane RFQ ready for partner requests ('Two Lane Draft')
// and (2) a two-lane RFQ at "sourcing" with a partner price that waits for a person to say which lane it covers ('Two Lane Quote').
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), 'E2E Both Lanes', 'e2e both lanes', 'agent', 'QA', ARRAY['rates@e2e-bothlanes.test'], 'en', 'system:e2e-seed') RETURNING id`)).rows[0].id as string;
  await tx.query(`INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'FCL', 'CN', 'QA'), (app_current_tenant(), $1, 'FTL', 'QA', 'QA')`, [pid]);
  for (const lang of ['en', 'ar']) {
    for (const kind of ['Draft', 'Quote']) {
      const name = `Two Lane ${kind} ${lang}`;
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@two-lane-${kind.toLowerCase()}-${lang}.test`]);
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
      await addSecondLane(tx, 'system:e2e-seed', rfq.id, { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1 } });
      if (kind === 'Quote') {
        await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
        await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, source, needs_lane) VALUES (app_current_tenant(), $1, $2, 'USD', 1500, 'per_container', 1500, 'hand', true)`, [rfq.id, pid]);
      }
    }
  }
});
// Round 7 (the second-lane review): per language three sea RFQs at "sourcing": a partner price that stops at Jebel Ali with its open review (answered "one lane is enough" in one spec, "add a lane" in the other)
// and a customer's own mail that names a second leg.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    for (const kind of ['Stops One', 'Stops Add', 'Leg']) {
      const name = `Review ${kind} ${lang}`;
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2)`, [cust, `buyer@review-${kind.toLowerCase().replace(' ', '-')}-${lang}.test`]);
      const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, incoterm: 'FOB', customerRole: 'buyer', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: null, note: null } });
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      if (kind === 'Leg') { await raiseCustomerLegReview(tx, rfq.id, 'by sea to Jebel Ali, then truck to Doha'); continue; }
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [`E2E Short ${kind} ${lang}`, `e2e short ${kind.toLowerCase()} ${lang}`, `rates@short-${kind.toLowerCase().replace(' ', '-')}-${lang}.test`])).rows[0].id as string;
      const q = (await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, source)
         VALUES (app_current_tenant(), $1, $2, $3, 'USD', 800, 'lump_sum', 800, 25, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":"Jebel Ali","text":"Rate to Jebel Ali only"}', 'read') RETURNING id`, [rfq.id, lane, pid])).rows[0].id as string;
      await tx.query(`INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, stops_at_locode, evidence_text, state) VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, 'AEJEA', 'Rate to Jebel Ali only', 'open')`, [rfq.id, q, q]);
    }
  }
});
// Round 7 (compare across lanes): per language a two-lane RFQ at "sourcing" (no Incoterm: the freight is compared) with a lane-1 price, a lane-2 price and a through price (each states where it stops, so
// choosing asks nothing). Compared: the pair (USD 1,200 + USD 400 = USD 1,600) is the suggestion, the through rate (USD 1,900) is dearer.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Two Lane Compare ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@two-lane-compare-${lang}.test`])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@two-lane-compare-${lang}.test`, goods: 'ceramic tiles', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await addSecondLane(tx, 'system:e2e-seed', rfq.id, { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1 } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
    const lanes = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfq.id])).rows.map((r) => r.id as string);
    const quotes: Array<[string, string[], number, number, string]> = [['Han River', [lanes[0]!], 1200, 21, '{"from":"port","to":"port","covers_to":null,"text":null}'], ['Gulf Haulage', [lanes[1]!], 400, 6, '{"from":"door","to":"door","covers_to":null,"text":null}'], ['Global Through', lanes, 1900, 30, '{"from":"port","to":"door","covers_to":null,"text":null}']];
    for (const [partner, ids, total, transit, coverage] of quotes) {
      const pname = `E2E Lanes ${partner} ${lang}`;
      const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'agent', 'QA', ARRAY[$3], 'en', 'system:e2e-seed') RETURNING id`, [pname, pname.toLowerCase(), `rates@e2e-lanes-${partner.toLowerCase().replace(' ', '-')}-${lang}.test`])).rows[0].id as string;
      await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, lane_ids, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
         VALUES (app_current_tenant(), $1, $2, $3, $4, 'USD', $5, 'lump_sum', $5, $6, '2099-01-01', 'direct', $7, '[]', 'read')`, [rfq.id, ids[0], ids, pid, total, transit, coverage]);
    }
  }
});
// Round 8 (customer enquiry as an image): per language, "Image Rfq" is an RFQ made from a scanned request (Shanghai to Hamad, 1 x 40HC): every field read from the image is flagged, with the sentence
// the model transcribed for it and the file, and nobody has confirmed it yet. Partner requests wait; the spec confirms it. (No model is called: the rows are written here.)
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Image Rfq ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, `buyer@image-rfq-${lang}.test`])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'common_mailbox', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: `buyer@image-rfq-${lang}.test`, goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    const line = 'Please quote 1 x 40HC ceramic tiles from Shanghai to Hamad FOB';
    const f = (n: string, value: string | number) => ({ name: n, value, evidence: line, attachmentId: 'request-scan.jpg', filename: 'request-scan.jpg' }) as never;
    await markImageRead(tx, rfq.id, [f('mode', 'FCL'), f('origin', 'Shanghai'), f('destination', 'Hamad'), f('container_type', '40HC'), f('container_count', 1), f('goods', 'ceramic tiles'), f('incoterm', 'FOB')], 'system:e2e-seed');
  }
});
// The attachment beside the values read: per language one RFQ whose mail is in the Owner's mailbox and one whose mail the mailbox no longer has (the fake fetch of E2E_FAKE_MAIL answers "e2e-" ids).
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const box = (await tx.query(`SELECT id FROM mailbox WHERE user_id = $1 LIMIT 1`, [sara])).rows[0].id as string;
  for (const lang of ['en', 'ar']) for (const kind of ['image', 'gone']) {
    const name = `Attach ${kind} ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const ledger = (await tx.query(`INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref, outcome, reason, finished_at) VALUES (app_current_tenant(), $1, $2, now(), $3, 'rfq', 'seed', now()) RETURNING id`, [box, `seed-attach-${kind}-${lang}`, `e2e-${kind}-${lang}`])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'own_mailbox', actor: 'system:e2e-seed', customerId: cust, sourceMailboxId: box, sourceLedgerId: ledger, goods: 'tiles', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await markImageRead(tx, rfq.id, [{ name: 'origin', value: 'Shanghai', evidence: '1 x 40HC from Shanghai to Hamad', attachmentId: 'request-scan.jpg', filename: 'request-scan.jpg' } as never], 'system:e2e-seed');
  }
});
// Aqeel: per language, one RFQ of the Owner's with a draft of questions to the customer (the send card).
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Aqeel Send ${lang}`;
    const email = `buyer@aqeel-send-${lang}.test`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, email])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: email, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    // the Owner has confirmed the customer's address (0031: an address that is not the verified sender is refused by Send until a person confirms it)
    await tx.query(`UPDATE rfq SET open_questions = $2, customer_email_confirmed_at = now(), customer_email_confirmed_by = $3 WHERE id = $1`, [rfq.id, JSON.stringify([{ field: 'goods', text: 'What are the goods?' }]), sara]);
    if (!(await upsertQuestionsDraft(tx, rfq.id, 'system:e2e-seed'))) throw new Error('no questions draft for the Aqeel seed');
  }
});
// Aqeel polish: per language, an RFQ of the Owner's with a partner's reply, so a follow-up with the person's own note can be drafted.
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Aqeel Polish ${lang}`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
    const partner = `E2E Polish Partner ${lang}`;
    const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], $4, 'system:e2e-seed') RETURNING id`, [partner, partner.toLowerCase(), `rates@e2e-polish-${lang}.test`, lang])).rows[0].id as string;
    await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, outcome, read_by) VALUES (app_current_tenant(), $1, $2, 'pasted', 'Rate', 'We will come back to you.', 'nothing', NULL)`, [rfq.id, pid]);
  }
});
// Owner item 2 (0031): an address that is not the verified sender of a mail is refused by Send until a person confirms it. The RFQs seeded above stand for addresses a person
// already checked, so they are confirmed here; the "Address Check" RFQs below are not, for e2e/specs/customer-address.spec.ts.
await withTenant(db, c.tenantId, async (tx) => {
  await tx.query(`UPDATE rfq SET customer_email_confirmed_at = now() WHERE customer_email IS NOT NULL AND customer_email_confirmed_at IS NULL`);
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  for (const lang of ['en', 'ar']) {
    const name = `Address Check ${lang}`, email = `buyer@address-check-${lang}.test`;
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Contact', $2) RETURNING id`, [cust, email])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'paste', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: email, customerEmailSource: 'pasted', mentionedEmails: [`x@y-${lang}.example`], goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, components, complete, eligible, suggested, rank, valid_until, transit_days, routing, incoterm)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Address Check Partner'], 'USD', 1000, $2, true, true, true, 1, '2099-01-01', 20, 'direct', 'FOB') RETURNING id`,
      [rfq.id, JSON.stringify({ origin: { state: 'not_needed' }, freight: { state: 'priced', amount: 1000, currency: 'USD', from: 'partner' }, destination: { state: 'not_needed' } })])).rows[0].id as string;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfq.id, o]);
  }
});
// Round 11 (the journeys, e2e/specs/journeys.spec.ts): the company's COMMON mailbox (read-only, never polled here: the worker's test inbox delivers the mails), a coordinator with her own
// mailbox allowed to send (through the fake door), a road haulier for the UAE to Qatar, and a list of two synthetic entries the sanctions journey's consignee matches (one per language).
// Nothing else: every RFQ of the journeys is made by a mail through the real intake.
const k = await withTenant(db, c.tenantId, (tx) => createInvite(tx, 'khalid@e2e.test', 'coordinator', 'system:e2e-seed'));
await acceptInvite(db, k.token, 'Khalid Coordinator', 'e2e-coordinator-password-2');
await withTenant(db, c.tenantId, async (tx) => {
  const khalid = (await tx.query(`SELECT id FROM app_user WHERE email = 'khalid@e2e.test'`)).rows[0].id as string;
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), (SELECT id FROM app_user WHERE email = 'admin@e2e.test'), 'common', 'imap', 'rfq@e2e.test')`);
  // the Owner's one mailbox sends for every spec and journey of both languages within minutes: the company's hourly cap (30 to start with) is raised, as a busy company may (1 to 500)
  await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@e2e.test', send_hourly_cap = 200`);
  // MARSA supplies no markup figure (decision 19): a new company has NO default markup. The e2e company's Owner SETS one, as policy (12 %), so the specs that price at the default have it;
  // e2e/specs/quotation.spec.ts clears it through the policy for the "no default markup" case and puts it back.
  await tx.query(`UPDATE company_setting SET default_margin_pct = 12`);
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'khalid@e2e.test', true)`, [khalid]);
  // the inbox spec (e2e/specs/inbox.spec.ts): Sara's mailbox is connected with the manage tier (above), Omar's for reading only; the mail itself is the fake provider's (apps/api/src/modules/inbox/fake-inbox.ts)
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier) VALUES (app_current_tenant(), (SELECT id FROM app_user WHERE email = 'omar@e2e.test'), 'personal', 'microsoft', 'omar@e2e.test', 'read')`);   // a Microsoft 365 mailbox on the read tier: the consent journey (e2e/specs/inbox-compose.spec.ts) allows managing it through the fake Microsoft sign-in (fake-inbox.ts)
  // the app registers a mailbox's company when it is connected through the screens (the inbox finds the company through it); these were inserted directly, so they are registered here
  await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) SELECT id, tenant_id FROM mailbox WHERE address IN ('sara@e2e.test', 'omar@e2e.test', 'rfq@e2e.test') ON CONFLICT DO NOTHING`);
  const road = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by) VALUES (app_current_tenant(), 'E2E Gulf Road Haulage', 'e2e gulf road haulage', 'haulier', 'AE', ARRAY['dispatch@e2e-gulfroad.test'], 'en', 'Rashed Dispatch', 'system:e2e-seed') RETURNING id`)).rows[0].id as string;
  await tx.query(`INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'FTL', 'AE', 'QA')`, [road]);
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const csv = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nJ-1,entity,Varkonyi Zelmar Trading LLC,,,HU,,,SYNTHETIC test entry: not a real company\nJ-2,entity,Kestrel Oberwald Shipping LLC,,,AT,,,SYNTHETIC test entry: not a real company\n';
  await importList(tx, `system:e2e-seed`, { name: 'E2E Journeys Watch', format: 'csv', bytes: new TextEncoder().encode(csv), listDate: yesterday });
  // the review screens spec (e2e/specs/review-screens.spec.ts): a list of its own, two synthetic consignees (one per language), so no other spec's clearing of a match touches it
  const reviewCsv = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nR-1,entity,Zorvath Quillen Trading LLC,,,HU,,,SYNTHETIC test entry: not a real company\nR-2,entity,Dravik Montell Shipping LLC,,,AT,,,SYNTHETIC test entry: not a real company\n';
  await importList(tx, `system:e2e-seed`, { name: 'E2E Review Screens Watch', format: 'csv', bytes: new TextEncoder().encode(reviewCsv), listDate: yesterday });
});

// ── the inbox scenarios (e2e/specs/inbox-rfq.spec.ts; the mail itself is the fake provider's, apps/api/src/modules/inbox/fake-inbox.ts: ids `<uid base>+n`, English 100s, Arabic 200s) ──
// Per language: (1) a BUNCH: an RFQ with a customer mail and a partner reply in Sara's inbox, a sent mail found by its Message-ID, a mail in Omar's mailbox (a colleague's: no content) and a mail
// the mailbox no longer has; the customer waited 2 days; (2) a stored Possible RFQ (strong) and a quiet one (probably not); (3) two RFQs for the mood check.
// The mails to make an RFQ from and to say "not for us" to carry live signs (their subjects), so they need no row at all.
const imapRef = (uid: number) => `1:${uid}`;
await withTenant(db, c.tenantId, async (tx) => {
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const saraBox = (await tx.query(`SELECT id FROM mailbox WHERE address = 'sara@e2e.test'`)).rows[0].id as string;
  const omarBox = (await tx.query(`SELECT id FROM mailbox WHERE address = 'omar@e2e.test'`)).rows[0].id as string;
  const mk = async (name: string, email: string) => {
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
    const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Buyer', $2) RETURNING id`, [cust, email])).rows[0].id as string;
    const rfq = await createRfq(tx, { source: 'inside_mail', actor: 'system:e2e-seed', customerId: cust, contactId: contact, customerEmail: email, goods: 'ceramic tiles', incoterm: 'FOB', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } }, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } });
    await tx.query(`UPDATE rfq SET created_at = now() - interval '5 days' WHERE id = $1`, [rfq.id]);
    return rfq;
  };
  const ref = (rfqId: string, box: string, providerId: string | null, messageId: string | null, role: string, direction: 'in' | 'out', ago: string) => tx.query(
    `INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, message_id_header, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, now() - $7::interval)`, [rfqId, box, providerId, messageId, role, direction, ago]);
  // a known partner's answer that no RFQ holds (decision 41): stored as codes only (the mail itself is the oldest of the list: fake-inbox.ts)
  for (const b of [100, 200]) {
    await tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, received_at, reason, signs) VALUES (app_current_tenant(), $1, $2, 'other', now(), 'It needs a person.', ARRAY['known_partner','partner_reply_unlinked'])`, [saraBox, imapRef(b + 14)]);
  }
  for (const [lang, b] of [['en', 100], ['ar', 200]] as const) {
    const bunch = await mk(`Bunch Trading ${lang}`, `buyer@bunch-${lang}.test`);
    await ref(bunch.id, saraBox, imapRef(b + 1), null, 'customer', 'in', '2 days 1 hour');
    await ref(bunch.id, saraBox, imapRef(b + 2), null, 'partner', 'in', '1 day');
    await ref(bunch.id, saraBox, null, `<bunch-sent-${lang}@e2e.test>`, 'sent', 'out', '1 day 2 hours');
    await ref(bunch.id, omarBox, imapRef(b + 3), null, 'inside', 'in', '2 days 6 hours');
    await ref(bunch.id, saraBox, imapRef(b + 4), null, 'customer', 'in', '3 days');
    // two Possible RFQs the intake stored (no sender, no subject: a rule code and the sign codes)
    await tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, received_at, reason, signs) VALUES (app_current_tenant(), $1, $2, 'unreadable', now(), 'It could not be read as an enquiry, but it may be one.', ARRAY['route', 'price_ask'])`, [saraBox, imapRef(b + 12)]);
    await tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, received_at, reason, signs, label, model_kind) VALUES (app_current_tenant(), $1, $2, 'unreadable', now(), 'It could not be read as an enquiry, but it may be one.', ARRAY['route'], 'probably_not_rfq', 'partner_rates')`, [saraBox, imapRef(b + 13)]);
    // urgency and mood: an RFQ whose customer later writes urgently, and one whose customer writes calmly (the spec delivers the mails through the worker's test inbox)
    for (const [kind, uid] of [['urgent', 20], ['calm', 21]] as const) {
      const r = await mk(`Mood ${kind} ${lang}`, `buyer@mood-${kind}-${lang}.test`);
      await ref(r.id, saraBox, imapRef(b + uid), null, 'customer', 'in', '3 hours');
    }
  }
});
// the ask-once questions (decision 18) are answered for every seeded person, with what the product did before they existed, so that no other spec meets a question; choices.spec.ts clears them for its own checks
await withTenant(db, c.tenantId, async (tx) => {
  for (const [key, value] of [['cc_common', 'yes'], ['footer_on_replies', 'all'], ['quotation_routing', 'hide'], ['draft_language_unknown', 'en']] as const)
    await tx.query(`INSERT INTO user_choice (tenant_id, user_id, key, value) SELECT app_current_tenant(), id, $1, $2 FROM app_user WHERE role = 'coordinator' OR also_coordinator ON CONFLICT DO NOTHING`, [key, value]);
});
console.log('e2e seed: places, company, owner@e2e.test, sara@e2e.test, the inbox scenarios');
await db.end();
