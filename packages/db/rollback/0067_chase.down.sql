-- Rolls back 0067_chase (chase escalation alerts are removed; the owner role is subject to FORCE RLS, hence the toggle).
ALTER TABLE user_alert NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_alert WHERE kind = 'chase_escalated';
ALTER TABLE user_alert FORCE ROW LEVEL SECURITY;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over'));
DROP INDEX job_message_chase_of_idx;
ALTER TABLE job_message DROP COLUMN chase_step, DROP COLUMN chase_of;
