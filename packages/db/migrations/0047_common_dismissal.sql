-- 0047: the shared "Not for us" of the COMMON mailbox (decision 40, 6 Dec 2026).
-- In the common mailbox "Not for us" removes the Possible RFQ for every coordinator, the row says who dismissed it, and any coordinator can undo it for 12 hours.
-- Stored: the keyed hash of the mailbox and the mail's id (never the sender, the subject or any text), who, and when. A personal mailbox keeps its own per-person table (possible_dismissal).
CREATE TABLE common_dismissal (
  tenant_id    uuid NOT NULL REFERENCES company (id),
  key_hash     text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  dismissed_by uuid NOT NULL,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key_hash),
  FOREIGN KEY (tenant_id, dismissed_by) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('common_dismissal');
GRANT SELECT, INSERT, UPDATE, DELETE ON common_dismissal TO spot_app;
