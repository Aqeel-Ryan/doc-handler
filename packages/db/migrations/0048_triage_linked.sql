-- 0048: a "Partner reply, not linked" that a coordinator links to one of their RFQs (decision 41) ends in the state `linked`. Only the list of allowed states grows; no row is touched.
ALTER TABLE triage_item DROP CONSTRAINT IF EXISTS triage_item_state_check;
ALTER TABLE triage_item ADD CONSTRAINT triage_item_state_check CHECK (state IN ('open', 'made_rfq', 'not_for_us', 'linked'));
