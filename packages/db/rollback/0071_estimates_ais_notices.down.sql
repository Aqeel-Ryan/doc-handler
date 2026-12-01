-- Rolls back 0071. WhatsApp drafts are removed first (the owner role is subject to FORCE RLS, hence the toggle). Estimate history, flags and AIS readings are dropped.
ALTER TABLE job_message NO FORCE ROW LEVEL SECURITY;
DELETE FROM job_message WHERE channel = 'whatsapp';
ALTER TABLE job_message FORCE ROW LEVEL SECURITY;
ALTER TABLE job_message DROP COLUMN to_whatsapp, DROP COLUMN channel;
ALTER TABLE client DROP COLUMN notice_whatsapp, DROP COLUMN notice_channel;
DROP TABLE ais_reading;
DROP TABLE tracking_flag;
ALTER TABLE company_setting DROP COLUMN tracking_source_trust;
DROP TABLE eta_report;
