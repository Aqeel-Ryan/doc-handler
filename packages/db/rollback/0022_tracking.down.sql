DELETE FROM user_alert WHERE kind = 'arrival_moved';
ALTER TABLE user_alert DROP CONSTRAINT IF EXISTS user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_notice_kind_check CHECK (kind IN ('shipment_deleted'));
DROP TABLE IF EXISTS leg_time_history;
DROP TABLE IF EXISTS shipment_leg;
ALTER TABLE company_setting DROP COLUMN IF EXISTS tracking_alert_hours, DROP COLUMN IF EXISTS tracking_enabled;
