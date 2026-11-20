-- 0072_customer_whatsapp: additive, plus one index swapped for another that allows one open draft PER CHANNEL (no data is dropped or changed).
-- * customer_whatsapp_window: the last time a number wrote to our WhatsApp business number. WhatsApp allows a free-form message to a customer only within 24 hours of
--   their last message; otherwise only an approved template. Global like channel_seen (a number, a time; no tenant data), pruned after 3 days.
-- * job_message.wa_template / wa_provider_id: how a WhatsApp message went out.
-- * job_message_one_open_uq now includes the channel: a customer who wants both gets an email draft and a WhatsApp draft of the same notice.
-- Rollback: packages/db/rollback/0072_customer_whatsapp.down.sql.

CREATE TABLE customer_whatsapp_window (
  address         text PRIMARY KEY CHECK (address ~ '^\+[1-9][0-9]{6,14}$'),
  last_inbound_at timestamptz NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON customer_whatsapp_window TO marsa_app;

ALTER TABLE job_message ADD COLUMN wa_template boolean, ADD COLUMN wa_provider_id text;

DROP INDEX job_message_one_open_uq;
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind, channel)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request') AND status IN ('draft', 'sending');
