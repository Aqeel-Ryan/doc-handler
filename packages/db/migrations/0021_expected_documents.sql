-- 0021: a person can add a document they expect on a shipment. Used by the Documents checklist, which otherwise lists only what the
-- existing requirement rules say (and never invents requirements).
CREATE TABLE shipment_expected_document (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  shipment_id  uuid NOT NULL,
  doc_type     text NOT NULL,
  added_by     text NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, doc_type),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('shipment_expected_document');
SELECT app_enable_visibility('shipment_expected_document', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT, DELETE ON shipment_expected_document TO marsa_app;
