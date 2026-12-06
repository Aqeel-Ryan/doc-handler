-- 0052: learned entries and the suggested stage (learning, round L2; docs/plans/LEARNING.md 3.2 to 3.6 as reconciled in docs/records/LEARNING-RECONCILE.md; decisions 15 and 46).
-- 1. learned_entry: one row per narrow, exact, per-company key (kind, field, where the text came from, mode for places, and the HMAC of the normalised phrase). Created ONLY by recordReview with a real person
--    (created_by is NOT NULL and a foreign key to app_user: a system actor or a null user cannot make a row). Nothing about price, coverage, a sanctions match, an approval, Send or a number from an image is ever an entry.
-- 2. entry_review: which logged reviews made an entry (pointer to review_log, which is append-only).
-- 3. entry_use: what the SERVER showed or applied on an RFQ (the "seen" record) and what became of it (accepted as shown, corrected, undone): the base of "from N earlier reviews", Undo, and of deciding that
--    a review was of a value the person saw.
-- 4. learning_secret: the per-company secret that keys the hashes (sealed with the kernel keyring's own LEARN purpose, bound to its row).
-- 5. company_setting.learning_paused (the Owner's Pause all learning) and learning_trusted_kinds (the Owner's per-kind switch that lets the strict threshold drop the "recommended" mark; empty = off).
-- 6. review_log.basis gains 'accepted_as_shown': a value the person saw as recommended and accepted with the screen's own button (never an unseen agreement, never in the accuracy bound).
ALTER TABLE review_log DROP CONSTRAINT review_log_basis_check;
ALTER TABLE review_log ADD CONSTRAINT review_log_basis_check CHECK (basis IN ('person', 'carried', 'matched', 'customer_answer', 'copied', 'carried_undo', 'accepted_as_shown'));

ALTER TABLE company_setting ADD COLUMN learning_paused boolean NOT NULL DEFAULT false;
ALTER TABLE company_setting ADD COLUMN learning_trusted_kinds text[] NOT NULL DEFAULT '{}';

CREATE TABLE learning_secret (
  tenant_id  uuid PRIMARY KEY REFERENCES company (id),
  sealed     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('learning_secret');
GRANT SELECT, INSERT ON learning_secret TO spot_app;

CREATE TABLE learned_entry (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  kind             text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,63}$'),
  field            text NOT NULL DEFAULT '' CHECK (field = '' OR field ~ '^[a-z][a-z0-9_.]{0,63}$'),
  ctx_type         text NOT NULL CHECK (ctx_type IN ('company', 'partner', 'customer', 'sender', 'mailbox')),
  ctx_ref          text NOT NULL DEFAULT '' CHECK (char_length(ctx_ref) <= 80),         -- a partner/customer/mailbox id, or the HMAC of a sender; '' for company-wide (place words)
  mode             text NOT NULL DEFAULT '' CHECK (mode IN ('', 'sea', 'air', 'road')),  -- places only
  key_hash         text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),                    -- HMAC-SHA256(company secret, normalised phrase)
  key_display      text CHECK (key_display IS NULL OR char_length(key_display) <= 300),  -- partner text, or a short customer name or place; never a customer sentence
  value            jsonb NOT NULL CHECK (octet_length(value::text) <= 1200),
  state            text NOT NULL DEFAULT 'learning' CHECK (state IN ('learning', 'trusted', 'revoked')),
  agreements       int NOT NULL DEFAULT 0 CHECK (agreements >= 0),
  agreements_unseen int NOT NULL DEFAULT 0 CHECK (agreements_unseen >= 0),
  accepted         int NOT NULL DEFAULT 0 CHECK (accepted >= 0),                         -- accepted as shown: never counted in the accuracy bound
  corrections      int NOT NULL DEFAULT 0 CHECK (corrections >= 0),
  unresolved       int NOT NULL DEFAULT 0 CHECK (unresolved >= 0),                       -- times the learned value no longer resolved (a deleted customer, an unknown place) and was skipped
  streak           int NOT NULL DEFAULT 0 CHECK (streak >= 0),                           -- agreeing reviews in a row since the last correction
  measured_streak  int NOT NULL DEFAULT 0 CHECK (measured_streak >= 0),                 -- of those, the ones that measure accuracy (the person did not see the value)
  streak_rfqs      uuid[] NOT NULL DEFAULT '{}',                                         -- the distinct RFQs of the streak (at most 100)
  agreed_by        uuid[] NOT NULL DEFAULT '{}',                                         -- the distinct people who agreed (at most 20)
  private_to       uuid,                                                                 -- learned from a personal mailbox: private to that person until a second user agrees
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_review_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at     timestamptz,
  demoted_at       timestamptz,
  demoted_reason   text CHECK (demoted_reason IS NULL OR char_length(demoted_reason) <= 60),
  revoked_by       uuid,
  revoked_at       timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, kind, field, ctx_type, ctx_ref, mode, key_hash),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, private_to) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, revoked_by) REFERENCES app_user (tenant_id, id),
  CONSTRAINT learned_entry_revoked CHECK ((state = 'revoked') = (revoked_at IS NOT NULL))
);
SELECT app_enable_tenant_rls('learned_entry');
CREATE INDEX learned_entry_kind_idx ON learned_entry (tenant_id, kind, state);
GRANT SELECT, INSERT, UPDATE ON learned_entry TO spot_app;

CREATE TABLE entry_review (
  tenant_id     uuid NOT NULL REFERENCES company (id),
  entry_id      uuid NOT NULL,
  review_log_id bigint NOT NULL,                                                        -- a pointer: the log is append-only
  outcome       text NOT NULL CHECK (outcome IN ('created', 'agree', 'agree_unseen', 'accepted_as_shown', 'correct')),
  rfq_id        uuid,
  at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (entry_id, review_log_id),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES learned_entry (tenant_id, id)
);
SELECT app_enable_tenant_rls('entry_review');
GRANT SELECT, INSERT ON entry_review TO spot_app;

CREATE TABLE entry_use (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  entry_id    uuid NOT NULL,
  rfq_id      uuid NOT NULL,
  target      text NOT NULL CHECK (target ~ '^[a-z0-9_.:-]{1,80}$'),                    -- where on the RFQ: lane1.origin, customer_name, customer_pick, image.goods, quote:<id>.unit
  value       jsonb NOT NULL CHECK (octet_length(value::text) <= 1200),
  status      text NOT NULL DEFAULT 'shown' CHECK (status IN ('shown', 'accepted', 'corrected', 'undone')),
  recommended boolean NOT NULL DEFAULT true,                                             -- the mark that was shown (false: the entry was trusted)
  from_count  int NOT NULL DEFAULT 0,                                                    -- "from N earlier reviews", as shown
  shown_to    uuid,                                                                      -- the person the screen showed it to: only that person's button can accept it, and only their review is of a value they saw
  shown_at    timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  ended_by    uuid,
  UNIQUE (tenant_id, entry_id, rfq_id, target),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES learned_entry (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, shown_to) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('entry_use');
CREATE INDEX entry_use_rfq_idx ON entry_use (tenant_id, rfq_id);
GRANT SELECT, INSERT, UPDATE ON entry_use TO spot_app;
