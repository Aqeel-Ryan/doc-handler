-- Rollback of 0030: deletes delivery orders, haulier areas, haulage quotes and the transport/invoice/reminder messages; hauliers become 'other'.
DROP TABLE transport_order;
DROP INDEX job_message_one_open_uq;
DROP INDEX job_message_truck_open_uq;
DELETE FROM job_message WHERE kind IN ('delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder');
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice'));
DELETE FROM partner_quote WHERE purpose = 'haulage';
ALTER TABLE partner_quote DROP COLUMN purpose;
DROP TABLE haulier_area;
UPDATE freight_partner SET kind = 'other' WHERE kind = 'haulier';
ALTER TABLE freight_partner DROP CONSTRAINT freight_partner_kind_check;
ALTER TABLE freight_partner ADD CONSTRAINT freight_partner_kind_check CHECK (kind IN ('overseas_agent', 'shipping_line', 'nvocc', 'other'));
