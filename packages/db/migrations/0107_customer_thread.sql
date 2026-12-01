-- 0107_customer_thread: ADDITIVE.
-- * job_thread: one row per job, the CUSTOMER conversation: which mailbox owns it, the provider's thread / conversation id (valid only inside that mailbox),
--   the latest Message-ID, the whole References chain (MARSA's sends AND the customer's replies, oldest first), the subject, and the current CC list.
--   Every later email on the job is sent as a reply inside it, even from another person's mailbox after the job changes owner.
-- * job_message.thread_mode / thread_note: how a message was threaded (reply_all through the provider, reply by headers, or a new thread) and why, for the history.
-- Rollback: packages/db/rollback/0107_customer_thread.down.sql.
CREATE TABLE job_thread (
  tenant_id                   uuid NOT NULL REFERENCES tenant (id),
  job_id                      uuid NOT NULL,
  owner_mailbox_id            uuid,
  owner_user_id               uuid,
  provider                    text,
  provider_thread_id          text,
  latest_message_id           text,
  latest_provider_message_id  text,
  refs                        text[] NOT NULL DEFAULT '{}',
  subject                     text,
  cc_addrs                    text[] NOT NULL DEFAULT '{}',
  participants                text[] NOT NULL DEFAULT '{}',
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_thread');
GRANT SELECT, INSERT, UPDATE ON job_thread TO marsa_app;

ALTER TABLE job_message
  ADD COLUMN thread_mode text CHECK (thread_mode IS NULL OR thread_mode IN ('reply_all', 'reply_headers', 'new')),
  ADD COLUMN thread_note text;
