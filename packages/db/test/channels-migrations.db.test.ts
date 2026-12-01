import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { migrate } from '../src/migrate.ts';

loadEnv();
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
let c: pg.Client;
beforeAll(async () => { await migrate(); c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await c.connect(); });
afterAll(async () => { await c.end(); });

const exists = async (t: string) => !!(await c.query(`SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = $1`, [t])).rows[0];
const hasCol = async (t: string, col: string) => !!(await c.query(`SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, [t, col])).rows[0];

it('0058 to 0061 roll back and apply again, in a transaction that is never committed', async () => {
  await c.query('BEGIN');
  try {
    await c.query(read('rollback/0061_drop_whatsapp_link.down.sql'));
    expect(await exists('whatsapp_link')).toBe(true);
    expect(await exists('whatsapp_seen')).toBe(true);
    await c.query(read('rollback/0060_channel_grants.down.sql'));
    await c.query(read('rollback/0059_channels.down.sql'));
    await c.query(read('rollback/0058_drop_agent_prototype.down.sql'));
    // back to the state before: the agent tables exist, empty, and the channel pieces are gone
    expect(await exists('agent_case')).toBe(true);
    expect(await exists('agent_decision')).toBe(true);
    expect(await exists('channel_seen')).toBe(false);
    expect(await hasCol('channel_message', 'decision_id')).toBe(true);
    expect(await hasCol('channel_message', 'shipment_id')).toBe(false);
    expect(await hasCol('company_setting', 'agent_prototype')).toBe(true);
    expect(Number((await c.query(`SELECT count(*) AS n FROM agent_decision`)).rows[0].n)).toBe(0);
    // and forward again
    await c.query(read('migrations/0058_drop_agent_prototype.sql'));
    await c.query(read('migrations/0059_channels.sql'));
    await c.query(read('migrations/0060_channel_grants.sql'));
    await c.query(read('migrations/0061_drop_whatsapp_link.sql'));
    expect(await exists('whatsapp_link')).toBe(false);
    expect(await exists('whatsapp_link_code')).toBe(false);
    expect(await exists('whatsapp_seen')).toBe(false);
    expect(await exists('agent_case')).toBe(false);
    expect(await exists('agent_decision')).toBe(false);
    expect(await exists('channel_seen')).toBe(true);
    expect(await hasCol('channel_message', 'decision_id')).toBe(false);
    expect(await hasCol('channel_message', 'shipment_id')).toBe(true);
    expect(await hasCol('company_setting', 'agent_prototype')).toBe(false);
  } finally { await c.query('ROLLBACK'); }
  expect(await exists('agent_case')).toBe(false); // the real database is untouched
});

it('the kept tables are all still there', async () => {
  for (const t of ['person_channel', 'channel_registry', 'channel_link_token', 'channel_message', 'chat_intake', 'channel_seen']) expect(await exists(t), t).toBe(true);
});

it('0062 to 0091 roll back and apply again, newest first (each rollback assumes the later ones are already undone)', async () => {
  const later = ['0091_llm_usage', '0090_expected_documents', '0089_trial_warnings', '0088_demo_company', '0087_inbound_address', '0086_billing', '0085_notice_delivery', '0084_invoice_intake', '0083_phase8', '0082_mmsi_confirmation', '0081_port_aliases', '0080_qatar_rules_seed_fix', '0079_quote_branding', '0078_rate_build_columns', '0077_rate_sheets_quotes', '0076_leg_mmsi', '0075_rules_provenance', '0074_sanctions_officer', '0073_customs_sanctions', '0072_customer_whatsapp', '0071_estimates_ais_notices', '0070_milestones_port', '0069_client_merge_log', '0068_bookings', '0067_chase', '0066_inbox_item_kind', '0065_inbox_summary_chase', '0064_inbox_visibility'];
  await c.query('BEGIN');
  try {
    // Newest first: 0108 removes the handover introductions, whose kind the older constraint does not know. The owner role is subject to row-level security, which would hide other companies' rows from that DELETE; inside this never-committed transaction it is switched off for the table.
    await c.query('ALTER TABLE job_message NO FORCE ROW LEVEL SECURITY');
    // 0131 first of all: its tables point at purchase_invoice, which an older rollback drops (and its rollback removes supplementary invoices, which row-level security would hide from the owner role)
    await c.query('ALTER TABLE customer_invoice NO FORCE ROW LEVEL SECURITY');
    // The guards of 0128-0131 refuse to remove what people made, and the other tests of this run have made some: clear it here, inside this transaction that is rolled back (the guards themselves are tested in rollback-guards.db.test.ts).
    for (const t of ['customer_invoice', 'purchase_invoice', 'purchase_invoice_line', 'purchase_invoice_finding', 'supplier_bank', 'job_supplier_ref', 'supplier_request_draft', 'ai_suggestion', 'country_profile_version', 'customs_declaration']) await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`);
    await c.query('UPDATE customs_declaration SET profile_version_id = NULL');
    await c.query('DELETE FROM customer_invoice WHERE supplementary');
    await c.query('DELETE FROM purchase_invoice');
    await c.query('DELETE FROM supplier_bank'); await c.query('DELETE FROM job_supplier_ref'); await c.query('DELETE FROM ai_suggestion');
    await c.query("DELETE FROM country_profile_version WHERE created_by <> 'system:migration'");
    // 0133 before 0131: its guard refuses to drop a saved contact, a typed conflict resolution, a bank confirmation reason or a sent request (tested in rollback-guards.db.test.ts); clear those here, in this never-committed transaction
    for (const t of ['supplier_contact', 'hub_conflict']) await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`);
    await c.query('DELETE FROM supplier_contact'); await c.query('DELETE FROM supplier_request_draft'); await c.query("DELETE FROM hub_conflict WHERE resolution = 'edited'");
    await c.query(read('rollback/0133_supplier_contacts_requests.down.sql'));
    expect(await exists('supplier_contact')).toBe(false);
    await c.query(read('rollback/0131_supplier_invoice_checks.down.sql'));
    // 0122 next: it widened the kinds of a customs declaration, and the older constraint does not know them (its rollback puts those rows back to import)
    await c.query('ALTER TABLE customs_declaration NO FORCE ROW LEVEL SECURITY');
    // 0122's guard refuses a regime chosen by hand, a free-zone or temporary-admission declaration and the columns it drops when they hold values (tested with data in rollback-guards.db.test.ts); the other tests of this run made some: clear it here
    for (const t of ['declaration_header', 'declaration_line']) await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`);
    await c.query(`UPDATE customs_declaration SET kind = 'import', kind_manual = false WHERE kind IN ('temporary_admission', 'free_zone_entry', 'free_zone_release') OR kind_manual`);
    await c.query('UPDATE declaration_header SET zone_name = NULL, admission_until = NULL'); await c.query('UPDATE declaration_line SET duty_paid_in = NULL, duty_paid_proof = NULL');
    await c.query(read('rollback/0122_regimes.down.sql'));
    await c.query(read('rollback/0109_document_followups.down.sql'));
    await c.query(read('rollback/0108_handover_email.down.sql'));
    for (const m of later) await c.query(read(`rollback/${m}.down.sql`));
    await c.query(read('rollback/0063_inbox_items.down.sql'));
    expect(await exists('inbox_item_event')).toBe(false);
    expect(await exists('mail_sort_shadow')).toBe(false);
    expect(await hasCol('inbound_triage', 'closed_reason')).toBe(false);
    expect(await hasCol('inbound_mail', 'intent')).toBe(false);
    await c.query(read('rollback/0062_evidence.down.sql'));
    expect(await exists('extraction_example')).toBe(false);
    await c.query(read('migrations/0062_evidence.sql'));
    await c.query(read('migrations/0063_inbox_items.sql'));
    for (const m of [...later].reverse()) await c.query(read(`migrations/${m}.sql`));
    expect(await exists('inbox_item_event')).toBe(true);
    expect(await hasCol('inbound_triage', 'body_text')).toBe(true);
    expect(await hasCol('job_message', 'chase_of')).toBe(true);
    expect(await exists('booking')).toBe(true);
  } finally {
    await c.query('ROLLBACK');
  }
});

it('0064 rolls back and applies again (policies and one function only)', async () => {
  const policies = async () => Number((await c.query(`SELECT count(*) AS n FROM pg_policies WHERE policyname LIKE 'shipment_visibility_%' AND tablename IN ('inbound_triage', 'inbound_mail', 'inbox_item_event')`)).rows[0].n);
  await c.query('BEGIN');
  try {
    expect(await policies()).toBe(9);
    await c.query(read('rollback/0064_inbox_visibility.down.sql'));
    expect(await policies()).toBe(0);
    await c.query(read('migrations/0064_inbox_visibility.sql'));
    expect(await policies()).toBe(9);
  } finally {
    await c.query('ROLLBACK');
  }
});
