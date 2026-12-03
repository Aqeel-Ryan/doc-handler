-- 0010: an incomplete option can be chosen (with an acknowledgement of what is not priced), and a hand-entered price says what it covers.
--   partner_quote.covers     which components the typed price covers: {origin, freight, destination} (true/false); null = not stated (a quote read from a mail).
--   rfq.chosen_ack           who acknowledged what was not priced when the chosen option was incomplete: {by, at, option_id, components[], reasons[]}; null when the chosen option is complete.
--   customer_quote.exclusions  the statements the quotation (PDF and mail) makes about what is NOT included: [{component, code}] in the order origin, destination; [] when nothing is excluded.
ALTER TABLE partner_quote ADD COLUMN covers jsonb;
ALTER TABLE rfq ADD COLUMN chosen_ack jsonb;
ALTER TABLE customer_quote ADD COLUMN exclusions jsonb NOT NULL DEFAULT '[]';
