-- 0050: MARSA supplies no markup figure of its own (decision 19: the product does not advise on pricing).
-- 0001 gave company_setting.default_margin_pct a stored default of 12. From now on the column may be NULL ("no default markup is set") and has no default.
-- Existing rows: the stored 12 is read as "the Owner never set it" ONLY where the audit log has no settings.policy_changed event of that company in which defaultMarginPct CHANGED
-- (from different to to). A policy save that sent the unchanged 12 does not count as the Owner choosing it; an Owner who ever changed it (even back to 12 afterwards) keeps the figure. Any other value is the Owner's and stays. Each company whose 12 is cleared gets ONE audit entry (settings.default_markup_unset, actor system:migration, data {from: 12}), so the change can be seen and undone: docs/records/REVIEW-LATER.md has the statement that puts the figure back from those entries. The Owner sees 'No default markup is set' on the policy page.
ALTER TABLE company_setting ALTER COLUMN default_margin_pct DROP DEFAULT;
ALTER TABLE company_setting ALTER COLUMN default_margin_pct DROP NOT NULL;

-- Rows of EVERY company are touched: company by company (company_directory has no row-level security), as migration 0038 does.
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
    SELECT s.tenant_id, 'system:migration', 'settings.default_markup_unset', 'settings', NULL, jsonb_build_object('from', 12, 'reason', 'decision 19: the product supplies no markup figure')
      FROM company_setting s
     WHERE s.default_margin_pct = 12
       AND NOT EXISTS (SELECT 1 FROM audit_entry a WHERE a.action = 'settings.policy_changed' AND a.entity = 'settings' AND a.data ? 'defaultMarginPct' AND (a.data->'defaultMarginPct'->>'from')::numeric IS DISTINCT FROM (a.data->'defaultMarginPct'->>'to')::numeric);
    UPDATE company_setting s SET default_margin_pct = NULL
     WHERE s.default_margin_pct = 12
       AND NOT EXISTS (SELECT 1 FROM audit_entry a WHERE a.action = 'settings.policy_changed' AND a.entity = 'settings' AND a.data ? 'defaultMarginPct' AND (a.data->'defaultMarginPct'->>'from')::numeric IS DISTINCT FROM (a.data->'defaultMarginPct'->>'to')::numeric);
  END LOOP;
END $$;
