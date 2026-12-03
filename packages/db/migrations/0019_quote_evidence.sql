-- The sentence of the partner's mail each value of a quote was read from ("each value shows the sentence it came from"):
--   partner_quote.evidence   { "price": "USD 1,450 per 40HC all-in", "transit": "transit 24 days", "routing": "direct service", ... }
-- Keys: price, currency, unit, total, transit, etd, validity, carrier, routing, via, coverage, warnings, working. A value a person typed or corrected has no sentence:
-- its field name is listed in the "typed" key instead. A quote entered by hand, or read before this column existed, holds {}.
ALTER TABLE partner_quote ADD COLUMN evidence jsonb NOT NULL DEFAULT '{}';
