-- B4 (result): what the customs system did with a declaration: the lane, the inspection in detail, the referral to another authority, what customs changed (reassessment), and the VAT actually paid.
-- Additive only. Rollback: packages/db/rollback/0120_result_recording.down.sql.
ALTER TABLE customs_declaration
  ADD COLUMN lane text,
  ADD COLUMN vat_amount numeric CHECK (vat_amount IS NULL OR vat_amount >= 0),
  ADD COLUMN inspection_type text,
  ADD COLUMN inspection_at timestamptz,
  ADD COLUMN inspection_location text,
  ADD COLUMN inspection_outcome text,
  ADD COLUMN authority_delay boolean NOT NULL DEFAULT false,
  ADD COLUMN referral_authority text,
  ADD COLUMN referral_expected_at timestamptz;

-- Customs changed the value, the code or the duty: the job's owner and the customer are told BEFORE paying, and a person records whether the company accepts or objects, with a reason.
CREATE TABLE declaration_reassessment (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  job_id         uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('value', 'code', 'duty', 'other')),
  before_text    text NOT NULL,
  after_text     text NOT NULL,
  noted_by       text NOT NULL,
  noted_at       timestamptz NOT NULL DEFAULT now(),
  decision       text CHECK (decision IS NULL OR decision IN ('accept', 'object')),
  decision_reason text,
  decided_by     text,
  decided_at     timestamptz,
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('declaration_reassessment');
GRANT SELECT, INSERT, UPDATE ON declaration_reassessment TO marsa_app;
