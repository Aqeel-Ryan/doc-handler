-- 0019: one-click replacement of a document by a newer one. Nothing is deleted or overwritten.
-- A document is a slot; its versions are document_version rows (v1, v2…). Confirming "Replace" moves the incoming file in as
-- the next version of the slot and marks the version it replaces (read-only history). Without a confirmation nothing moves.
ALTER TABLE document_version ADD COLUMN replaced_at timestamptz, ADD COLUMN replaced_by_version_id uuid, ADD COLUMN replaced_by text;
-- The slot a document was folded into (the shell keeps its row and audit trail, but has no version of its own any more).
ALTER TABLE document ADD COLUMN merged_into_document_id uuid;

CREATE TABLE replacement_proposal (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL,
  shipment_id           uuid NOT NULL,
  incoming_document_id  uuid NOT NULL,
  target_document_id    uuid NOT NULL,
  -- why MARSA thinks so. chase_thread / same_number: confident ("Replace?"). same_type: the number differs or is not read yet ("Does this replace…?").
  reason                text NOT NULL CHECK (reason IN ('chase_thread', 'same_number', 'same_type')),
  finding_id            uuid,                       -- the problem whose chase thread it arrived in
  state                 text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'replaced', 'kept_both', 'not_related')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  decided_by            text,
  decided_at            timestamptz,
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, incoming_document_id) REFERENCES document (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, target_document_id) REFERENCES document (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('replacement_proposal');
SELECT app_enable_visibility('replacement_proposal', 'app_shipment_visible(shipment_id)');
CREATE UNIQUE INDEX replacement_proposal_open_uq ON replacement_proposal (incoming_document_id) WHERE state = 'proposed';
CREATE INDEX replacement_proposal_shipment_idx ON replacement_proposal (shipment_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON replacement_proposal TO marsa_app;
