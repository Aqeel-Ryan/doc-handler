-- 0038: step 3b of the email-first inbox (docs/records/INBOX-3B.md; DECISIONS 13, 30, 32).
--
-- (1) rfq_mail_ref: the identifiers the product needs to ask the provider for the mails of one RFQ (provider id, Message-ID header, conversation id). Identifiers and
--     times only: NEVER a subject, a sender or any text. Written when intake links a mail to an RFQ, when a partner reply is linked, and when the one Send route sends.
-- (2) possible_dismissal: "Not for us" on a Possible RFQ is one row per person and mail: a hash of mailbox + provider id. No text.
-- (3) triage_item: from now on it is the record of a "Possible RFQ" (a mail with a sign of being an RFQ that was not read as one): provider ref, a short rule code
--     (kind) and sign codes; it never again holds a sender, a name or a subject (the columns stay, always NULL, so no applied migration is touched).
-- (4) THE PURGE (decision 13, owner role, runs once): sender, name and subject are set to NULL on every old row of inbound_ledger and triage_item (the mail is fetched live
--     from the provider when anyone needs it; an RFQ keeps its customer's address on the RFQ itself), and the reason of a row that belongs to no RFQ is replaced by a
--     generic sentence (an old reason could carry text that was copied from a mail). Rows are NOT deleted (the app role may not delete from either table): ids, counts,
--     outcomes, times and provider refs stay for the audit.

CREATE TABLE rfq_mail_ref (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES company (id),
  rfq_id             uuid NOT NULL,
  mailbox_id         uuid NOT NULL,
  -- the provider's own id for the mail, for a live fetch. NULL when the provider gave none we can fetch with (a mail we sent through SMTP): then the Message-ID header is used.
  provider_id        text CHECK (provider_id IS NULL OR length(provider_id) <= 400),
  message_id_header  text CHECK (message_id_header IS NULL OR length(message_id_header) <= 300),
  thread_id          text CHECK (thread_id IS NULL OR length(thread_id) <= 400),
  role               text NOT NULL CHECK (role IN ('customer', 'partner', 'inside', 'sent', 'draft')),
  direction          text NOT NULL CHECK (direction IN ('in', 'out')),
  received_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT rfq_mail_ref_has_handle CHECK (provider_id IS NOT NULL OR message_id_header IS NOT NULL),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id)
);
SELECT app_enable_tenant_rls('rfq_mail_ref');
CREATE UNIQUE INDEX rfq_mail_ref_provider_idx ON rfq_mail_ref (tenant_id, mailbox_id, provider_id) WHERE provider_id IS NOT NULL;
CREATE UNIQUE INDEX rfq_mail_ref_header_idx ON rfq_mail_ref (tenant_id, mailbox_id, message_id_header) WHERE provider_id IS NULL AND message_id_header IS NOT NULL;
CREATE INDEX rfq_mail_ref_rfq_idx ON rfq_mail_ref (tenant_id, rfq_id, received_at);
CREATE INDEX rfq_mail_ref_box_idx ON rfq_mail_ref (tenant_id, mailbox_id, provider_id);
GRANT SELECT, INSERT, UPDATE ON rfq_mail_ref TO spot_app;   -- never DELETE

CREATE TABLE possible_dismissal (
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  key_hash    char(64) NOT NULL,                  -- sha256 of 'dismiss:' || mailbox id || ':' || provider id; nothing else
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, key_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('possible_dismissal');
GRANT SELECT, INSERT, DELETE ON possible_dismissal TO spot_app;   -- DELETE: the person's own Undo

ALTER TABLE triage_item ADD COLUMN signs text[] NOT NULL DEFAULT '{}' CHECK (cardinality(signs) <= 12);
CREATE INDEX triage_item_ref_idx ON triage_item (tenant_id, mailbox_id, provider_ref) WHERE state = 'open';

-- The next two parts touch rows of EVERY company. The table owner is filtered by FORCE row-level security like everyone else (tenant_id = app_current_tenant()), so they run company by company:
-- the list of companies (company_directory) has no row-level security, and app.tenant_id is set for the rest of this transaction for each one in turn.
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);

    -- Old rfq-linked mail: its provider ids (so the bunch of an RFQ made before this step can be fetched live). Only rows that kept a provider ref and a mailbox.
    INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at)
    SELECT l.tenant_id, l.rfq_id, l.mailbox_id, l.provider_ref,
           CASE WHEN l.intent LIKE 'partner_reply%' THEN 'partner' WHEN r.source = 'inside_mail' AND l.intent = 'new_enquiry' THEN 'inside' ELSE 'customer' END,
           'in', l.received_at
    FROM inbound_ledger l JOIN rfq r ON r.id = l.rfq_id AND r.tenant_id = l.tenant_id
    WHERE l.rfq_id IS NOT NULL AND l.provider_ref IS NOT NULL AND l.mailbox_id IS NOT NULL
    ON CONFLICT DO NOTHING;

    -- THE PURGE: a reason of a row that belongs to no RFQ could carry text copied from a mail, so it becomes a generic sentence; then sender and subject go.
    UPDATE inbound_ledger
       SET reason = CASE outcome WHEN 'noise' THEN 'ordinary mail (details removed)' WHEN 'handled' THEN 'handled (details removed)' ELSE 'a person was asked (details removed)' END
     WHERE rfq_id IS NULL AND outcome IN ('noise', 'handled', 'person');
    UPDATE inbound_ledger SET from_addr = NULL, subject = NULL WHERE from_addr IS NOT NULL OR subject IS NOT NULL;

    UPDATE triage_item
       SET reason = CASE kind
         WHEN 'unreadable' THEN 'It could not be read as an enquiry, but it may be one.'
         WHEN 'inside_other' THEN 'A colleague sent this and it is not a forward or a request we could read.'
         WHEN 'inside_unverified' THEN 'It says it is from a colleague, but the sender could not be verified, so it was not read.'
         WHEN 'unverified_sender' THEN 'The sender could not be verified (authentication failed or the Reply-To is another address), so it was not acted on.'
         WHEN 'ambiguous_link' THEN 'It could belong to more than one RFQ.'
         WHEN 'processing_failed' THEN 'Reading it failed, so a person has to look.'
         ELSE 'It needs a person.' END;
    UPDATE triage_item SET from_addr = NULL, from_name = NULL, subject = NULL WHERE from_addr IS NOT NULL OR from_name IS NOT NULL OR subject IS NOT NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
