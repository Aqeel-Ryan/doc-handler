-- 0112_outside_and_entry: ADDITIVE.
-- * job_outside_note: what a person says about a step of a job that the company does not license ("cleared by our broker on 12 Nov"), with an optional document.
-- * job_handover.outside / outside_contact: a handover to a department the company does not license is an email to an external contact (or the company's own address) on the customer
--   thread, through the ApprovalGate, recorded on the job; no internal queue.
-- * hub_outbound.module: the module that PRODUCED a write (a booking made from an accepted quote belongs to Sales, whichever module would normally own booking data), so the licence
--   checked is the producer's.
-- Rollback: packages/db/rollback/0112_outside_and_entry.down.sql.
CREATE TABLE job_outside_note (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  job_id       uuid NOT NULL,
  step         text NOT NULL CHECK (step IN ('enquiry', 'quote', 'booking', 'documents', 'tracking', 'customs', 'delivery', 'invoice')),
  note         text NOT NULL CHECK (length(btrim(note)) BETWEEN 3 AND 500),
  outcome_on   date,
  document_id  uuid,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_outside_note');
CREATE INDEX job_outside_note_idx ON job_outside_note (tenant_id, job_id, step, created_at DESC);
GRANT SELECT, INSERT ON job_outside_note TO marsa_app;

ALTER TABLE job_handover ADD COLUMN outside boolean NOT NULL DEFAULT false, ADD COLUMN outside_contact text[] NOT NULL DEFAULT '{}';
ALTER TABLE hub_outbound ADD COLUMN module text CHECK (module IS NULL OR module IN ('sales', 'ops_docs', 'customs', 'transport', 'accounts'));
