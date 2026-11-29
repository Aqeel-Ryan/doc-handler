-- A person can also settle a data-hub conflict by typing the right value (resolution 'edited'). A supplier's saved contacts (who a request to the supplier goes to: never an address taken from an incoming email), why the bank details on file were last confirmed, and what a request
-- to a supplier needs to be sent like every other message: the mailbox, the approval, the thread (so the supplier's reply finds it). Additive. Rollback: packages/db/rollback/0133_supplier_contacts_requests.down.sql.
CREATE TABLE supplier_contact (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  supplier_key text NOT NULL,
  supplier_name text NOT NULL,
  name text,
  email text NOT NULL CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, supplier_key, email)
);
SELECT app_enable_tenant_rls('supplier_contact');
GRANT SELECT, INSERT, UPDATE (name), DELETE ON supplier_contact TO marsa_app;

ALTER TABLE supplier_bank ADD COLUMN confirm_reason text;

ALTER TABLE supplier_request_draft DROP CONSTRAINT supplier_request_draft_status_check;
ALTER TABLE supplier_request_draft ADD CONSTRAINT supplier_request_draft_status_check CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled'));
ALTER TABLE supplier_request_draft
  ADD COLUMN mailbox_id uuid, ADD COLUMN approved_by text, ADD COLUMN delivered_to text[], ADD COLUMN delivered_subject text, ADD COLUMN provider_message_id text, ADD COLUMN thread_id text,
  ADD COLUMN rfc_message_id text, ADD COLUMN rfc_message_id_hash char(64), ADD COLUMN error text, ADD COLUMN replied_at timestamptz, ADD COLUMN reply_message_id_hash char(64);
DROP INDEX supplier_request_draft_open_uq;
CREATE UNIQUE INDEX supplier_request_draft_open_uq ON supplier_request_draft (tenant_id, invoice_id) WHERE status IN ('draft', 'sending', 'failed');
CREATE INDEX supplier_request_draft_rfc_idx ON supplier_request_draft (tenant_id, rfc_message_id_hash) WHERE rfc_message_id_hash IS NOT NULL;
GRANT UPDATE ON supplier_bank TO marsa_app;

ALTER TABLE hub_conflict DROP CONSTRAINT hub_conflict_resolution_check;
ALTER TABLE hub_conflict ADD CONSTRAINT hub_conflict_resolution_check CHECK (resolution IS NULL OR resolution IN ('kept_current', 'took_proposed', 'edited'));
