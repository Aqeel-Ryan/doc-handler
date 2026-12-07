-- 0062: three settings are retired by the owner's rulings of 7 Dec 2026 (decisions 54, 55, 56). Each value is first written to the audit log, company by company, so nothing is lost silently
-- (migration 0050's way: one entry per company, actor system:migration); then the column is dropped. To undo: add the column back and read the value from the audit entry's data.from.
--  * company_setting.credit_cost_pct_per_30 (decision 54: the markup never moves because of credit). One entry per company that HAD a value: settings.credit_cost_removed, data {from}.
--  * company_setting.quote_valid_days (decision 56: a quotation's validity defaults to the partner's; MARSA supplies no validity of its own). One entry per company: settings.quote_valid_days_removed, data {from}.
--  * company_setting.payment_terms_new_customer (decision 55: nothing is pre-selected; the new-customer kind has no use now and nothing else read it). One entry per company: settings.payment_terms_new_customer_removed, data {from}.
-- The CHECK constraints on the columns (company_setting_credit_cost_ck and the two inline ones) go with the columns.
-- Rows of EVERY company are touched: company by company (company_directory has no row-level security), as migrations 0038 and 0050 do.
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
    SELECT s.tenant_id, 'system:migration', 'settings.credit_cost_removed', 'settings', NULL, jsonb_build_object('from', s.credit_cost_pct_per_30, 'reason', 'decision 54: the markup never moves because of credit')
      FROM company_setting s WHERE s.credit_cost_pct_per_30 IS NOT NULL;
    INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
    SELECT s.tenant_id, 'system:migration', 'settings.quote_valid_days_removed', 'settings', NULL, jsonb_build_object('from', s.quote_valid_days, 'reason', 'decision 56: a quotation''s validity defaults to the partner''s; MARSA supplies none')
      FROM company_setting s;
    INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
    SELECT s.tenant_id, 'system:migration', 'settings.payment_terms_new_customer_removed', 'settings', NULL, jsonb_build_object('from', s.payment_terms_new_customer, 'reason', 'decision 55: nothing is pre-selected; the setting has no use')
      FROM company_setting s;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
ALTER TABLE company_setting DROP COLUMN credit_cost_pct_per_30;
ALTER TABLE company_setting DROP COLUMN quote_valid_days;
ALTER TABLE company_setting DROP COLUMN payment_terms_new_customer;
