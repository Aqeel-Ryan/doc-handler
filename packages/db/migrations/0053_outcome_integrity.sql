-- 0053: an outcome and a reason on every RFQ that ends (data audit item 1; decision 47: each company's data is clean enough to be its own dataset, and the outcome label is the training target).
-- 1. ref_outcome_reason: the code list for why an RFQ (or a quotation) ended. Its rows come from OUTCOME_REASONS in packages/db/src/code-lists.ts (a db test keeps them equal). rfq_outcome.reason_code, rfq.lost_reason and
--    customer_quote.lost_reason / outcome_reason point at it with a foreign key.
-- 2. NOTHING IS DROPPED. rfq.lost_reason and customer_quote.lost_reason stay. A value that is not on the list is moved into the new lost_reason_text column (the original words) and the code becomes 'other'; a trigger does the same for every later write.
-- 3. Backfill (company by company; row-level security needs the company set, as in 0038 and 0050): a closed RFQ with no outcome row gets one derived from rfq.status (how 'system', recorded_by 'system:migration', reason lost -> its
--    own lost_reason when that is on the list, else 'other'; expired -> 'no_response'; cancelled -> 'other'; won -> none); an expired or cancelled outcome with no reason gets 'no_response' / 'other'; a closed RFQ with no closed_at gets
--    lost_at, won_at or updated_at. The rule is logged in docs/records/REVIEW-LATER.md.
-- 4. From now on: a closed RFQ always has closed_at (a trigger fills it when a writer forgets) and, at commit, an outcome row (a deferred trigger adds one how 'system', recorded_by 'system:integrity' when no writer did; the services
--    always write their own, so this is a net, not the normal path); lost, expired and cancelled always carry a reason code (CHECK).
CREATE TABLE ref_outcome_reason (
  code     text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  label    text NOT NULL,
  outcomes text[] NOT NULL DEFAULT '{}',     -- which endings usually use it (a hint; every code may be used with lost, expired or cancelled)
  sort     smallint NOT NULL
);
INSERT INTO ref_outcome_reason (code, label, outcomes, sort) VALUES
  ('price', 'Our price was too high', ARRAY['lost']::text[], 1),
  ('timing', 'The timing did not suit', ARRAY['lost']::text[], 2),
  ('competitor', 'They went with a competitor', ARRAY['lost']::text[], 3),
  ('no_response', 'They never answered', ARRAY['lost', 'expired']::text[], 4),
  ('customer_cancelled', 'The customer cancelled the shipment', ARRAY['lost', 'cancelled']::text[], 5),
  ('cannot_serve', 'We could not serve this route or cargo', ARRAY['lost', 'cancelled']::text[], 6),
  ('duplicate', 'It was a duplicate of another RFQ', ARRAY['lost', 'cancelled']::text[], 7),
  ('other', 'Another reason', ARRAY['lost', 'expired', 'cancelled']::text[], 8);
GRANT SELECT ON ref_outcome_reason TO spot_app;

ALTER TABLE rfq ADD COLUMN lost_reason_text text;
ALTER TABLE customer_quote ADD COLUMN lost_reason_text text;
ALTER TABLE customer_quote ADD COLUMN outcome_reason text;

-- Backfill, company by company
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE rfq SET lost_reason_text = lost_reason, lost_reason = 'other'
     WHERE lost_reason IS NOT NULL AND lost_reason NOT IN (SELECT code FROM ref_outcome_reason);
    UPDATE customer_quote SET lost_reason_text = lost_reason, lost_reason = 'other'
     WHERE lost_reason IS NOT NULL AND lost_reason NOT IN (SELECT code FROM ref_outcome_reason);
    UPDATE rfq SET closed_at = coalesce(lost_at, won_at, updated_at, created_at)
     WHERE status IN ('won', 'lost', 'expired', 'cancelled') AND closed_at IS NULL;
    INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, reason_code, how, recorded_by, recorded_at)
    SELECT r.tenant_id, r.id, r.status,
           CASE r.status WHEN 'lost' THEN coalesce((SELECT c.code FROM ref_outcome_reason c WHERE c.code = r.lost_reason), 'other') WHEN 'expired' THEN 'no_response' WHEN 'cancelled' THEN 'other' END,
           'system', 'system:migration', r.closed_at
      FROM rfq r
     WHERE r.status IN ('won', 'lost', 'expired', 'cancelled')
       AND NOT EXISTS (SELECT 1 FROM rfq_outcome o WHERE o.rfq_id = r.id AND o.reopened_at IS NULL AND o.outcome = r.status);
    UPDATE rfq_outcome SET reason_code = CASE outcome WHEN 'expired' THEN 'no_response' ELSE 'other' END
     WHERE reason_code IS NULL AND outcome IN ('expired', 'cancelled');
    UPDATE customer_quote SET outcome_reason = CASE status WHEN 'expired' THEN 'no_response' ELSE coalesce(lost_reason, 'other') END
     WHERE outcome_reason IS NULL AND status IN ('rejected', 'expired');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- The code list in force
ALTER TABLE rfq_outcome ADD CONSTRAINT rfq_outcome_reason_fk FOREIGN KEY (reason_code) REFERENCES ref_outcome_reason (code);
ALTER TABLE rfq ADD CONSTRAINT rfq_lost_reason_fk FOREIGN KEY (lost_reason) REFERENCES ref_outcome_reason (code);
ALTER TABLE customer_quote ADD CONSTRAINT customer_quote_lost_reason_fk FOREIGN KEY (lost_reason) REFERENCES ref_outcome_reason (code);
ALTER TABLE customer_quote ADD CONSTRAINT customer_quote_outcome_reason_fk FOREIGN KEY (outcome_reason) REFERENCES ref_outcome_reason (code);
CREATE INDEX rfq_outcome_reason_idx ON rfq_outcome (reason_code);

-- A reason is required unless the RFQ was won. NOT VALID first (new rows are checked at once), then validated; if an old row somehow still breaks it the constraint stays NOT VALID and the migration still succeeds.
ALTER TABLE rfq_outcome ADD CONSTRAINT rfq_outcome_reason_required CHECK (outcome = 'won' OR reason_code IS NOT NULL) NOT VALID;
ALTER TABLE rfq ADD CONSTRAINT rfq_closed_has_closed_at CHECK (status NOT IN ('won', 'lost', 'expired', 'cancelled') OR closed_at IS NOT NULL) NOT VALID;
DO $$
BEGIN
  BEGIN ALTER TABLE rfq_outcome VALIDATE CONSTRAINT rfq_outcome_reason_required; EXCEPTION WHEN check_violation THEN RAISE NOTICE 'rfq_outcome_reason_required left NOT VALID'; END;
  BEGIN ALTER TABLE rfq VALIDATE CONSTRAINT rfq_closed_has_closed_at; EXCEPTION WHEN check_violation THEN RAISE NOTICE 'rfq_closed_has_closed_at left NOT VALID'; END;
END $$;

-- Writers that forget: closed_at is filled, and a lost reason that is not on the list is kept as words and read as 'other'.
CREATE FUNCTION rfq_close_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('won', 'lost', 'expired', 'cancelled') AND NEW.closed_at IS NULL THEN
    NEW.closed_at := coalesce(NEW.lost_at, NEW.won_at, now());
  END IF;
  IF NEW.lost_reason IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ref_outcome_reason WHERE code = NEW.lost_reason) THEN
    NEW.lost_reason_text := coalesce(NEW.lost_reason_text, NEW.lost_reason);
    NEW.lost_reason := 'other';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rfq_close_defaults BEFORE INSERT OR UPDATE ON rfq FOR EACH ROW EXECUTE FUNCTION rfq_close_defaults();

CREATE FUNCTION customer_quote_reason_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.lost_reason IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ref_outcome_reason WHERE code = NEW.lost_reason) THEN
    NEW.lost_reason_text := coalesce(NEW.lost_reason_text, NEW.lost_reason);
    NEW.lost_reason := 'other';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER customer_quote_reason_defaults BEFORE INSERT OR UPDATE ON customer_quote FOR EACH ROW EXECUTE FUNCTION customer_quote_reason_defaults();

-- The net: at commit a closed RFQ with no live outcome row gets one. The services (recordOutcome) always write their own; this only catches a writer that updated rfq.status by hand.
CREATE FUNCTION rfq_ensure_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r rfq%ROWTYPE;
BEGIN
  SELECT * INTO r FROM rfq WHERE id = NEW.id;
  IF NOT FOUND OR r.status NOT IN ('won', 'lost', 'expired', 'cancelled') THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM rfq_outcome o WHERE o.rfq_id = r.id AND o.reopened_at IS NULL AND o.outcome = r.status) THEN RETURN NULL; END IF;
  INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, reason_code, how, recorded_by, recorded_at)
  VALUES (r.tenant_id, r.id, r.status,
          CASE r.status WHEN 'lost' THEN coalesce((SELECT c.code FROM ref_outcome_reason c WHERE c.code = r.lost_reason), 'other') WHEN 'expired' THEN 'no_response' WHEN 'cancelled' THEN 'other' END,
          'system', 'system:integrity', coalesce(r.closed_at, now()));
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER rfq_outcome_present AFTER INSERT OR UPDATE OF status ON rfq DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rfq_ensure_outcome();

-- Item 10 of the audit: ref_fx_rate is old shared data that nothing reads or writes any more (the company's own fx_rate is used). Nothing is pooled across companies: the app role can only read it now.
REVOKE INSERT, UPDATE ON ref_fx_rate FROM spot_app;
