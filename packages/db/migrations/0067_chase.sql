-- 0067_chase: additive. A reminder draft (job_message kind 'chase', added in 0065) points at the message it chases; and the in-app alert for a chase
-- that has gone unanswered through every reminder has its own kind. No data is changed or dropped.
-- Rollback: packages/db/rollback/0067_chase.down.sql.
ALTER TABLE job_message ADD COLUMN chase_of uuid REFERENCES job_message (id) ON DELETE SET NULL, ADD COLUMN chase_step smallint CHECK (chase_step IS NULL OR chase_step BETWEEN 1 AND 5);
CREATE INDEX job_message_chase_of_idx ON job_message (chase_of) WHERE chase_of IS NOT NULL;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated'));
