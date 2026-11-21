-- Supplier invoices that arrive by email as PDF or scan (Pre-Phase 9). The document pipeline reads them as the supplier_invoice document type; a pass in the workflow module
-- turns each read document into one purchase_invoice (source 'document'), matches it to a job, compares the lines and raises tasks.
-- * purchase_invoice.document_id: the document an invoice was made from (one invoice per document).
-- * invoice_intake: what became of each supplier-invoice document, so it is handled once and a document that could not be used is shown, not lost.
-- Additive only. Rollback: packages/db/rollback/0084_invoice_intake.down.sql.

ALTER TABLE purchase_invoice ADD COLUMN document_id uuid;
CREATE UNIQUE INDEX purchase_invoice_document_uq ON purchase_invoice (tenant_id, document_id) WHERE document_id IS NOT NULL;

CREATE TABLE invoice_intake (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  document_id uuid NOT NULL,
  outcome     text NOT NULL CHECK (outcome IN ('recorded', 'duplicate', 'unreadable', 'not_adding_up')),
  invoice_id  uuid,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_id)
);
SELECT app_enable_tenant_rls('invoice_intake');
GRANT SELECT, INSERT ON invoice_intake TO marsa_app;
