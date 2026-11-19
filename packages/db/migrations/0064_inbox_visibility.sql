-- 0064_inbox_visibility: Inbox item metadata (sender, subject, which job and shipment) follows the same per-person shipment scope as everything else.
-- Additive: adds functions and restrictive row-level policies only; no data is changed or dropped.
--
-- * An item or ledger row on a job whose shipment exists is visible to whoever can see that shipment (app_shipment_visible: participants, and a Sales
--   coordinator through the Sales managers they work for; scope 'all' sees everything).
-- * An unmatched one (no job, or a job with no shipment yet) is visible only to an Owner, Manager or Operations person, and to the person who owns the item
--   (so a hand-over to someone always lets them read it).
-- * With no viewer set (the worker, scripts) nothing is restricted beyond the tenant, as for every other table.
-- Rollback: packages/db/rollback/0064_inbox_visibility.down.sql.

CREATE FUNCTION app_inbox_visible(jid uuid, owner uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT app_current_user() IS NULL
        OR COALESCE(owner = app_current_user(), false)
        OR CASE WHEN EXISTS (SELECT 1 FROM job j WHERE j.id = jid AND j.shipment_id IS NOT NULL)
                THEN app_shipment_visible((SELECT j.shipment_id FROM job j WHERE j.id = jid))
                ELSE COALESCE((SELECT u.role IN ('owner', 'manager', 'operations') OR u.department = 'operations' FROM app_user u WHERE u.id = app_current_user()), false)
           END
  $$;

SELECT app_enable_visibility('inbound_triage', 'app_inbox_visible(job_id, assignee_user_id)');
SELECT app_enable_visibility('inbound_mail', 'app_inbox_visible(job_id, NULL::uuid)');
SELECT app_enable_visibility('inbox_item_event', 'app_current_user() IS NULL OR item_id IN (SELECT id FROM inbound_triage)');
