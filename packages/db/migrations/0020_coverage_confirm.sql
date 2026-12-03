-- 0020: the coverage safeguard. When the quote behind a chosen option does not say where its rate stops, choosing asks once "Does this rate cover delivery to <destination>?".
--   rfq.coverage_confirmed   the answers given so far, one entry per option (matched by its partner quote ids, so a new comparison of the same quotes is not asked again):
--                            [{option_id, quote_ids[], answer 'yes'|'no', by, at, destination, place, place_locode}]. place / place_locode are set for 'no' (where the coordinator says the rate stops).
ALTER TABLE rfq ADD COLUMN coverage_confirmed jsonb NOT NULL DEFAULT '[]';
