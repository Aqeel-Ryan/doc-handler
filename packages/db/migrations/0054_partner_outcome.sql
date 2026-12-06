-- 0054: what became of a partner's quote, and why a partner declined (data audit item 2; decision 47).
-- 1. partner_quote.outcome (won, lost, withdrawn, expired) with reason_code from ref_partner_quote_reason. The services set them when an RFQ closes (recordOutcome), when a partner declines after quoting, and a reopened RFQ clears the
--    ones the closing set. A superseded quote (replaced by a newer one from the same partner) has no outcome: it was never live when the RFQ closed. Nothing is dropped; status keeps its meaning.
-- 2. partner_reply.decline_reason (ref_decline_reason): set by rules from the partner's own words (packages/sourcing/src/service/outcome-codes.ts); the words themselves stay where they were.
-- 3. Backfill, company by company: quotes of RFQs that are closed already. A won RFQ: the quotes of the chosen option are 'won' / 'selected', the other live ones 'lost' / 'not_selected'. Any other ending: live quotes
--    are 'lost' / 'rfq_lost' (or 'rfq_cancelled', 'rfq_expired'), or 'expired' / 'validity_passed' when their own validity had passed on the closing day. Declines get their code by the same rules, 'no_reason_given' when the note is empty.
CREATE TABLE ref_decline_reason (
  code  text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  label text NOT NULL,
  sort  smallint NOT NULL
);
INSERT INTO ref_decline_reason (code, label, sort) VALUES
  ('no_capacity', 'No space or capacity', 1),
  ('route_not_served', 'Does not serve this route', 2),
  ('cargo_not_accepted', 'Does not take this cargo', 3),
  ('no_reason_given', 'No reason given', 4),
  ('other', 'Another reason', 5);
CREATE TABLE ref_partner_quote_reason (
  code    text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  outcome text NOT NULL CHECK (outcome IN ('won', 'lost', 'withdrawn', 'expired')),
  label   text NOT NULL,
  sort    smallint NOT NULL
);
INSERT INTO ref_partner_quote_reason (code, outcome, label, sort) VALUES
  ('selected', 'won', 'Its price went into the quotation the customer accepted', 1),
  ('not_selected', 'lost', 'Another quote was chosen, or this one was not chosen', 2),
  ('rfq_lost', 'lost', 'The RFQ was lost', 3),
  ('rfq_cancelled', 'lost', 'The RFQ was cancelled', 4),
  ('rfq_expired', 'lost', 'The RFQ expired', 5),
  ('validity_passed', 'expired', 'The quote was no longer valid when the RFQ closed', 6),
  ('partner_withdrew', 'withdrawn', 'The partner pulled the quote back or declined afterwards', 7);
GRANT SELECT ON ref_decline_reason, ref_partner_quote_reason TO spot_app;

ALTER TABLE partner_quote ADD COLUMN outcome text CHECK (outcome IN ('won', 'lost', 'withdrawn', 'expired'));
ALTER TABLE partner_quote ADD COLUMN reason_code text REFERENCES ref_partner_quote_reason (code);
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_outcome_has_reason CHECK ((outcome IS NULL) = (reason_code IS NULL));
ALTER TABLE partner_reply ADD COLUMN decline_reason text REFERENCES ref_decline_reason (code);
CREATE INDEX partner_quote_outcome_idx ON partner_quote (tenant_id, outcome) WHERE outcome IS NOT NULL;

DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    -- won RFQs: the chosen option's quotes won
    UPDATE partner_quote q SET outcome = 'won', reason_code = 'selected'
      FROM rfq r JOIN quote_option o ON o.tenant_id = r.tenant_id AND o.id = r.chosen_option_id
     WHERE q.rfq_id = r.id AND r.status = 'won' AND q.id = ANY (o.partner_quote_ids) AND q.outcome IS NULL AND q.status IN ('received', 'selected');
    UPDATE partner_quote q SET outcome = 'lost', reason_code = 'not_selected'
      FROM rfq r WHERE q.rfq_id = r.id AND r.status = 'won' AND q.outcome IS NULL AND q.status IN ('received', 'selected');
    -- every other ending
    UPDATE partner_quote q SET
        outcome = CASE WHEN q.valid_until IS NOT NULL AND q.valid_until < r.closed_at::date THEN 'expired' ELSE 'lost' END,
        reason_code = CASE WHEN q.valid_until IS NOT NULL AND q.valid_until < r.closed_at::date THEN 'validity_passed' ELSE 'rfq_' || r.status END
      FROM rfq r WHERE q.rfq_id = r.id AND r.status IN ('lost', 'cancelled', 'expired') AND q.outcome IS NULL AND q.status IN ('received', 'selected');
    -- declines
    UPDATE partner_reply SET decline_reason = CASE
        WHEN note IS NULL OR btrim(note) = '' THEN 'no_reason_given'
        WHEN note ~* 'no (space|capacity|equipment|availability)|fully booked|booked out|no room|space is tight|allocation' THEN 'no_capacity'
        WHEN note ~* '(do not|dont|don.t|cannot|can.t|not|unable to) (cover|serve|operate|service|handle|offer)[^.]{0,40}(route|lane|port|destination|origin|country|trade)|no (service|coverage) (to|from)|not our (route|lane|trade)' THEN 'route_not_served'
        WHEN note ~* '(dangerous|hazardous|dg|reefer|perishable|oversize|out of gauge|this cargo|these goods|commodity)[^.]{0,40}(not accept|cannot|can.t|dont|don.t|do not|unable|no )|not accept(ing)? (dg|dangerous|hazardous|this cargo)' THEN 'cargo_not_accepted'
        ELSE 'other' END
     WHERE outcome = 'declined' AND decline_reason IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
