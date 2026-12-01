DROP TABLE IF EXISTS mail_sort_shadow;
ALTER TABLE inbound_mail DROP COLUMN IF EXISTS priority, DROP COLUMN IF EXISTS intent;
-- The owner role is subject to FORCE RLS, which would hide every row from this DELETE.
ALTER TABLE user_alert NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_alert WHERE kind = 'mail_handed_over';
ALTER TABLE user_alert FORCE ROW LEVEL SECURITY;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated'));
DROP TABLE IF EXISTS inbox_item_event;
ALTER TABLE inbound_triage DROP CONSTRAINT IF EXISTS inbound_triage_tenant_id_id_key;
ALTER TABLE inbound_triage
  DROP COLUMN IF EXISTS body_text, DROP COLUMN IF EXISTS priority, DROP COLUMN IF EXISTS intent, DROP COLUMN IF EXISTS owner_set_at,
  DROP COLUMN IF EXISTS handed_from_user_id, DROP COLUMN IF EXISTS closed_note, DROP COLUMN IF EXISTS closed_category, DROP COLUMN IF EXISTS closed_reason;
