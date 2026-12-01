-- Rolls back 0072. WhatsApp drafts are removed first (the old index allows one open draft per kind; the owner role is subject to FORCE RLS, hence the toggle).
ALTER TABLE job_message NO FORCE ROW LEVEL SECURITY;
DELETE FROM job_message WHERE channel = 'whatsapp';
ALTER TABLE job_message FORCE ROW LEVEL SECURITY;
DROP INDEX job_message_one_open_uq;
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request') AND status IN ('draft', 'sending');
ALTER TABLE job_message DROP COLUMN wa_provider_id, DROP COLUMN wa_template;
DROP TABLE customer_whatsapp_window;
