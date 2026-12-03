-- 0009: Round 4. The comparison (options with the REASONS stored as rows), margin rules, the customer quotation and its versions, the state a send needs
-- (claim, hash, provider ids), email templates, and the sanctions guard. Sanctions lists are the COMPANY's own (row-level security): a list shared across
-- companies would let one company change what another is screened against.

-- ───────────────────────── compare ─────────────────────────

-- One row per option per comparison run. A new run supersedes the old rows (kept). On one lane an option is one received quote; on two lanes (Round 7) a through
-- quote or one quote per lane: `partner_quote_ids` holds them in lane order.
CREATE TABLE quote_option (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES company (id),
  rfq_id                uuid NOT NULL,
  run_id                uuid NOT NULL,                       -- one id per comparison run
  status                text NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'superseded')),
  partner_quote_ids     uuid[] NOT NULL CHECK (cardinality(partner_quote_ids) >= 1),
  partner_names         text[] NOT NULL DEFAULT '{}',
  currency              char(3) NOT NULL,                    -- the company's quote currency; the option's price is in it
  price                 numeric,                             -- null when not priced (no exchange rate, or incomplete in a way that has no price)
  components            jsonb NOT NULL DEFAULT '{}',         -- {origin, freight, destination}: each {state: 'priced'|'filled'|'missing'|'not_needed', amount, currency, from}
  complete              boolean NOT NULL DEFAULT false,
  incomplete_reasons    jsonb NOT NULL DEFAULT '[]',         -- [{code, component, text}] why it is incomplete (a part the Incoterm makes ours that nobody priced, a quote that stops short, no exchange rate)
  eligible              boolean NOT NULL DEFAULT true,
  ineligible_reason     text,                                -- expired, leaves before the cargo is ready, arrives after the needed-by date, via a hub when the customer said direct only, read from an image and not confirmed
  suggested             boolean NOT NULL DEFAULT false,      -- the one tick; only a tick, the coordinator chooses
  not_suggested_reason  text,                                -- why a complete, eligible option is not the suggestion (dearer, longer, a warning from its own sender ...)
  rank                  int,
  valid_until           date,                                -- the earliest validity among its quotes
  transit_days          int,
  routing               text CHECK (routing IN ('direct', 'via_hub')),
  via_port              text,
  coverage              jsonb,
  warnings              jsonb NOT NULL DEFAULT '[]',
  incoterm              text,
  built_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id)
);
SELECT app_enable_tenant_rls('quote_option');
CREATE INDEX quote_option_rfq_idx ON quote_option (tenant_id, rfq_id, status);

ALTER TABLE rfq
  ADD COLUMN chosen_option_id uuid,
  ADD COLUMN compared_at timestamptz,
  ADD CONSTRAINT rfq_chosen_option_fk FOREIGN KEY (tenant_id, chosen_option_id) REFERENCES quote_option (tenant_id, id);

-- Margin rules: the company's suggestions, first match by position wins. Null = any. A rule only SUGGESTS; the coordinator confirms.
CREATE TABLE margin_rule (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  position        int NOT NULL,
  mode            text CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  origin_country  char(2),
  dest_country    char(2),
  customer_id     uuid,
  margin_pct      numeric(5, 2) NOT NULL CHECK (margin_pct >= 0 AND margin_pct < 100),
  enabled         boolean NOT NULL DEFAULT true,
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id)
);
SELECT app_enable_tenant_rls('margin_rule');

-- ───────────────────────── the quotation ─────────────────────────

CREATE TABLE customer_quote (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES company (id),
  rfq_id                uuid NOT NULL,
  version               int NOT NULL CHECK (version >= 1),
  option_id             uuid NOT NULL,
  currency              char(3) NOT NULL,
  cost_amount           numeric NOT NULL CHECK (cost_amount > 0),
  margin_pct            numeric(5, 2) NOT NULL CHECK (margin_pct >= 0 AND margin_pct < 100),
  sell_amount           numeric NOT NULL CHECK (sell_amount > 0),
  margin_confirmed_by   uuid NOT NULL,                       -- a person confirms the margin; the default never applies silently
  margin_confirmed_at   timestamptz NOT NULL DEFAULT now(),
  below_minimum         boolean NOT NULL DEFAULT false,      -- the optional minimum-margin warning showed (never a block)
  valid_until           date NOT NULL,
  language              text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'both')),
  show_routing          boolean NOT NULL DEFAULT false,      -- "direct" / "via transshipment" on the PDF only when ticked
  terms                 jsonb,                               -- payment terms (Round 8); null = none stated
  status                text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'rejected', 'expired', 'superseded', 'withdrawn')),
  message_id            uuid,                                -- the rfq_message that carries it
  pdf_key               text,
  pdf_sha256            char(64),
  lost_reason           text,
  created_by            uuid NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  sent_at               timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, rfq_id, version),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, option_id) REFERENCES quote_option (tenant_id, id),
  FOREIGN KEY (tenant_id, margin_confirmed_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, message_id) REFERENCES rfq_message (tenant_id, id)
);
SELECT app_enable_tenant_rls('customer_quote');
-- one live (draft or sent, not superseded) quotation per RFQ
CREATE UNIQUE INDEX customer_quote_live_uq ON customer_quote (tenant_id, rfq_id) WHERE status IN ('draft', 'sent');

-- ───────────────────────── send state, templates ─────────────────────────

ALTER TABLE rfq_message
  ADD COLUMN claimed_at timestamptz,                          -- the claim: one click sends once
  ADD COLUMN claimed_by uuid,
  ADD COLUMN provider_message_id text,
  ADD COLUMN rfc_message_id text,
  ADD COLUMN rfc_message_id_hash char(64),                    -- replies to it link back to the RFQ by this
  ADD COLUMN error text,
  ADD COLUMN signature_added boolean NOT NULL DEFAULT false;
CREATE INDEX rfq_message_rfc_hash_idx ON rfq_message (tenant_id, rfc_message_id_hash) WHERE rfc_message_id_hash IS NOT NULL;

ALTER TABLE company_setting ADD COLUMN send_hourly_cap int NOT NULL DEFAULT 30 CHECK (send_hourly_cap BETWEEN 1 AND 500);
ALTER TABLE app_user ADD COLUMN signature text;

-- The company's wording for mail it writes, per kind and language ({{placeholders}}); the code holds the defaults, this holds the company's own.
CREATE TABLE email_template (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  kind        text NOT NULL CHECK (kind IN ('quotation', 'customer_questions', 'customer_reminder', 'partner_request', 'partner_reminder', 'partner_followup')),
  language    text NOT NULL CHECK (language IN ('en', 'ar')),
  subject     text NOT NULL CHECK (length(subject) <= 300),
  body        text NOT NULL CHECK (length(body) <= 8000),
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, language)
);
SELECT app_enable_tenant_rls('email_template');

-- ───────────────────────── sanctions ─────────────────────────

CREATE TABLE sanction_list (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),     -- the company's own name for the list
  format        text NOT NULL CHECK (format IN ('csv', 'json', 'un_xml', 'ofac_xml')),
  list_date     date,                                                              -- the list's own date, when the file says
  file_sha256   char(64) NOT NULL,
  entry_count   int NOT NULL,
  imported_by   text NOT NULL,
  imported_at   timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,                                                       -- a newer version of the same name replaces it (kept)
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name, file_sha256)
);
SELECT app_enable_tenant_rls('sanction_list');

CREATE TABLE sanction_entry (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  list_id       uuid NOT NULL,
  ref           text NOT NULL,
  type          text NOT NULL CHECK (type IN ('person', 'organisation', 'vessel', 'other')),
  name          text NOT NULL,
  name_ar       text,
  aliases       text[] NOT NULL DEFAULT '{}',
  country       text,
  dob           text,
  id_numbers    text[] NOT NULL DEFAULT '{}',
  remarks       text,
  entry_hash    char(64) NOT NULL,                                                 -- of the fields that identify the party: a change to the entry changes the hash
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES sanction_list (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('sanction_entry');
CREATE INDEX sanction_entry_list_idx ON sanction_entry (tenant_id, list_id);

CREATE TABLE sanction_screening (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  subject_kind  text NOT NULL CHECK (subject_kind IN ('rfq', 'customer', 'partner')),
  subject_id    uuid NOT NULL,
  rfq_id        uuid,
  trigger       text NOT NULL CHECK (trigger IN ('send', 'create', 'rename', 'list_import', 'manual', 'rfq_change')),
  parties_hash  char(64) NOT NULL,
  lists         jsonb NOT NULL DEFAULT '[]',                                       -- [{id, name, list_date, imported_at}] as they were
  threshold     numeric(4, 3) NOT NULL,
  result        text NOT NULL CHECK (result IN ('clear', 'hits', 'no_lists')),
  screened_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('sanction_screening');
CREATE INDEX sanction_screening_subject_idx ON sanction_screening (tenant_id, subject_kind, subject_id, screened_at DESC);

CREATE TABLE sanction_hit (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  screening_id  uuid NOT NULL,
  subject_kind  text NOT NULL CHECK (subject_kind IN ('rfq', 'customer', 'partner')),
  subject_id    uuid NOT NULL,
  rfq_id        uuid,
  party_role    text NOT NULL,                                                     -- customer, contact, consignee, shipper, notify, partner, country
  party_name    text NOT NULL,
  list_id       uuid NOT NULL,
  entry_id      uuid,
  entry_name    text NOT NULL,
  entry_hash    char(64) NOT NULL,
  score         numeric(4, 3) NOT NULL,
  fingerprint   char(64) NOT NULL,                                                 -- of (party, entry hash): the same party against the same entry is one hit; a changed entry is a new one
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'not_same', 'confirmed', 'closed')),
  decided_by    uuid,
  decided_at    timestamptz,
  note          text CHECK (note IS NULL OR length(note) >= 10),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, subject_kind, subject_id, fingerprint),
  FOREIGN KEY (tenant_id, screening_id) REFERENCES sanction_screening (tenant_id, id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES sanction_list (tenant_id, id)
);
SELECT app_enable_tenant_rls('sanction_hit');
CREATE INDEX sanction_hit_open_idx ON sanction_hit (tenant_id, subject_kind, subject_id) WHERE status = 'open';

-- ───────────────────────── grants ─────────────────────────

GRANT SELECT, INSERT, UPDATE ON quote_option, customer_quote, sanction_screening, sanction_hit TO spot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON margin_rule, email_template TO spot_app;
GRANT SELECT, INSERT, UPDATE ON sanction_list TO spot_app;
GRANT SELECT, INSERT, DELETE ON sanction_entry TO spot_app;
