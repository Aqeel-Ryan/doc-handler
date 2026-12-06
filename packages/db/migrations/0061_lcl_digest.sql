-- 0061: the LCL digest (DECISIONS 50 and 51; round 1.5 of batch 1). A per-user switch (the ask-once choice 'lcl_digest' in user_choice, off until the person answers). When it is on, once a week the worker writes
-- ONE digest text for that person: their OWN LCL RFQs quoted or won in the week, by lane (volume, weight, ready date, stage; NO price, no customer name). The worker NEVER touches a mailbox and never sends: the text
-- waits here; the person presses "Open as a draft in my mailbox" (the existing compose draft route of their OWN mailbox) and sends it themselves (decision 42). The address is typed once by the person and must be
-- INSIDE the company (a registered user, or an address on one of the company's own domains).
CREATE TABLE lcl_digest_setting (
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  to_addr     text NOT NULL CHECK (to_addr = lower(btrim(to_addr)) AND char_length(to_addr) <= 320 AND to_addr LIKE '%_@_%'),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('lcl_digest_setting');
GRANT SELECT, INSERT, UPDATE ON lcl_digest_setting TO spot_app;

CREATE TABLE lcl_digest (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  week_start  date NOT NULL,
  to_addr     text NOT NULL CHECK (to_addr = lower(btrim(to_addr)) AND char_length(to_addr) <= 320),
  subject     text NOT NULL CHECK (char_length(subject) <= 200),
  body        text NOT NULL CHECK (char_length(body) <= 20000),
  rfq_count   integer NOT NULL CHECK (rfq_count >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, week_start),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('lcl_digest');
CREATE INDEX lcl_digest_user_idx ON lcl_digest (tenant_id, user_id, week_start DESC);
GRANT SELECT, INSERT ON lcl_digest TO spot_app;   -- never UPDATE or DELETE

-- the data dictionary (decision 47): a comment on every new table and column
COMMENT ON TABLE lcl_digest IS 'One weekly digest text the worker prepared for a person: their own LCL RFQs quoted or won in the week, no prices (never sent by MARSA).';
COMMENT ON COLUMN lcl_digest.id IS 'The identifier of the digest.';
COMMENT ON COLUMN lcl_digest.tenant_id IS 'The company this digest belongs to.';
COMMENT ON COLUMN lcl_digest.user_id IS 'The person whose own LCL RFQs the digest lists.';
COMMENT ON COLUMN lcl_digest.week_start IS 'The Monday of the week the digest covers (company local date).';
COMMENT ON COLUMN lcl_digest.to_addr IS 'The address the digest is for (inside the company). [personal data]';
COMMENT ON COLUMN lcl_digest.subject IS 'The subject line of the draft.';
COMMENT ON COLUMN lcl_digest.body IS 'The digest text: RFQ references, lanes, volume, weight, ready date and stage; no prices.';
COMMENT ON COLUMN lcl_digest.rfq_count IS 'How many RFQs the digest lists.';
COMMENT ON COLUMN lcl_digest.created_at IS 'When the worker prepared the digest. A moment in time, stored in UTC.';
COMMENT ON TABLE lcl_digest_setting IS 'Where one person''s weekly LCL digest is addressed (an address inside the company), set once by the person.';
COMMENT ON COLUMN lcl_digest_setting.tenant_id IS 'The company this setting belongs to.';
COMMENT ON COLUMN lcl_digest_setting.user_id IS 'The person whose digest it is.';
COMMENT ON COLUMN lcl_digest_setting.to_addr IS 'The address inside the company the person sends their weekly digest to. [personal data]';
COMMENT ON COLUMN lcl_digest_setting.updated_at IS 'When the person last set the address. A moment in time, stored in UTC.';
