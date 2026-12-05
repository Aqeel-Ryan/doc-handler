-- 0036: the approval engine (docs/DECISIONS.md role definitions; docs/plans/ROLES.md section 7).
-- A manager approves or declines three things only: the markup on a quotation, its credit terms beyond the customer's allowance, and a coordinator's choice to skip the partner protection document.
-- A request is tied to a hash of the commercial terms it was made for: the quotation can be sent only while every needed kind has an APPROVED row with the hash it has now.
-- Approval never sends anything: a person still presses Send. History stays: the app role may not delete a row.
CREATE TABLE approval_request (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  rfq_id          uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('markup', 'credit', 'protection_skip')),
  subject_id      uuid NOT NULL,                                  -- the customer_quote (markup, credit) or the booking leg (protection_skip)
  terms_hash      char(64) NOT NULL,                              -- sha256 of the canonical commercial terms; see packages/quoting/src/approval/hash.ts
  snapshot        jsonb NOT NULL DEFAULT '{}',                    -- what the manager is shown, frozen when asked; never customer details, never mail text
  requested_by    uuid NOT NULL,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  manager_id      uuid NOT NULL,                                  -- the one person who may decide
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,                                           -- required on decline (10 to 500 characters); an approval may carry a note
  reminder_at     timestamptz,                                    -- set once, by the statement that decides to remind (one reminder, never two)
  cancelled_why   text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, manager_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app_user (tenant_id, id),
  CONSTRAINT approval_decided CHECK (status NOT IN ('approved', 'declined') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),   -- an approved request later cancelled (terms changed) keeps who approved it
  CONSTRAINT approval_decline_reason CHECK (status <> 'declined' OR (decision_reason IS NOT NULL AND char_length(decision_reason) BETWEEN 10 AND 500)),
  CONSTRAINT approval_note_length CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 500),
  CONSTRAINT approval_cancelled_why CHECK (status <> 'cancelled' OR cancelled_why IS NOT NULL)
);
SELECT app_enable_tenant_rls('approval_request');
-- one pending request per (RFQ, kind, subject)
CREATE UNIQUE INDEX approval_request_one_pending ON approval_request (tenant_id, rfq_id, kind, subject_id) WHERE status = 'pending';
CREATE INDEX approval_request_rfq_idx ON approval_request (tenant_id, rfq_id, requested_at DESC);
CREATE INDEX approval_request_manager_idx ON approval_request (tenant_id, manager_id) WHERE status = 'pending';

GRANT SELECT, INSERT, UPDATE ON approval_request TO spot_app;
