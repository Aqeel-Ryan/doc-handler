-- Rolls back 0085: delivery preferences, the delivery log and the two-step approval log are dropped; alerts of the two new kinds are removed and the kind check goes back.
DROP TABLE draft_approval_step;
DROP TABLE notice_delivery;
DROP TABLE notice_pref;
ALTER TABLE user_alert NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_alert WHERE kind IN ('task_assigned', 'draft_ready');
ALTER TABLE user_alert FORCE ROW LEVEL SECURITY;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due', 'rate_expiring', 'rule_alert', 'report_ready'));
