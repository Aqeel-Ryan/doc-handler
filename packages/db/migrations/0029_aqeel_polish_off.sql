-- 0029: the polish step of Aqeel is off. 4 of 18 rewrites the check accepted had changed a fact, and nothing caught it (docs/plans/SPOT-PLAN.md).
-- The code stays behind this company setting, default off. It is not on the Settings screen nor in PATCH /settings: it is changed in the database only.
-- Off: no polish model call is made, and the person's note goes into the draft exactly as typed.
ALTER TABLE company_setting ADD COLUMN aqeel_polish_enabled boolean NOT NULL DEFAULT false;
