-- 0056_task_owners: every task has an owner. A shipment's operations owner, and an explicit assignee on a problem, a review item and a mail item.
-- Null means "follow the default": the task view resolves the owner at read time (explicit assignee, then the shipment's operations owner,
-- then the job's assignee, then the shipment's first participant, then the company Owner), so nothing is ever without one and nothing
-- needs backfilling. Rollback: packages/db/rollback/0056_task_owners.down.sql.
ALTER TABLE shipment ADD COLUMN ops_owner_user_id uuid, ADD FOREIGN KEY (tenant_id, ops_owner_user_id) REFERENCES app_user (tenant_id, id);
ALTER TABLE finding ADD COLUMN assignee_user_id uuid, ADD FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app_user (tenant_id, id);
ALTER TABLE review_task ADD COLUMN assignee_user_id uuid, ADD FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app_user (tenant_id, id);
ALTER TABLE inbound_triage ADD COLUMN assignee_user_id uuid, ADD FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app_user (tenant_id, id);
