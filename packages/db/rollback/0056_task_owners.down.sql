ALTER TABLE inbound_triage DROP COLUMN IF EXISTS assignee_user_id;
ALTER TABLE review_task DROP COLUMN IF EXISTS assignee_user_id;
ALTER TABLE finding DROP COLUMN IF EXISTS assignee_user_id;
ALTER TABLE shipment DROP COLUMN IF EXISTS ops_owner_user_id;
