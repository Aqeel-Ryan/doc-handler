-- Refuses to roll back while anything a person made would be lost: a saved contact, a bank confirmation reason, a request that was sent or answered. Nothing is deleted then. Run it inside a transaction.
ALTER TABLE supplier_contact NO FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_bank NO FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_request_draft NO FORCE ROW LEVEL SECURITY;
ALTER TABLE hub_conflict NO FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM supplier_contact) OR EXISTS (SELECT 1 FROM supplier_bank WHERE confirm_reason IS NOT NULL) OR EXISTS (SELECT 1 FROM hub_conflict WHERE resolution = 'edited')
     OR EXISTS (SELECT 1 FROM supplier_request_draft WHERE status IN ('sending', 'sent', 'failed') OR mailbox_id IS NOT NULL OR rfc_message_id IS NOT NULL OR replied_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot roll back 0133: there are saved supplier contacts, data-hub conflicts settled by a typed value, bank confirmation reasons, or requests that were sent to suppliers. Nothing is deleted.';
  END IF;
END $$;
DROP INDEX IF EXISTS supplier_request_draft_rfc_idx;
DROP INDEX IF EXISTS supplier_request_draft_open_uq;
CREATE UNIQUE INDEX supplier_request_draft_open_uq ON supplier_request_draft (tenant_id, invoice_id) WHERE status = 'draft';
ALTER TABLE supplier_request_draft DROP CONSTRAINT supplier_request_draft_status_check;
ALTER TABLE supplier_request_draft ADD CONSTRAINT supplier_request_draft_status_check CHECK (status IN ('draft', 'sent', 'cancelled'));
ALTER TABLE supplier_request_draft
  DROP COLUMN IF EXISTS reply_message_id_hash, DROP COLUMN IF EXISTS replied_at, DROP COLUMN IF EXISTS error, DROP COLUMN IF EXISTS rfc_message_id_hash, DROP COLUMN IF EXISTS rfc_message_id,
  DROP COLUMN IF EXISTS thread_id, DROP COLUMN IF EXISTS provider_message_id, DROP COLUMN IF EXISTS delivered_subject, DROP COLUMN IF EXISTS delivered_to, DROP COLUMN IF EXISTS approved_by, DROP COLUMN IF EXISTS mailbox_id;
ALTER TABLE supplier_bank DROP COLUMN IF EXISTS confirm_reason;
DROP TABLE IF EXISTS supplier_contact;
ALTER TABLE hub_conflict DROP CONSTRAINT hub_conflict_resolution_check;
ALTER TABLE hub_conflict ADD CONSTRAINT hub_conflict_resolution_check CHECK (resolution IS NULL OR resolution IN ('kept_current', 'took_proposed'));
ALTER TABLE hub_conflict FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_bank FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_request_draft FORCE ROW LEVEL SECURITY;
