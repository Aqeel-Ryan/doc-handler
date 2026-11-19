-- Rollback of 0037_late_requests. Late-change requests and their alerts are deleted.
DELETE FROM user_alert WHERE kind IN ('late_change', 'late_change_escalated');
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved'));
ALTER TABLE user_alert DROP CONSTRAINT user_alert_job_fk;
ALTER TABLE user_alert DROP COLUMN job_id;
DROP TABLE late_request;
