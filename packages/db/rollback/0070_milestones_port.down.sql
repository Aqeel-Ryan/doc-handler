-- Rolls back 0070_milestones_port. Everything it made is dropped (milestones, port events, settings, pre-notifications): this loses that data, so it is only for a
-- database where Phase 5 was never used. Its alerts are removed first (the owner role is subject to FORCE RLS, hence the toggle).
ALTER TABLE user_alert NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_alert WHERE kind IN ('customs_hold', 'milestone');
ALTER TABLE user_alert FORCE ROW LEVEL SECURITY;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated'));
DROP TABLE prenotification_change;
DROP TABLE prenotification;
DROP TABLE port_config;
DROP TABLE port_event;
DROP TABLE shipment_milestone;
