DROP TABLE IF EXISTS pairing_decision;
DELETE FROM review_task WHERE kind = 'pairing';
ALTER TABLE review_task DROP CONSTRAINT review_task_kind_check;
ALTER TABLE review_task ADD CONSTRAINT review_task_kind_check CHECK (kind IN (
  'classification_triage', 'extraction_review', 'manual_verification', 'match_conflict', 'subtype_choice'));
ALTER TABLE company_setting DROP COLUMN IF EXISTS extraction_v2;
