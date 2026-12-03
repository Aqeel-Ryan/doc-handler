-- 0006_triage_label: what the small classifier said about a card. It never closes a card and never marks noise: it only labels one, and the list sorts it to the bottom.
ALTER TABLE triage_item
  ADD COLUMN label text CHECK (label IS NULL OR label IN ('probably_not_rfq')),
  ADD COLUMN model_kind text CHECK (model_kind IS NULL OR model_kind IN ('new_enquiry', 'answer_to_questions', 'partner_rates', 'invoice_or_bill', 'auto_reply', 'other_business', 'unclear'));
