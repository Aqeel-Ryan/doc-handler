-- 0051: a confirmation is asked once per RFQ (decisions 43, 44, 45; docs/records/REVIEW-LOG.md "Basis of a row").
-- 1. rfq_confirmation: what a person confirmed on an RFQ, so a later review on the SAME RFQ that asks the SAME thing (same field, same text) can be answered by it. The SERVER decides what is carried
--    (packages/kernel/src/confirmations.ts); a row also records the other ways a review is answered without a new click: matched (two independent sources agree), customer_answer (the customer's own
--    answer to a question MARSA drafted) and copied (Same as RFQ-n). Never a price, a send, a sanctions match, an approval or a number read from an image (the code refuses those fields).
--    A row is ended, never deleted: state 'undone' (a person pressed Undo: the answer is asked again and the same text never carries again to that target), or 'invalidated' (the text or the fact changed).
-- 2. review_log gets `basis` and a pointer to the source: only 'person' rows are reviews of a person in the accuracy report; the others are shown as their own counts and never count as an agreement.
-- 3. lane_review gets `basis` and a pointer too (a second-lane review answered by a carried answer).
ALTER TABLE review_log ADD COLUMN basis text NOT NULL DEFAULT 'person' CHECK (basis IN ('person', 'carried', 'matched', 'customer_answer', 'copied', 'carried_undo'));   -- carried_undo: a person pressed Undo on an answer that was carried (not an answered review, not a correction)
ALTER TABLE review_log ADD COLUMN source_review_id bigint;   -- a pointer, not a foreign key (the log is append-only and cannot be truncated if referenced)
ALTER TABLE review_log ADD COLUMN source_ref text CHECK (source_ref IS NULL OR char_length(source_ref) <= 80);
CREATE INDEX review_log_basis_idx ON review_log (tenant_id, basis) WHERE basis <> 'person';

CREATE TABLE rfq_confirmation (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  rfq_id           uuid NOT NULL,
  field            text NOT NULL CHECK (field ~ '^[a-z][a-z0-9_.]{0,63}$'),             -- a confirmable field of the dependency map (packages/kernel/src/confirmations.ts)
  target_key       text NOT NULL DEFAULT '' CHECK (char_length(target_key) <= 80),        -- what it answers: a partner quote id, a review id; '' = the RFQ itself
  text_hash        text NOT NULL CHECK (text_hash ~ '^[0-9a-f]{64}$'),                    -- sha256 of the normalised text the person was asked about
  text_shown       text CHECK (text_shown IS NULL OR char_length(text_shown) <= 300),
  answer           jsonb CHECK (answer IS NULL OR octet_length(answer::text) <= 1200),
  basis            text NOT NULL CHECK (basis IN ('person', 'carried', 'matched', 'customer_answer', 'copied')),
  state            text NOT NULL DEFAULT 'live' CHECK (state IN ('live', 'undone', 'invalidated')),
  source_id        uuid,                                                                  -- the confirmation this one was carried from
  source_rfq_id    uuid,                                                                  -- 'copied': the earlier RFQ
  source_review_id bigint,
  source_ref       text CHECK (source_ref IS NULL OR char_length(source_ref) <= 80),
  evidence         text CHECK (evidence IS NULL OR char_length(evidence) <= 300),         -- the customer's answering sentence (customer_answer)
  by_user          uuid,
  at               timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at         timestamptz,
  ended_by         text,
  ended_reason     text CHECK (ended_reason IS NULL OR char_length(ended_reason) <= 60),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, by_user) REFERENCES app_user (tenant_id, id),
  CONSTRAINT rfq_confirmation_ended CHECK ((state = 'live' AND ended_at IS NULL) OR (state <> 'live' AND ended_at IS NOT NULL))
);
SELECT app_enable_tenant_rls('rfq_confirmation');
CREATE INDEX rfq_confirmation_lookup_idx ON rfq_confirmation (tenant_id, rfq_id, field, text_hash);
GRANT SELECT, INSERT, UPDATE ON rfq_confirmation TO spot_app;

ALTER TABLE lane_review ADD COLUMN basis text NOT NULL DEFAULT 'person' CHECK (basis IN ('person', 'carried'));
ALTER TABLE lane_review ADD COLUMN source_confirmation_id uuid;
