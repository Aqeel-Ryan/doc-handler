-- An enquiry nobody owns for too long (decision of 2 Dec 2026, D-69): the Owners and Managers get an in-app alert of a new kind, once per enquiry.
-- Additive: one more value allowed in user_alert.kind. Rollback: packages/db/rollback/0142_unallocated_enquiry_alert.down.sql.

ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due', 'rate_expiring', 'rule_alert', 'report_ready', 'task_assigned', 'draft_ready', 'enquiry_unallocated'));
