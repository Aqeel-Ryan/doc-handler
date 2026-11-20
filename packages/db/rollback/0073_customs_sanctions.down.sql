-- Rolls back 0073. Sanctions lists, screenings, hits and uploaded customs rules are dropped. The two new alert kinds are removed first (owner role is subject to FORCE RLS, hence the toggle).
ALTER TABLE user_alert NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_alert WHERE kind IN ('sanctions_hit', 'bonded_due');
ALTER TABLE user_alert FORCE ROW LEVEL SECURITY;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone'));
DROP TABLE sanction_hit;
DROP TABLE sanction_screening;
DROP TABLE sanction_entry;
DROP TABLE sanction_list;
ALTER TABLE company_setting DROP COLUMN bonded_warn_days, DROP COLUMN sanctions_review_threshold;
ALTER TABLE customs_declaration DROP COLUMN kind;
ALTER TABLE job DROP COLUMN bonded_until, DROP COLUMN bonded_warehouse, DROP COLUMN customs_regime;
DROP TABLE customs_rule;
DROP TABLE customs_rule_set;
