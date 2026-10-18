-- Two-step classification (bill of lading: family first, then draft vs final from cues).
-- doc_family is set when the family is certain. doc_type stays NULL while draft vs final is
-- undecided: the document is extracted under the family's shared field catalogue, is left out of
-- reconciliation, and a 'subtype_choice' task asks a person to pick the type in one click.
ALTER TABLE document ADD COLUMN doc_family text;
ALTER TABLE review_task DROP CONSTRAINT review_task_kind_check;
ALTER TABLE review_task ADD CONSTRAINT review_task_kind_check CHECK (kind IN (
  'classification_triage', 'extraction_review', 'manual_verification', 'match_conflict', 'subtype_choice'));
