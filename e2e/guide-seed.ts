// The seed of the GUIDE TEST stack (tools/dev/gui-driver.ts; E2E_SEED points e2e/run.ts here): a small freight company with the people a coordinator meets, and nothing else, so a tester working from the
// user guides alone sees a believable inbox and not the 100-odd scenario RFQs of e2e/seed.ts. Synthetic, test only (the fake mail provider's own messages, apps/api/src/modules/inbox/fake-inbox.ts, still fill the mailbox).
//   people:    admin@e2e.test, owner@e2e.test, sara@e2e.test, omar@e2e.test (coordinators), mina@e2e.test (manager)
//   customers: Al Noor Trading (known: ahmed@alnoor-trading.test)
//   partners:  Seaway Lines (FCL, China to Qatar), Consol Express (LCL, China to Qatar), Skyline Air Cargo (AIR, China to Qatar)
import fs from 'node:fs';
import pg from 'pg';
import { acceptInvite, createCompany, createInvite } from '@spot/access';
import { createPool, withTenant } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { loadUnlocode, parseUnlocodeCsv } from '@spot/db/unlocode';
import { UNLOCODE_SEED_PATH } from '@spot/kernel';
import { importList } from '@spot/sanctions/service';

loadEnv();
if ((process.env.NODE_ENV ?? '') === 'production') throw new Error('the guide-test seed never runs in production');
{ const dbName = new URL(process.env.DATABASE_URL ?? 'postgres://x/none').pathname.replace(/^\//, ''); if (!/^spot_(e2e|speed)/.test(dbName)) throw new Error(`the guide-test seed refuses the database "${dbName}": only a throwaway database (spot_e2e* or spot_speed*)`); }
await loadUnlocode(parseUnlocodeCsv(fs.readFileSync(UNLOCODE_SEED_PATH, 'utf8')).rows, { version: 'e2e-seed', source: 'seed' });
const db = createPool();
const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await owner.connect();
for (const [code, country, name, sub] of [['CNSHA', 'CN', 'Shanghai', 'SH'], ['CNPVG', 'CN', 'Shanghai Pudong Airport', 'SH']] as const)
  await owner.query(`INSERT INTO ref_unlocode (code, country, name, name_ascii, subdivision, functions, source) VALUES ($1, $2, $3, $3, $4, $5, 'e2e') ON CONFLICT (code) DO NOTHING`, [code, country, name, sub, code === 'CNSHA' ? '12345---' : '----4---']);
await owner.end();
const c = await createCompany(db, { name: 'Gulf Example Freight', country: 'QA', adminEmail: 'admin@e2e.test' }, 'system:guide-seed');
await acceptInvite(db, c.inviteToken, 'Ada Admin', 'e2e-admin-password-1');
const invite = async (email: string, role: 'owner' | 'coordinator' | 'manager', name: string, password: string) => {
  const inv = await withTenant(db, c.tenantId, (tx) => createInvite(tx, email, role, 'system:guide-seed', new Date(), { alsoCoordinator: false }));
  await acceptInvite(db, inv.token, name, password);
};
await invite('owner@e2e.test', 'owner', 'Olivia Owner', 'e2e-owner-password-1');
await invite('sara@e2e.test', 'coordinator', 'Sara Coordinator', 'e2e-coordinator-password-1');
await invite('omar@e2e.test', 'coordinator', 'Omar Coordinator', 'e2e-coordinator-password-1');
await invite('mina@e2e.test', 'manager', 'Mina Manager', 'e2e-manager-password-1');
await withTenant(db, c.tenantId, async (tx) => {
  await tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE email = 'sara@e2e.test'`);
  const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
  const omar = (await tx.query(`SELECT id FROM app_user WHERE email = 'omar@e2e.test'`)).rows[0].id as string;
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@e2e.test', 'manage', true)`, [sara]);
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier) VALUES (app_current_tenant(), $1, 'personal', 'microsoft', 'omar@e2e.test', 'read')`, [omar]);
  await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), (SELECT id FROM app_user WHERE email = 'admin@e2e.test'), 'common', 'imap', 'rfq@e2e.test')`);
  await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@e2e.test', send_hourly_cap = 200, default_margin_pct = 12`);
  await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) SELECT id, tenant_id FROM mailbox WHERE address IN ('sara@e2e.test', 'omar@e2e.test', 'rfq@e2e.test') ON CONFLICT DO NOTHING`);
  // the known customer (its name is confirmed; a mail from its contact is matched to it)
  const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), 'Al Noor Trading', 'al noor trading', true) RETURNING id`)).rows[0].id as string;
  await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Ahmed Saleh', 'ahmed@alnoor-trading.test')`, [cust]);
  // the partners (one per mode)
  for (const [name, kind, country, email, contact, mode] of [
    ['Seaway Lines', 'shipping_line', 'CN', 'rates@seaway-lines.test', 'Wei Rates', 'FCL'], ['Consol Express', 'nvocc', 'CN', 'quotes@consol-express.test', 'Lin Quotes', 'LCL'], ['Skyline Air Cargo', 'airline', 'CN', 'sales@skyline-air.test', 'Mei Sales', 'AIR'],
  ] as const) {
    const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, ARRAY[$5], 'en', $6, 'system:guide-seed') RETURNING id`, [name, name.toLowerCase(), kind, country, email, contact])).rows[0].id as string;
    await tx.query(`INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, $2, 'CN', 'QA')`, [pid, mode]);
  }
  // Possible RFQs the intake stored for Sara (the mails themselves are the fake provider's: "(stored en)" and "(quiet en)"; the "(make en)" and "(not for us en)" mails carry live signs and need no row)
  const saraBox = (await tx.query(`SELECT id FROM mailbox WHERE address = 'sara@e2e.test'`)).rows[0].id as string;
  await tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, received_at, reason, signs) VALUES (app_current_tenant(), $1, '1:112', 'unreadable', now(), 'It could not be read as an enquiry, but it may be one.', ARRAY['route', 'price_ask'])`, [saraBox]);
  await tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, received_at, reason, signs, label, model_kind) VALUES (app_current_tenant(), $1, '1:113', 'unreadable', now(), 'It could not be read as an enquiry, but it may be one.', ARRAY['route'], 'probably_not_rfq', 'partner_rates')`, [saraBox]);
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const csv = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nG-1,entity,Varkonyi Zelmar Trading LLC,,,HU,,,SYNTHETIC test entry: not a real company\n';
  await importList(tx, 'system:guide-seed', { name: 'Guide Test Watch', format: 'csv', bytes: new TextEncoder().encode(csv), listDate: yesterday });
});
console.log('guide seed: places, company, people, mailboxes, one customer, three partners');
await db.end();
