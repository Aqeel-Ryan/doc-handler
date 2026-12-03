-- 0001_spot: the consolidated schema for MARSA Spot, Round 1.
--
-- Contains: tenancy, people and sign-in, settings, mailboxes, customers, the RFQ with its lanes and the
-- "second lane?" review, audit (append-only, hash-chained), timeline, alerts, reference data and the
-- company's port aliases. Later rounds add tables in 0002+ (partners, messages, quotes, rates, sanctions...).
-- Applied migrations are never edited (checksums are verified by the runner).
--
-- Tenancy model (every table below that carries tenant_id):
--   * RLS is ENABLEd and FORCEd, so even the table owner is filtered
--   * the policy compares against app_current_tenant(), which is NULL when app.tenant_id is unset or empty,
--     so `tenant_id = NULL` is never true: zero rows (fails closed)
--   * child tables reference parents with composite (tenant_id, id) foreign keys, because FK checks bypass RLS
--     and would otherwise let company A point at company B's rows
-- Tables looked up BEFORE the company is known (credentials, sessions, tokens, throttles) carry no RLS and hold
-- only hashes.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE FUNCTION app_enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
    tbl);
END $$;

-- ───────────────────────── reference data (shared, read-only to the app) ─────────────────────────

-- UN/LOCODE. Loaded in full by `pnpm unlocode:import` (the committed seed is only a few rows).
-- functions: the 8-character function string of the standard (1 port, 2 rail, 3 road, 4 airport, 5 postal,
-- 6 multimodal, 7 fixed transport, B border crossing). iata: the IATA code where the table gives one.
CREATE TABLE ref_unlocode (
  code          text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}[A-Z2-9]{3}$'),
  country       char(2) NOT NULL,
  name          text NOT NULL,
  name_ascii    text,
  subdivision   text,
  functions     text,
  status        text,
  iata          text CHECK (iata IS NULL OR iata ~ '^[A-Z0-9]{3}$'),
  coordinates   text,
  timezone      text,
  source        text NOT NULL DEFAULT 'seed'
);
CREATE INDEX ref_unlocode_iata_idx ON ref_unlocode (iata) WHERE iata IS NOT NULL;
CREATE INDEX ref_unlocode_name_idx ON ref_unlocode (lower(name));
CREATE TABLE ref_currency (
  code         char(3) PRIMARY KEY,
  name         text NOT NULL,
  minor_units  smallint
);
-- No exchange rate is ever guessed. This table is filled by the company's own entry (round 6).
CREATE TABLE ref_fx_rate (
  base        char(3) NOT NULL,
  quote       char(3) NOT NULL,
  rate        numeric(18, 8) NOT NULL CHECK (rate > 0),
  valid_from  date NOT NULL,
  source      text NOT NULL,
  PRIMARY KEY (base, quote, valid_from)
);
-- Whether a reference table is complete. A lookup miss against an incomplete table is "cannot verify".
CREATE TABLE ref_dataset (
  name         text PRIMARY KEY,
  is_complete  boolean NOT NULL,
  version      text NOT NULL,
  loaded_at    timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── companies ─────────────────────────

CREATE TABLE company (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid GENERATED ALWAYS AS (id) STORED,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  country     char(2) NOT NULL DEFAULT 'QA',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id)
);
SELECT app_enable_tenant_rls('company');

-- The list of companies, readable without knowing the company (workers walk it).
CREATE TABLE company_directory (
  tenant_id uuid PRIMARY KEY REFERENCES company (id)
);
CREATE FUNCTION app_company_directory_add() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO company_directory (tenant_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER company_directory_add AFTER INSERT ON company FOR EACH ROW EXECUTE FUNCTION app_company_directory_add();

-- Company settings. One row per company. Defaults follow the product spec (section 11, 6, 12).
CREATE TABLE company_setting (
  tenant_id                    uuid PRIMARY KEY REFERENCES company (id),
  -- visibility: 'own_and_unassigned' (default) or 'all'. The Owner always sees all.
  rfq_visibility               text NOT NULL DEFAULT 'own_and_unassigned' CHECK (rfq_visibility IN ('own_and_unassigned', 'all')),
  common_mailbox_address       text CHECK (common_mailbox_address IS NULL OR common_mailbox_address = lower(btrim(common_mailbox_address))),
  -- assignment
  unclaimed_alert_hours        int NOT NULL DEFAULT 4 CHECK (unclaimed_alert_hours BETWEEN 1 AND 240),   -- counted in working hours
  working_days                 smallint[] NOT NULL DEFAULT '{0,1,2,3,4}',  -- 0 = Sunday ... 6 = Saturday; Friday (5) and Saturday (6) off
  working_start                time NOT NULL DEFAULT '08:00',
  working_end                  time NOT NULL DEFAULT '17:00',
  timezone                     text NOT NULL DEFAULT 'Asia/Qatar',
  -- sales defaults
  default_margin_pct           numeric(5, 2) NOT NULL DEFAULT 12 CHECK (default_margin_pct >= 0 AND default_margin_pct < 100),
  rfq_wait_hours               int NOT NULL DEFAULT 48 CHECK (rfq_wait_hours BETWEEN 1 AND 720),
  quote_currency               char(3) NOT NULL DEFAULT 'USD',
  quote_valid_days             int NOT NULL DEFAULT 7 CHECK (quote_valid_days BETWEEN 1 AND 365),
  -- optional minimum-margin warning per mode (never a block); null = off
  min_margin_pct               jsonb NOT NULL DEFAULT '{}',
  -- payment terms (round 8): off by default
  payment_terms_enabled        boolean NOT NULL DEFAULT false,
  payment_terms_standard_days  int[] NOT NULL DEFAULT '{0,7,15,30,45,60}',
  payment_terms_new_customer   text NOT NULL DEFAULT 'advance' CHECK (payment_terms_new_customer IN ('advance', 'on_delivery', 'credit')),
  payment_terms_max_days       int NOT NULL DEFAULT 0 CHECK (payment_terms_max_days >= 0),
  credit_cost_pct_per_30       numeric(5, 2),
  -- sanctions
  sanctions_max_age_days       int NOT NULL DEFAULT 7 CHECK (sanctions_max_age_days BETWEEN 1 AND 365),
  sanctions_review_threshold   numeric(4, 3) NOT NULL DEFAULT 0.880 CHECK (sanctions_review_threshold BETWEEN 0.5 AND 1),
  coordinators_may_clear       boolean NOT NULL DEFAULT false,
  blocked_countries            char(2)[] NOT NULL DEFAULT '{}',   -- the company's OWN list; empty by default
  -- sign-in
  mfa_required                 boolean NOT NULL DEFAULT false,
  -- mail inside the company: see docs/plans/SPOT-PLAN.md, Research A
  mail_via_gateway             boolean NOT NULL DEFAULT false,
  updated_at                   timestamptz NOT NULL DEFAULT now(),
  updated_by                   text
);
SELECT app_enable_tenant_rls('company_setting');

-- Company domains: mail from these counts as "inside the company". Never a public webmail domain (enforced in code).
CREATE TABLE company_domain (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES company (id),
  domain     text NOT NULL CHECK (domain = lower(btrim(domain)) AND domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, domain)
);
SELECT app_enable_tenant_rls('company_domain');

CREATE TABLE company_holiday (
  tenant_id  uuid NOT NULL REFERENCES company (id),
  day        date NOT NULL,
  note       text,
  PRIMARY KEY (tenant_id, day)
);
SELECT app_enable_tenant_rls('company_holiday');

CREATE TABLE company_branding (
  tenant_id     uuid PRIMARY KEY REFERENCES company (id),
  color         text CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  name_ar       text,
  contact_line  text,
  terms_en      text,
  terms_ar      text,
  logo_key      text,                       -- object-store key (png/jpeg), not a column blob
  updated_at    timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('company_branding');

-- The company's own place names: what a person confirmed once ("Doha port" -> QAHMD). Never guessed.
CREATE TABLE company_port_alias (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  alias_norm  text NOT NULL,
  locode      text NOT NULL REFERENCES ref_unlocode (code),
  confirmed_by text,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, alias_norm)
);
SELECT app_enable_tenant_rls('company_port_alias');

-- ───────────────────────── people and sign-in ─────────────────────────

CREATE TABLE app_user (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES company (id),
  email                 text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%'),
  email_verified_at     timestamptz,
  display_name          text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  -- a short handle for "allot: sara" lines; unique within the company
  handle                text CHECK (handle IS NULL OR handle ~ '^[a-z0-9][a-z0-9._-]{0,30}$'),
  role                  text NOT NULL CHECK (role IN ('owner', 'coordinator')),
  -- a permission, not a job title: the Owner names who reviews sanctions hits
  sanctions_reviewer    boolean NOT NULL DEFAULT false,
  language              text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar')),
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  created_by            text,
  UNIQUE (email),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX app_user_handle_uq ON app_user (tenant_id, handle) WHERE handle IS NOT NULL AND status = 'active';
SELECT app_enable_tenant_rls('app_user');

-- The last active Owner of a company can never be demoted, deactivated or removed.
CREATE FUNCTION app_user_keep_last_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'owner' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = OLD.tenant_id AND u.id <> OLD.id AND u.role = 'owner' AND u.status = 'active')
  THEN
    RAISE EXCEPTION 'last_owner: the last Owner cannot be removed or changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER app_user_last_owner BEFORE UPDATE OR DELETE ON app_user
  FOR EACH ROW EXECUTE FUNCTION app_user_keep_last_owner();

CREATE TABLE auth_credential (
  user_id              uuid PRIMARY KEY REFERENCES app_user (id),
  tenant_id            uuid NOT NULL REFERENCES company (id),
  email                text NOT NULL UNIQUE,
  password_hash        text NOT NULL,           -- Argon2id, PHC string
  failed_count         int NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  mfa_failed_count     int NOT NULL DEFAULT 0 CHECK (mfa_failed_count >= 0),
  mfa_locked_until     timestamptz,
  fail_alert_at        timestamptz,
  password_changed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_session (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    char(64) NOT NULL UNIQUE,      -- sha256(cookie value)
  csrf_hash     char(64) NOT NULL,             -- sha256(CSRF token); the browser sends the token in a header
  user_id       uuid NOT NULL REFERENCES app_user (id),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  ip            text,
  user_agent    text
);
CREATE INDEX auth_session_user_idx ON auth_session (user_id) WHERE revoked_at IS NULL;

-- One-time invite links. Copied by the Owner (no email is sent). Single use, hashed, expiring.
CREATE TABLE auth_token (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    char(64) NOT NULL UNIQUE,
  purpose       text NOT NULL CHECK (purpose IN ('invite')),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  email         text NOT NULL CHECK (email = lower(btrim(email))),
  role          text NOT NULL CHECK (role IN ('owner', 'coordinator')),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  revoked_at    timestamptz
);

CREATE TABLE user_mfa (
  user_id            uuid PRIMARY KEY REFERENCES app_user (id),
  tenant_id          uuid NOT NULL REFERENCES company (id),
  secret_ciphertext  text NOT NULL,
  confirmed_at       timestamptz,
  last_step          bigint,
  created_at         timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('user_mfa');
CREATE TABLE user_recovery_code (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES company (id),
  user_id    uuid NOT NULL REFERENCES app_user (id),
  code_hash  char(64) NOT NULL,
  used_at    timestamptz,
  UNIQUE (user_id, code_hash)
);
SELECT app_enable_tenant_rls('user_recovery_code');
CREATE TABLE auth_mfa_challenge (
  token_hash  char(64) PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES app_user (id),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  ip          text
);

CREATE TABLE signin_fail (
  kind            text NOT NULL CHECK (kind IN ('user')),
  subject         text NOT NULL CHECK (length(subject) = 64),
  ip_key          text NOT NULL CHECK (length(ip_key) BETWEEN 1 AND 100),
  fails           integer NOT NULL DEFAULT 0,
  last_fail_at    timestamptz NOT NULL DEFAULT now(),
  next_allowed_at timestamptz,
  PRIMARY KEY (kind, subject, ip_key)
);
CREATE INDEX signin_fail_subject_idx ON signin_fail (kind, subject, last_fail_at);
CREATE TABLE rate_hit (
  key          text NOT NULL CHECK (length(key) BETWEEN 1 AND 300),
  window_start timestamptz NOT NULL,
  n            integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX rate_hit_window_idx ON rate_hit (window_start);

-- ───────────────────────── mailboxes ─────────────────────────

-- A mailbox is either a coordinator's own ('personal': read, and send from it) or the company's common RFQ
-- mailbox ('common': read only, never sends; the check below makes that structural).
-- Tokens and passwords are sealed (AES-256-GCM, kernel keyring), never stored in the clear.
CREATE TABLE mailbox (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES company (id),
  user_id            uuid NOT NULL,                 -- who connected it
  kind               text NOT NULL DEFAULT 'personal' CHECK (kind IN ('personal', 'common')),
  provider           text NOT NULL CHECK (provider IN ('google', 'microsoft', 'imap')),
  address            text NOT NULL CHECK (address = lower(btrim(address))),
  status             text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'reconnect_needed', 'disconnected')),
  status_reason      text,                          -- auth | imap_disabled | certificate | unreachable
  token_ciphertext   text,
  scopes             text[] NOT NULL DEFAULT '{}',
  imap_host          text,
  imap_port          int CHECK (imap_port BETWEEN 1 AND 65535),
  imap_security      text CHECK (imap_security IN ('tls', 'starttls')),
  smtp_host          text,
  smtp_port          int CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_security      text CHECK (smtp_security IN ('tls', 'starttls')),
  username           text,
  password_ciphertext text,
  preset             text,
  save_sent_copy     boolean NOT NULL DEFAULT true,
  sent_folder        text,
  -- reading
  sync_state         text NOT NULL DEFAULT 'preview' CHECK (sync_state IN ('preview', 'active')),
  paused             boolean NOT NULL DEFAULT false,
  paused_by          text,
  window_start       timestamptz,
  cursor             text,
  cursor_validity    text,
  daily_cap          int NOT NULL DEFAULT 500 CHECK (daily_cap BETWEEN 1 AND 10000),
  daily_count        int NOT NULL DEFAULT 0,
  daily_date         date,
  backoff_until      timestamptz,
  failures           int NOT NULL DEFAULT 0,
  last_error         text,
  last_sync_at       timestamptz,
  -- sending: its own consent. A common mailbox can never send.
  send_allowed       boolean NOT NULL DEFAULT false,
  send_paused        boolean NOT NULL DEFAULT false,
  send_paused_by     text,
  hourly_send_cap    int NOT NULL DEFAULT 20 CHECK (hourly_send_cap BETWEEN 1 AND 1000),
  connected_at       timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
  CONSTRAINT mailbox_common_never_sends CHECK (kind <> 'common' OR (send_allowed = false))
);
SELECT app_enable_tenant_rls('mailbox');
CREATE UNIQUE INDEX mailbox_address_uq ON mailbox (tenant_id, address) WHERE status <> 'disconnected';
CREATE UNIQUE INDEX mailbox_one_common_uq ON mailbox (tenant_id) WHERE kind = 'common' AND status <> 'disconnected';

-- Which company a mailbox belongs to, readable before the company is known (a worker picks a mailbox first).
CREATE TABLE mailbox_registry (
  mailbox_id  uuid PRIMARY KEY REFERENCES mailbox (id),
  tenant_id   uuid NOT NULL REFERENCES company (id)
);
-- A single-use mark for OAuth state values.
CREATE TABLE oauth_state_use (
  nonce_hash text PRIMARY KEY CHECK (length(nonce_hash) = 64),
  used_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_state_use_at_idx ON oauth_state_use (used_at);

-- ───────────────────────── customers ─────────────────────────

CREATE TABLE customer (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES company (id),
  name              text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  name_norm         text NOT NULL,
  country           char(2),
  language          text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'both')),
  account_owner_id  uuid,
  -- optional credit terms (round 8; used only when the company switch is on)
  terms_kind        text CHECK (terms_kind IN ('advance', 'on_delivery', 'credit')),
  terms_days        int CHECK (terms_days >= 0),
  credit_limit      numeric(14, 2) CHECK (credit_limit >= 0),
  credit_currency   char(3),
  credit_note       text,
  credit_review_on  date,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, account_owner_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('customer');
CREATE INDEX customer_name_idx ON customer (tenant_id, name_norm);

CREATE TABLE customer_contact (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES company (id),
  customer_id  uuid NOT NULL,
  name         text NOT NULL,
  email        text CHECK (email IS NULL OR email = lower(btrim(email))),
  phone        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id)
);
SELECT app_enable_tenant_rls('customer_contact');
CREATE INDEX customer_contact_email_idx ON customer_contact (tenant_id, email);

-- ───────────────────────── the RFQ ─────────────────────────

CREATE TABLE rfq_counter (
  tenant_id  uuid NOT NULL REFERENCES company (id),
  year       int NOT NULL,
  last_n     int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, year)
);
SELECT app_enable_tenant_rls('rfq_counter');

CREATE TABLE rfq (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES company (id),
  reference             text NOT NULL CHECK (reference ~ '^RFQ-[0-9]{4}-[0-9]{4,}$'),
  customer_id           uuid,
  contact_id            uuid,
  -- who gets the reply: the customer (default) or, by one click recorded on the timeline, the requester
  reply_to_requester    boolean NOT NULL DEFAULT false,
  -- cargo facts belong to the RFQ, not the lane
  goods                 text,
  weight_kg             numeric(12, 3) CHECK (weight_kg >= 0),
  volume_cbm            numeric(12, 3) CHECK (volume_cbm >= 0),
  pieces                jsonb NOT NULL DEFAULT '[]',
  dangerous_goods       boolean NOT NULL DEFAULT false,
  reefer                boolean NOT NULL DEFAULT false,
  out_of_gauge          boolean NOT NULL DEFAULT false,
  incoterm              text CHECK (incoterm IN ('EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP')),
  -- is OUR customer the buyer or the seller? Import = buyer, export = seller by default; changeable; cross-trade asks.
  customer_role         text CHECK (customer_role IN ('buyer', 'seller')),
  customer_role_set_by  text,                                  -- 'default' | user:<id>
  ready_date            date,
  needed_by             date,
  -- transshipment is a preference of the RFQ, never a second lane
  transshipment_pref    text NOT NULL DEFAULT 'acceptable' CHECK (transshipment_pref IN ('direct_only', 'acceptable', 'via_hub')),
  via_hub_locode        text REFERENCES ref_unlocode (code),
  stage                 text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'sourcing', 'compare', 'quote', 'awaiting', 'closed')),
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paused', 'won', 'lost', 'expired', 'cancelled')),
  lost_reason           text,
  -- assignment
  assignee_id           uuid,
  assigned_how          text CHECK (assigned_how IN ('allotted', 'own_mailbox', 'account_owner', 'lane_rule', 'claimed', 'passed_on', 'reassigned', 'manual', 'created')),
  assigned_note         text,                                  -- e.g. why it was left unassigned
  assigned_at           timestamptz,
  passed_from_id        uuid,                                  -- the coordinator who passed it on (read-only after)
  created_by_id         uuid,
  forwarded_by_id       uuid,
  requested_by_id       uuid,
  requested_by_email    text CHECK (requested_by_email IS NULL OR requested_by_email = lower(btrim(requested_by_email))),
  source                text NOT NULL DEFAULT 'form' CHECK (source IN ('common_mailbox', 'own_mailbox', 'inside_mail', 'form', 'paste')),
  source_mailbox_id     uuid,
  thread_message_id     text,                                  -- the customer's original Message-ID, when known
  thread_subject        text,
  unclaimed_alerted_at  timestamptz,
  flags                 jsonb NOT NULL DEFAULT '[]',
  assumptions           jsonb NOT NULL DEFAULT '[]',
  open_questions        jsonb NOT NULL DEFAULT '[]',
  possible_duplicate_of uuid,
  held_reason           text,                                  -- why partner requests wait (duplicate, customer to pick, ...)
  rfq_deadline          timestamptz,
  margin_pct            numeric(5, 2) CHECK (margin_pct >= 0 AND margin_pct < 100),
  margin_set_by         text,
  margin_set_at         timestamptz,
  selected_quote_id     uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, reference),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES customer_contact (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, passed_from_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, forwarded_by_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, source_mailbox_id) REFERENCES mailbox (tenant_id, id),
  FOREIGN KEY (tenant_id, possible_duplicate_of) REFERENCES rfq (tenant_id, id),
  CONSTRAINT rfq_via_hub_needs_hub CHECK (transshipment_pref <> 'via_hub' OR via_hub_locode IS NOT NULL)
);
SELECT app_enable_tenant_rls('rfq');
CREATE INDEX rfq_assignee_idx ON rfq (tenant_id, assignee_id) WHERE status = 'open';
CREATE INDEX rfq_status_idx ON rfq (tenant_id, status, stage);
CREATE INDEX rfq_customer_idx ON rfq (tenant_id, customer_id);
CREATE INDEX rfq_thread_idx ON rfq (tenant_id, thread_message_id) WHERE thread_message_id IS NOT NULL;

-- A lane: one origin to one destination in one mode. An RFQ starts with one. The data model allows more than
-- the two the screens show. "Lanes must join" (lane N's destination is lane N+1's origin) is enforced in code.
CREATE TABLE rfq_lane (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  rfq_id          uuid NOT NULL,
  seq             smallint NOT NULL CHECK (seq >= 1),
  mode            text NOT NULL CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  origin_locode   text REFERENCES ref_unlocode (code),      -- never guessed: null until a person confirms
  origin_text     text,                                      -- what was written
  dest_locode     text REFERENCES ref_unlocode (code),
  dest_text       text,
  -- the mode's equipment: FCL {container_type,count}; LCL {cbm,kg}; AIR {pieces,chargeable_kg}; FTL {trucks,truck_type}; LTL {pallets,kg,cbm}
  equipment       jsonb NOT NULL DEFAULT '{}',
  added_by        text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (rfq_id, seq),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('rfq_lane');

-- "This rate stops at X. Does this RFQ need a second lane?"  Raised once per (RFQ, kind, evidence key).
CREATE TABLE lane_review (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  rfq_id           uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('price_stops_short', 'customer_named_second_leg')),
  evidence_key     text NOT NULL,                   -- e.g. the partner quote id, or a hash of the customer's words
  partner_quote_id uuid,                            -- foreign key added with the partner tables (round 3)
  stops_at_locode  text REFERENCES ref_unlocode (code),
  evidence_text    text,                            -- the partner's own words (a quote), never invented
  state            text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered')),
  answer           text CHECK (answer IN ('one_lane_enough', 'add_lane')),
  answered_by      text,
  answered_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (rfq_id, kind, evidence_key),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT lane_review_answered CHECK ((state = 'open' AND answer IS NULL) OR (state = 'answered' AND answer IS NOT NULL AND answered_by IS NOT NULL))
);
SELECT app_enable_tenant_rls('lane_review');

-- ───────────────────────── timeline and alerts ─────────────────────────

-- What happened on an RFQ, for people to read. Automatic entries say so. Mail text is never put here.
CREATE TABLE timeline_event (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES company (id),
  rfq_id      uuid,
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor       text NOT NULL,                       -- user:<id> | system:<component>
  automatic   boolean NOT NULL DEFAULT false,
  kind        text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id)
);
SELECT app_enable_tenant_rls('timeline_event');
CREATE INDEX timeline_event_rfq_idx ON timeline_event (tenant_id, rfq_id, id DESC);

CREATE TABLE alert (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  kind        text NOT NULL,
  rfq_id      uuid,
  text        text NOT NULL,                       -- a reference and a short line; never a document or an address
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id)
);
SELECT app_enable_tenant_rls('alert');
CREATE INDEX alert_user_idx ON alert (tenant_id, user_id) WHERE read_at IS NULL;

-- ───────────────────────── audit (append-only, hash-chained) ─────────────────────────

CREATE TABLE audit_entry (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES company (id),
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor       text NOT NULL,
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  data        jsonb NOT NULL DEFAULT '{}'
);
SELECT app_enable_tenant_rls('audit_entry');
CREATE INDEX audit_entry_entity_idx ON audit_entry (tenant_id, entity, entity_id);

CREATE FUNCTION audit_entry_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER audit_entry_no_update BEFORE UPDATE OR DELETE ON audit_entry FOR EACH ROW EXECUTE FUNCTION audit_entry_immutable();
CREATE TRIGGER audit_entry_no_truncate BEFORE TRUNCATE ON audit_entry FOR EACH STATEMENT EXECUTE FUNCTION audit_entry_immutable();

-- Tamper evidence: one chain row per audit row (hash over the previous hash and the row). Written by a trigger
-- that runs as the schema owner, so the app role can only READ the chain.
CREATE FUNCTION audit_lp(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN t IS NULL THEN '-' ELSE length(t)::text || ':' || t END $$;
CREATE FUNCTION audit_row_hash(prev bytea, e audit_entry) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
  SELECT sha256(prev || convert_to(
    audit_lp(e.id::text) || '|' || audit_lp(e.tenant_id::text) || '|' || audit_lp(to_char(e.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')) || '|' ||
    audit_lp(e.actor) || '|' || audit_lp(e.action) || '|' || audit_lp(e.entity) || '|' || audit_lp(e.entity_id) || '|' || audit_lp(e.data::text), 'UTF8'))
$$;
CREATE TABLE audit_chain (
  entry_id   bigint PRIMARY KEY REFERENCES audit_entry (id),
  tenant_id  uuid NOT NULL REFERENCES company (id),
  seq        bigint NOT NULL CHECK (seq >= 1),
  prev_hash  bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  hash       bytea NOT NULL CHECK (octet_length(hash) = 32),
  UNIQUE (tenant_id, seq)
);
SELECT app_enable_tenant_rls('audit_chain');
CREATE TABLE audit_chain_head (
  tenant_id  uuid PRIMARY KEY REFERENCES company (id),
  seq        bigint NOT NULL,
  hash       bytea NOT NULL CHECK (octet_length(hash) = 32)
);
SELECT app_enable_tenant_rls('audit_chain_head');
CREATE FUNCTION audit_chain_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER audit_chain_no_change BEFORE UPDATE OR DELETE ON audit_chain FOR EACH ROW EXECUTE FUNCTION audit_chain_immutable();
CREATE TRIGGER audit_chain_no_truncate BEFORE TRUNCATE ON audit_chain FOR EACH STATEMENT EXECUTE FUNCTION audit_chain_immutable();
CREATE FUNCTION audit_chain_append() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h audit_chain_head%ROWTYPE; nh bytea;
BEGIN
  INSERT INTO audit_chain_head (tenant_id, seq, hash) VALUES (NEW.tenant_id, 0, decode(repeat('00', 32), 'hex')) ON CONFLICT (tenant_id) DO NOTHING;
  SELECT * INTO h FROM audit_chain_head WHERE tenant_id = NEW.tenant_id FOR UPDATE;
  nh := audit_row_hash(h.hash, NEW);
  INSERT INTO audit_chain (entry_id, tenant_id, seq, prev_hash, hash) VALUES (NEW.id, NEW.tenant_id, h.seq + 1, h.hash, nh);
  UPDATE audit_chain_head SET seq = h.seq + 1, hash = nh WHERE tenant_id = NEW.tenant_id;
  RETURN NULL;
END $$;
CREATE TRIGGER audit_entry_chain AFTER INSERT ON audit_entry FOR EACH ROW EXECUTE FUNCTION audit_chain_append();

-- ───────────────────────── model-call log ─────────────────────────

-- Every model call is logged with its task and cost (the call layer refuses to run without a sink).
CREATE TABLE llm_usage (
  id              bigserial PRIMARY KEY,
  tenant_id       uuid REFERENCES company (id),
  at              timestamptz NOT NULL DEFAULT now(),
  task            text NOT NULL,
  model           text NOT NULL,
  status          text NOT NULL CHECK (status IN ('ok', 'failed', 'replayed')),
  input_tokens    int,
  output_tokens   int,
  cost            numeric(12, 6),
  currency        char(3) NOT NULL DEFAULT 'USD'
);
SELECT app_enable_tenant_rls('llm_usage');

-- ───────────────────────── grants ─────────────────────────

GRANT USAGE ON SCHEMA public TO spot_app;
GRANT EXECUTE ON FUNCTION app_current_tenant() TO spot_app;
GRANT SELECT ON ref_unlocode, ref_currency, ref_fx_rate, ref_dataset, company_directory TO spot_app;
GRANT SELECT, INSERT, UPDATE ON ref_fx_rate TO spot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  company, company_setting, company_domain, company_holiday, company_branding, company_port_alias,
  app_user, user_mfa, user_recovery_code, mailbox, customer, customer_contact,
  rfq, rfq_counter, rfq_lane, lane_review, alert
  TO spot_app;
GRANT SELECT, INSERT ON timeline_event, llm_usage TO spot_app;
GRANT USAGE ON SEQUENCE timeline_event_id_seq, llm_usage_id_seq TO spot_app;
GRANT SELECT, INSERT, UPDATE ON auth_credential, auth_session, auth_token, auth_mfa_challenge TO spot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON signin_fail, rate_hit TO spot_app;
GRANT SELECT, INSERT ON mailbox_registry TO spot_app;
GRANT SELECT, INSERT, DELETE ON oauth_state_use TO spot_app;
GRANT SELECT, INSERT ON audit_entry TO spot_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_entry FROM spot_app;
GRANT USAGE ON SEQUENCE audit_entry_id_seq TO spot_app;
GRANT SELECT ON audit_chain, audit_chain_head TO spot_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_chain, audit_chain_head FROM spot_app;
REVOKE UPDATE, DELETE, TRUNCATE ON timeline_event FROM spot_app;
-- the app creates companies only through the CLI, which connects as the owner; the app role may update its own
GRANT INSERT ON company, company_setting TO spot_app;
