-- 0027: Aqeel, the assistant inside the app (docs/plans/AQEEL.md sections F, H, I). A conversation is private to its person and purged after the company's retention days.
-- A confirm card holds NO text: only ids, parameters and hashes. Nothing here can send: the click goes to the normal route.
ALTER TABLE company_setting
  ADD COLUMN aqeel_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN aqeel_retention_days int NOT NULL DEFAULT 30 CHECK (aqeel_retention_days BETWEEN 1 AND 365),
  ADD COLUMN aqeel_daily_questions int NOT NULL DEFAULT 60 CHECK (aqeel_daily_questions BETWEEN 0 AND 1000),
  ADD COLUMN aqeel_daily_usd numeric(8, 4) NOT NULL DEFAULT 0.25 CHECK (aqeel_daily_usd >= 0 AND aqeel_daily_usd <= 100),
  -- used from Round 10: off = no cost, margin, partner rate or price ever reaches a WhatsApp answer
  ADD COLUMN whatsapp_prices_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE llm_usage ADD COLUMN user_id uuid;
ALTER TABLE llm_usage ADD CONSTRAINT llm_usage_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id);
CREATE INDEX llm_usage_user_day_idx ON llm_usage (tenant_id, user_id, at) WHERE user_id IS NOT NULL;

CREATE TABLE aqeel_conversation (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  channel     text NOT NULL DEFAULT 'app' CHECK (channel IN ('app', 'whatsapp')),
  started_at  timestamptz NOT NULL DEFAULT now(),
  last_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('aqeel_conversation');
CREATE INDEX aqeel_conversation_user_idx ON aqeel_conversation (tenant_id, user_id, last_at DESC);

CREATE TABLE aqeel_message (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq              bigserial,
  tenant_id        uuid NOT NULL REFERENCES company (id),
  conversation_id  uuid NOT NULL,
  user_id          uuid NOT NULL,
  role             text NOT NULL CHECK (role IN ('user', 'aqeel')),
  -- a pasted block is replaced by its length; the answer of a turn that read mail is not kept
  text             text NOT NULL CHECK (length(text) <= 4000),
  language         text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar')),
  refs             jsonb NOT NULL DEFAULT '[]',        -- [{type, id, ref?, name?}] our own ids only: links, and what the planner may name next
  tools            text[] NOT NULL DEFAULT '{}',
  card_ids         uuid[] NOT NULL DEFAULT '{}',
  tainted          boolean NOT NULL DEFAULT false,
  counted          boolean NOT NULL DEFAULT false,     -- a question that asked the model: counts against the daily cap
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES aqeel_conversation (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('aqeel_message');
CREATE INDEX aqeel_message_user_idx ON aqeel_message (tenant_id, user_id, created_at DESC);

-- The daily question count survives "clear my conversation": one row per counted question, no text.
CREATE TABLE aqeel_question_log (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  asked_at    timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('aqeel_question_log');
CREATE INDEX aqeel_question_log_idx ON aqeel_question_log (tenant_id, user_id, asked_at);

CREATE TABLE aqeel_card (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  user_id         uuid NOT NULL,
  conversation_id uuid,
  action          text NOT NULL CHECK (action IN ('send', 'claim', 'pass_on', 'extend', 'outcome', 'create_rfq')),
  rfq_id          uuid,
  message_id      uuid,
  params          jsonb NOT NULL DEFAULT '{}',          -- hours, reason code, outcome, the colleague's id
  content_hash    char(64),                             -- send only: the hash of what was shown
  state_digest    char(64),                             -- the facts the person saw
  state           text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'used', 'confirmed', 'refused', 'expired', 'superseded', 'dismissed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  result_status   int,
  result_code     text,
  superseded_by   uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES aqeel_conversation (tenant_id, id) ON DELETE SET NULL (conversation_id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, message_id) REFERENCES rfq_message (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('aqeel_card');
CREATE INDEX aqeel_card_user_idx ON aqeel_card (tenant_id, user_id, created_at DESC);

-- A polished note: the person's own words, kept so that "use my words as typed" is one click. Purged with the conversation.
CREATE TABLE aqeel_polish (
  message_id     uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES company (id),
  user_id        uuid NOT NULL,
  typed_body     text NOT NULL,
  polished_body  text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, message_id) REFERENCES rfq_message (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('aqeel_polish');

GRANT SELECT, INSERT, UPDATE, DELETE ON aqeel_conversation, aqeel_message, aqeel_question_log, aqeel_card, aqeel_polish TO spot_app;
GRANT USAGE ON SEQUENCE aqeel_message_seq_seq, aqeel_question_log_id_seq TO spot_app;
