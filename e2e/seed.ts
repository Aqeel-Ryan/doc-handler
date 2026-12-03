// Seeds the e2e database: reference places, one company, an Owner and a coordinator with known passwords, and two cards under "Mail that needs a person"
// (synthetic, test only). The starter place aliases are given to the company by createCompany when the places exist, so the places are loaded first.
import fs from 'node:fs';
import pg from 'pg';
import { acceptInvite, createCompany, createInvite } from '@spot/access';
import { createPool, withTenant } from '@spot/db';
import { createRfq } from '@spot/intake/service';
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
console.log('e2e seed: places, company, owner@e2e.test, sara@e2e.test, two cards');
await db.end();
