-- Rolls back 0084: the intake log is dropped and purchase_invoice loses its document link (the invoices themselves stay).
DROP TABLE invoice_intake;
DROP INDEX purchase_invoice_document_uq;
ALTER TABLE purchase_invoice DROP COLUMN document_id;
