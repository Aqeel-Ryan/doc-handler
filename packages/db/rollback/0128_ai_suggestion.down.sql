-- Refuses to roll back when the table holds any record: it is the trail of what the AI suggested and what a person decided, which must never be lost.
ALTER TABLE ai_suggestion NO FORCE ROW LEVEL SECURITY; -- so the check sees every company's rows, not none
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM ai_suggestion) THEN
    RAISE EXCEPTION 'Cannot roll back 0128: the AI decision trail holds records (suggestions and the decisions people made on them). Nothing is deleted. Export them and remove them deliberately if you really mean to.';
  END IF;
END $$;
DROP TABLE IF EXISTS ai_suggestion;
