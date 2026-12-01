-- B7: the release chain after customs (delivery order, port invoices, truck appointment, gate-out, proof of delivery). Each step is recorded by a person (or arrives from the TMS).
-- Additive only. Rollback: packages/db/rollback/0125_release_chain.down.sql.
CREATE TABLE release_chain (
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  job_id               uuid NOT NULL,
  delivery_order_at    timestamptz,
  port_invoices_paid_at timestamptz,
  truck_appointment_at timestamptz,
  gate_out_at          timestamptz,
  pod_at               timestamptz,
  updated_by           text NOT NULL,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('release_chain');
GRANT SELECT, INSERT, UPDATE ON release_chain TO marsa_app;
