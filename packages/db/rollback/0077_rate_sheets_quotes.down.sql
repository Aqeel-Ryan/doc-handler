-- Rolls back 0077. Rate sheets, margin rules and quote build records are dropped. Quotes that were 'expired' go back to 'sent'; alerts of the new kind are removed
-- (the owner role is subject to FORCE RLS, hence the toggles).
ALTER TABLE user_alert NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_alert WHERE kind = 'rate_expiring';
ALTER TABLE user_alert FORCE ROW LEVEL SECURITY;
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due'));
ALTER TABLE company_setting DROP COLUMN rate_expiry_warn_days;
DROP INDEX booking_customer_quote_uq;
ALTER TABLE booking DROP COLUMN customer_quote_id, DROP COLUMN job_id;
ALTER TABLE partner_quote DROP COLUMN rate_line_id;
ALTER TABLE customer_quote NO FORCE ROW LEVEL SECURITY;
UPDATE customer_quote SET status = 'sent' WHERE status = 'expired';
ALTER TABLE customer_quote FORCE ROW LEVEL SECURITY;
ALTER TABLE customer_quote DROP CONSTRAINT customer_quote_status_check;
ALTER TABLE customer_quote ADD CONSTRAINT customer_quote_status_check CHECK (status IN ('draft', 'sent', 'accepted', 'rejected', 'superseded'));
ALTER TABLE customer_quote DROP COLUMN closed_at, DROP COLUMN lost_reason, DROP COLUMN source, DROP COLUMN build;
DROP TABLE margin_rule;
DROP TABLE rate_surcharge;
DROP TABLE rate_line;
DROP TABLE rate_sheet;
