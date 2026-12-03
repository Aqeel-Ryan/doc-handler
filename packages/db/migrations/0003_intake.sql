-- 0003_intake: what Round 2 needs. The inbound ledger (every mail ends as handled, RFQ, person or noise, with a reason),
-- "Mail that needs a person", the keys that link a mail to an RFQ (hashes only), assignment rules, and drafts (rfq_message).
-- Customer mail text is NEVER stored: the ledger and the triage card keep sender, subject, time and outcome only.

-- ───────────────────────── inbound ledger ─────────────────────────

CREATE TABLE inbound_ledger (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  mailbox_id    uuid,
  message_key   char(64) NOT NULL,                       -- sha256 of the provider's id for the mail; the same mail is never handled twice
  from_addr     text,
  subject       text CHECK (length(subject) <= 300),
  received_at   timestamptz,
  -- 'received' = taken in, processing not finished. It must end as one of the other four; a mail still 'received' after the
  -- limit is turned into a card for a person by the worker (nothing is dropped).
  outcome       text NOT NULL DEFAULT 'received' CHECK (outcome IN ('received', 'handled', 'rfq', 'person', 'noise')),
  reason        text CHECK (reason IS NULL OR length(reason) <= 400),
  intent        text,                                    -- what it was read as, e.g. new_enquiry, partner_reply, customer_answer, change, cancellation
  rfq_id        uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, mailbox_id, message_key),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  CONSTRAINT inbound_ledger_final_has_reason CHECK (outcome = 'received' OR reason IS NOT NULL)
);
SELECT app_enable_tenant_rls('inbound_ledger');
CREATE INDEX inbound_ledger_open_idx ON inbound_ledger (tenant_id, created_at) WHERE outcome = 'received';
CREATE INDEX inbound_ledger_rfq_idx ON inbound_ledger (tenant_id, rfq_id) WHERE rfq_id IS NOT NULL;

-- "Mail that needs a person". Sender, subject, time and why; the text is fetched from the mailbox when someone opens it, never kept.
CREATE TABLE triage_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  ledger_id     uuid,
  mailbox_id    uuid,
  provider_ref  text,                                    -- the provider's id for the mail, to fetch it on demand
  kind          text NOT NULL CHECK (kind IN ('unreadable', 'inside_other', 'inside_unverified', 'unverified_sender', 'ambiguous_link', 'processing_failed', 'other')),
  from_addr     text,
  from_name     text,
  subject       text CHECK (length(subject) <= 300),
  received_at   timestamptz,
  reason        text NOT NULL CHECK (length(reason) <= 400),
  state         text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'made_rfq', 'not_for_us')),
  resolved_by   text,
  resolved_at   timestamptz,
  rfq_id        uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, ledger_id) REFERENCES inbound_ledger (tenant_id, id),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id)
);
SELECT app_enable_tenant_rls('triage_item');
CREATE INDEX triage_item_open_idx ON triage_item (tenant_id, created_at) WHERE state = 'open';

-- The keys that tie a mail to an RFQ: hashes of the conversation id, the Message-ID or a reference found in the new text. Never the text itself.
CREATE TABLE rfq_mail_link (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES company (id),
  rfq_id     uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('thread', 'message_id')),
  key_hash   char(64) NOT NULL,
  role       text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'partner', 'inside', 'sent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, key_hash),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id)
);
SELECT app_enable_tenant_rls('rfq_mail_link');

-- ───────────────────────── assignment ─────────────────────────

-- Lane rules (optional, the Owner sets them): first match by position wins. A null column means "any".
CREATE TABLE assignment_rule (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  position        int NOT NULL,
  mode            text CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  origin_country  char(2),
  dest_country    char(2),
  cargo_type      text CHECK (cargo_type IN ('dangerous_goods', 'reefer', 'out_of_gauge')),
  assignee_id     uuid NOT NULL,
  enabled         boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('assignment_rule');

-- ───────────────────────── drafts (and, later, sent mail) ─────────────────────────

-- Drafts only in Round 2. The automation writes drafts; a person presses Send (Round 4, the one Send route). A row is created as a draft, always.
CREATE TABLE rfq_message (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  rfq_id           uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('customer_questions', 'customer_reply', 'quotation', 'partner_request', 'partner_reminder', 'customer_reminder', 'partner_followup')),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled', 'superseded')),
  -- who the draft is addressed to. The customer by default, never the inside sender; "send to the requester instead" is one recorded click.
  recipient_basis  text NOT NULL DEFAULT 'customer' CHECK (recipient_basis IN ('customer', 'requester', 'partner', 'manual')),
  to_addrs         text[] NOT NULL DEFAULT '{}',
  cc_addrs         text[] NOT NULL DEFAULT '{}',
  subject          text NOT NULL DEFAULT '',
  body             text NOT NULL DEFAULT '',
  language         text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'both')),
  in_reply_to      text,
  references_ids   text[] NOT NULL DEFAULT '{}',
  mailbox_id       uuid,
  partner_id       uuid,
  content_hash     char(64),
  approved_by      uuid,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id),
  FOREIGN KEY (tenant_id, approved_by) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('rfq_message');
CREATE INDEX rfq_message_rfq_idx ON rfq_message (tenant_id, rfq_id, created_at DESC);
-- one open "questions for the customer" draft per RFQ
CREATE UNIQUE INDEX rfq_message_one_open_questions_uq ON rfq_message (tenant_id, rfq_id) WHERE kind = 'customer_questions' AND status = 'draft';

-- ───────────────────────── what the RFQ remembers about how it arrived ─────────────────────────

ALTER TABLE rfq
  ADD COLUMN source_ledger_id uuid,
  ADD COLUMN requested_by_name text,                        -- who inside asked, as shown "requested by Z"
  ADD COLUMN forwarded_by_email text CHECK (forwarded_by_email IS NULL OR forwarded_by_email = lower(btrim(forwarded_by_email))),
  ADD COLUMN customer_pick_needed text CHECK (customer_pick_needed IN ('customer', 'contact')),   -- held until the coordinator picks
  ADD COLUMN customer_email text CHECK (customer_email IS NULL OR customer_email = lower(btrim(customer_email))),
  ADD COLUMN customer_name_read text,
  ADD COLUMN customer_ref text,
  ADD COLUMN unverified_sender boolean NOT NULL DEFAULT false,
  ADD COLUMN lanes_note text,
  ADD CONSTRAINT rfq_source_ledger_fk FOREIGN KEY (tenant_id, source_ledger_id) REFERENCES inbound_ledger (tenant_id, id);
CREATE INDEX rfq_dup_idx ON rfq (tenant_id, customer_email, created_at DESC);

-- ───────────────────────── grants ─────────────────────────

GRANT SELECT, INSERT, UPDATE ON inbound_ledger, triage_item, rfq_message TO spot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON assignment_rule TO spot_app;
GRANT SELECT, INSERT ON rfq_mail_link TO spot_app;
-- a ledger row is never deleted (a mail is never silently dropped)
REVOKE DELETE ON inbound_ledger, triage_item FROM spot_app;
