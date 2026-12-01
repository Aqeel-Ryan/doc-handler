import { expect } from 'vitest';
import { createPool, type Db } from '@marsa/db';

/**
 * The generic leak check: how many rows every company has in EVERY table that carries a tenant_id (found from the catalogue, so a table added tomorrow is covered the day it is migrated).
 * Read with the owner role inside a transaction that is always rolled back, with row-level security switched off for the count (the same way rollback-guards.db.test.ts does), so every company's rows are seen.
 * Take one before and one after a company's work: nothing may change for any OTHER company, and the company's own changes may only be in tables its modules (or the shared core) own.
 */
export type Snapshot = Map<string, Map<string, number>>; // table -> tenant -> rows
export interface Change { table: string; tenant: string; before: number; after: number }

let owner: Db | null = null;
const ownerPool = () => (owner ??= createPool(process.env.DATABASE_OWNER_URL));
export const closeOwner = async () => { await owner?.end(); owner = null; };

export async function tenantTables(): Promise<string[]> {
  const c = await ownerPool().connect();
  try {
    return (await c.query(`SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name) WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE' ORDER BY 1`)).rows.map((r) => r.t as string);
  } finally { c.release(); }
}

export async function snapshot(): Promise<Snapshot> {
  const c = await ownerPool().connect();
  const out: Snapshot = new Map();
  try {
    await c.query('BEGIN');
    const tables = (await c.query(`SELECT c.relname AS t, c.relforcerowsecurity AS f FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'tenant_id') ORDER BY 1`)).rows as Array<{ t: string; f: boolean }>;
    for (const x of tables) if (x.f) await c.query(`ALTER TABLE "${x.t}" NO FORCE ROW LEVEL SECURITY`);
    for (const x of tables) {
      const per = new Map<string, number>();
      for (const r of (await c.query(`SELECT tenant_id::text AS tenant, count(*)::int AS n FROM "${x.t}" GROUP BY tenant_id`)).rows) per.set(String(r.tenant), Number(r.n));
      out.set(x.t, per);
    }
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
  return out;
}

/** Every (table, company) whose row count differs between the two snapshots. */
export function changes(before: Snapshot, after: Snapshot): Change[] {
  const out: Change[] = [];
  for (const [table, per] of after) {
    const was = before.get(table) ?? new Map<string, number>();
    for (const tenant of new Set([...per.keys(), ...was.keys()])) {
      const b = was.get(tenant) ?? 0, a = per.get(tenant) ?? 0;
      if (a !== b) out.push({ table, tenant, before: b, after: a });
    }
  }
  return out;
}

// ── the tables: the shared core, and each module's own. A table that gains rows for a company must be one of these two; one in neither is named by the failure. ──
export const CORE: ReadonlySet<string> = new Set([
  'tenant', 'tenant_counter', 'tenant_plan', 'tenant_entitlement', 'tenant_directory', 'company_setting', 'company_department', 'app_user', 'auth_session', 'auth_credential', 'auth_one_time', 'auth_token', 'auth_mfa_challenge', 'user_mfa', 'user_recovery_code',
  'audit_entry', 'audit_chain', 'audit_chain_head', 'audit_chain_checkpoint', 'approval', 'config_change', 'platform_audit', 'llm_usage', 'ai_suggestion', 'reference_counter', 'public_holiday',
  'job', 'job_event', 'job_message', 'job_mail', 'job_thread', 'job_field_source', 'job_followup', 'job_handoff', 'job_handover', 'job_outside_note', 'job_advance', 'job_charge', 'job_document_item', 'job_supplier_ref', 'deadline',
  'client', 'client_alias', 'client_merge', 'party', 'entity_alias', 'shipment', 'shipment_contact', 'shipment_participant', 'shipment_leg', 'shipment_milestone', 'leg_container', 'leg_time_history',
  'document', 'document_version', 'document_also', 'extracted_field', 'extraction', 'extraction_example', 'finding', 'review_task', 'verification_result', 'ingest_envelope', 'inbound_mail', 'inbound_triage', 'inbox_item_event', 'mail_link', 'mail_message', 'mail_unmatched', 'mail_sort_shadow',
  'mailbox', 'mailbox_registry', 'outbound_message', 'message_draft', 'notice_delivery', 'notice_pref', 'notification_template', 'user_task', 'user_alert', 'alert_rule', 'module_warning', 'scheduled_action', 'saved_view', 'custom_field', 'custom_value', 'followup_setting',
  'hub_connection', 'hub_conflict', 'hub_external_ref', 'hub_outbound', 'hub_source_rule', 'hub_sync_log', 'tms_config', 'tms_push', 'country_profile_version', 'company_vat_number', 'email_template', 'email_template_version', 'user_email_signature', 'tenant_customs_country', 'purge_record', 'trial_erasure', 'usage_request', 'change_request', 'pairing_decision',
  'channel_registry', 'channel_link_token', 'channel_message', 'person_channel', 'inbound_address', 'alex_message', 'chat_intake', 'billing_invoice', 'service_account', 'report_snapshot', 'scheduled_report', 'calibration_event', 'rule_override', 'rule_tenant_state', 'suppressed_candidate',
]);
/** Hauliers are freight partners, and their prices and replies are partner quotes and replies: the one table set Sales and Transport use alike (the five reply routes are open to either, see docs/plans/MODULES-STANDALONE.md). */
export const SALES_AND_TRANSPORT = ['freight_partner', 'partner_quote', 'partner_reply', 'partner_reply_attachment'];
export const OWN: Record<'ops_docs' | 'sales' | 'transport' | 'accounts' | 'customs', ReadonlySet<string>> = {
  ops_docs: new Set(['booking', 'booking_event', 'booking_line', 'doc_checklist_template', 'doc_deadline_rule', 'doc_deadline_hit', 'lane_checklist', 'late_request', 'prenotification', 'prenotification_change', 'eta_report', 'port_event', 'port_config', 'port_alias', 'tracking_flag', 'container_return', 'job_free_time', 'release_chain', 'replacement_proposal', 'shipment_expected_document']),
  sales: new Set([...SALES_AND_TRANSPORT, 'partner_lane', 'customer_quote', 'margin_rule', 'rate_sheet', 'rate_line', 'rate_surcharge', 'sales_coordinator_assignment', 'customer_instruction', 'ais_reading']),
  transport: new Set([...SALES_AND_TRANSPORT, 'transport_order', 'haulier_area']),
  customs: new Set(['customs_audit_settings', 'customs_check', 'customs_declaration', 'customs_rule', 'customs_rule_set', 'customs_settings', 'customs_valuation', 'declaration_audit', 'declaration_audit_check', 'declaration_guarantee', 'declaration_header', 'declaration_line', 'declaration_reassessment', 'declaration_status_event', 'destination_tariff', 'broker_authorisation', 'sanction_entry', 'sanction_hit', 'sanction_list', 'sanction_screening', 'customer_product']),
  accounts: new Set(['customer_invoice', 'invoice_payment', 'purchase_invoice', 'purchase_invoice_line', 'purchase_invoice_finding', 'invoice_intake', 'supplier_bank', 'supplier_contact', 'supplier_request_draft', 'payment_request', 'payment_limit', 'expected_disbursement']),
};


/** The leak check itself: what changed between two snapshots, for the company that worked and for everyone else. */
export function assertNoLeak(before: Snapshot, after: Snapshot, tenant: string, mine: keyof typeof OWN) {
  const all = changes(before, after);
  expect(all.filter((x) => x.tenant !== tenant), 'another company\u2019s rows changed while this company worked').toEqual([]);
  const own = all.filter((x) => x.tenant === tenant);
  expect(own.filter((x) => !CORE.has(x.table) && !OWN[mine].has(x.table)).map((x) => `${x.table} +${x.after - x.before}`), `tables that are neither the shared core's nor ${mine}'s gained rows`).toEqual([]);
  expect(own.length, 'the flow left a trace in the tables').toBeGreaterThan(5);
}
