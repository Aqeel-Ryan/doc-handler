-- 0057: possible duplicates are FLAGGED for a person, never merged (data audit item 8, decision 47).
-- duplicate_flag holds one row per pair of customers, contacts or partners that look alike (similar name once legal suffixes are dropped, a shared email, a shared domain, a shared partner address). The pair is stored once (a_id < b_id).
-- A person may say "Not a duplicate": the row stays with who decided and when, and the pair is never flagged again. Nothing here changes a customer, contact or partner.
CREATE TABLE duplicate_flag (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  entity      text NOT NULL CHECK (entity IN ('customer', 'contact', 'partner')),
  a_id        uuid NOT NULL,
  b_id        uuid NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('similar_name', 'shared_email', 'shared_domain', 'shared_address')),
  score       numeric CHECK (score IS NULL OR (score >= 0 AND score <= 1)),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'not_duplicate')),
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (a_id < b_id),
  CHECK ((status = 'open') = (decided_by IS NULL)),
  UNIQUE (tenant_id, entity, a_id, b_id),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('duplicate_flag');
CREATE INDEX duplicate_flag_a_idx ON duplicate_flag (tenant_id, entity, a_id);
CREATE INDEX duplicate_flag_b_idx ON duplicate_flag (tenant_id, entity, b_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON duplicate_flag TO spot_app;
