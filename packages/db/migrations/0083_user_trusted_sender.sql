-- 0083: trusted senders (owner, 13 Dec 2026). A person says "trust this sender" on a mail that Outlook or Gmail put in Junk; from then on MARSA reads that sender's mail even from the Junk
-- folder of that person's own mailbox, and the person can take the sender off the list. It is MARSA's own list: nothing is written to the mailbox or the provider. Only its person reads or changes it.
CREATE TABLE user_trusted_sender (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES company (id),
  user_id    uuid NOT NULL,
  address    text NOT NULL CHECK (address = lower(address) AND length(address) BETWEEN 3 AND 320),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, user_id, address)
);
SELECT app_enable_tenant_rls('user_trusted_sender');
GRANT SELECT, INSERT, DELETE ON user_trusted_sender TO spot_app;

COMMENT ON TABLE user_trusted_sender IS 'Senders a person trusts: their mail is read even when the mailbox put it in Junk.';
COMMENT ON COLUMN user_trusted_sender.id IS 'Unique ID of the row.';
COMMENT ON COLUMN user_trusted_sender.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN user_trusted_sender.user_id IS 'The person who trusts the sender; nobody else reads the list.';
COMMENT ON COLUMN user_trusted_sender.address IS 'The sender''s email address, in lower case.';
COMMENT ON COLUMN user_trusted_sender.created_at IS 'When the person trusted the sender (UTC).';
