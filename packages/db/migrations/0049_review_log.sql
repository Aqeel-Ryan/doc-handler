-- 0049: the review log (learning, round L1; docs/plans/LEARNING.md 3.1, reconciled with DECISIONS.md in docs/records/LEARNING-RECONCILE.md).
-- One row per REVIEW: a person confirming, correcting or rejecting what the system answered (or answering what it left open), written by the SERVICE function that does the person's action, in the same transaction.
-- Append-only (grants and triggers refuse UPDATE, DELETE and TRUNCATE, like the audit log). Changes nothing a person sees; nothing is learned or applied from it yet.
-- What it never holds: the mail, a subject, a sender address of mail that is not an RFQ (decision 13), mail the user wrote himself (decision 42), a price advice (decision 19). Text is short: every string is cut to 300 characters
-- by the code before it gets here, and the CHECKs below refuse a row that is bigger than that anyway.
CREATE TABLE review_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES company (id),
  at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  kind          text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,63}$'),              -- the review point, a stable word (packages/kernel/src/review-log.ts)
  field         text CHECK (field IS NULL OR field ~ '^[a-z][a-z0-9_.]{0,63}$'),      -- the field within it ("currency", "unit", "origin" ...)
  user_id       uuid NOT NULL,                                                       -- a real person, always (a system actor is never a reviewer)
  via           text NOT NULL DEFAULT 'web' CHECK (via IN ('web', 'aqeel')),
  rfq_id        uuid,
  ctx_type      text CHECK (ctx_type IN ('partner', 'customer', 'mailbox')),         -- where the text came from: ids only, never names
  ctx_id        uuid,
  system_answer jsonb CHECK (system_answer IS NULL OR octet_length(system_answer::text) <= 1200),
  person_answer jsonb CHECK (person_answer IS NULL OR octet_length(person_answer::text) <= 1200),
  agreed        boolean,                                                             -- null when the system had no answer
  seen          boolean NOT NULL DEFAULT false,                                      -- decided by the SERVER: true only when the system's answer was shown to the person
  evidence      text CHECK (evidence IS NULL OR char_length(evidence) <= 300),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('review_log');
CREATE INDEX review_log_kind_idx ON review_log (tenant_id, kind, at);
CREATE INDEX review_log_user_idx ON review_log (tenant_id, user_id, at);
CREATE FUNCTION review_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER review_log_no_update BEFORE UPDATE OR DELETE ON review_log FOR EACH ROW EXECUTE FUNCTION review_log_immutable();
CREATE TRIGGER review_log_no_truncate BEFORE TRUNCATE ON review_log FOR EACH STATEMENT EXECUTE FUNCTION review_log_immutable();
GRANT SELECT, INSERT ON review_log TO spot_app;
REVOKE UPDATE, DELETE, TRUNCATE ON review_log FROM spot_app;
