-- 0018: extraction v2 and the new groups.
-- Nothing is moved or rewritten. Repeating groups (invoice lines, packing lines, journey legs, containers) are stored the way
-- containers already are: one extracted_field row per value with an indexed path (routing.legs[1].departure), so every existing
-- extraction result stays exactly where it is and v2 results sit beside it (extraction.schema_version 'v2.x').
-- The v2 switch is a company setting, OFF by default.
ALTER TABLE company_setting ADD COLUMN extraction_v2 boolean NOT NULL DEFAULT false;
ALTER TABLE review_task DROP CONSTRAINT review_task_kind_check;
ALTER TABLE review_task ADD CONSTRAINT review_task_kind_check CHECK (kind IN (
  'classification_triage', 'extraction_review', 'manual_verification', 'match_conflict', 'subtype_choice', 'pairing'));

-- A person's answer to "which packing list line matches invoice line 3?". One answer per invoice line per packing list;
-- packing_line NULL means "there is no matching line". Reconcile reads these when it pairs lines (extraction v2 only).
CREATE TABLE pairing_decision (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  shipment_id   uuid NOT NULL,
  document_id   uuid NOT NULL,           -- the packing list the question was asked on
  invoice_line  int NOT NULL,            -- index of the invoice line (commercial.lines[n])
  packing_line  int,                     -- index of the packing list line (packing.lines[n]), or NULL
  decided_by    text NOT NULL,
  decided_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, invoice_line),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, document_id) REFERENCES document (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('pairing_decision');
GRANT SELECT, INSERT, UPDATE, DELETE ON pairing_decision TO marsa_app;
