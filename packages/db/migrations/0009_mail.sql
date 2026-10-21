-- 0009_mail: mailboxes (read-only by default), linked mails, and unmatched-mail hashes.
--
-- What is stored about a mail: addresses, date, subject, message id, the reference that linked it, and
-- the attachment list. Never the body. For mail that matched no shipment, only a SHA-256 of its
-- Message-ID (so the Unmatched list can be shown live from the mailbox without keeping anything).
-- Mailbox tokens are stored encrypted (AES-256-GCM, key from MAIL_TOKEN_KEY); never logged.
-- Rollback: packages/db/rollback/0009_mail.down.sql.

CREATE TABLE mailbox (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  user_id            uuid NOT NULL,
  provider           text NOT NULL CHECK (provider IN ('google')),
  address            text NOT NULL CHECK (address = lower(btrim(address))),
  status             text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'reconnect_needed', 'disconnected')),
  token_ciphertext   text,                       -- encrypted {access_token, refresh_token, expires_at}
  scopes             text[] NOT NULL DEFAULT '{}',
  -- reading
  sync_state         text NOT NULL DEFAULT 'preview' CHECK (sync_state IN ('preview', 'active')),
  paused             boolean NOT NULL DEFAULT false,
  paused_by          text,
  window_start       timestamptz,                -- mail before this is never read
  cursor             text,                       -- provider history id
  cursor_validity    text,                       -- provider mailbox id; a change means "start again from window_start"
  daily_cap          int NOT NULL DEFAULT 100 CHECK (daily_cap BETWEEN 1 AND 10000),
  daily_count        int NOT NULL DEFAULT 0,
  daily_date         date,
  backoff_until      timestamptz,
  failures           int NOT NULL DEFAULT 0,
  last_error         text,
  last_sync_at       timestamptz,
  -- sending (separate consent; S6c)
  send_allowed       boolean NOT NULL DEFAULT false,
  send_paused        boolean NOT NULL DEFAULT false,
  send_paused_by     text,
  hourly_send_cap    int NOT NULL DEFAULT 20 CHECK (hourly_send_cap BETWEEN 1 AND 1000),
  connected_at       timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('mailbox');
CREATE UNIQUE INDEX mailbox_user_provider_uq ON mailbox (user_id, provider) WHERE status <> 'disconnected';

CREATE TABLE mail_message (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenant (id),
  mailbox_id        uuid,
  source            text NOT NULL CHECK (source IN ('google', 'eml', 'msg')),
  message_id        text,                       -- RFC 5322 Message-ID of a LINKED mail
  message_id_hash   char(64) NOT NULL,
  provider_id       text,                       -- provider message id (Gmail)
  thread_key        text,                       -- provider thread id
  from_addr         text,
  to_addrs          text[] NOT NULL DEFAULT '{}',
  cc_addrs          text[] NOT NULL DEFAULT '{}',
  sent_at           timestamptz,
  subject           text,
  in_reply_to       text[] NOT NULL DEFAULT '{}',
  attachments       jsonb NOT NULL DEFAULT '[]', -- [{filename, mime_type, size, outcome, document_id?}]
  from_auth_failed  boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        text NOT NULL,
  UNIQUE (tenant_id, message_id_hash),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id)
);
SELECT app_enable_tenant_rls('mail_message');

CREATE TABLE mail_link (
  mail_id       uuid NOT NULL,
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  shipment_id   uuid NOT NULL,
  rule          text NOT NULL CHECK (rule IN ('reply', 'reference', 'manual')),
  matched_ref   text,
  linked_by     text NOT NULL,
  linked_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mail_id, shipment_id),
  FOREIGN KEY (tenant_id, mail_id) REFERENCES mail_message (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('mail_link');
CREATE INDEX mail_link_shipment_idx ON mail_link (shipment_id);
SELECT app_enable_visibility('mail_link', 'app_shipment_visible(shipment_id)');
-- A linked mail is visible to whoever can see one of its shipments.
SELECT app_enable_visibility('mail_message', 'app_scope_all() OR id IN (SELECT mail_id FROM mail_link)');

CREATE TABLE mail_unmatched (
  tenant_id         uuid NOT NULL REFERENCES tenant (id),
  mailbox_id        uuid NOT NULL,
  message_id_hash   char(64) NOT NULL,
  seen_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mailbox_id, message_id_hash),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id)
);
SELECT app_enable_tenant_rls('mail_unmatched');

GRANT SELECT, INSERT, UPDATE ON mailbox, mail_message, mail_link TO marsa_app;
GRANT SELECT, INSERT, DELETE ON mail_unmatched TO marsa_app;
