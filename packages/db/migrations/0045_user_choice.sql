-- 0045: ask-once choices (step 3d; DECISIONS 18 and the second batch's decision 2).
-- Where companies differ in a way that is safe either way, the product asks a person ONCE, the first time the choice applies, and keeps the answer for that person. One row per person and choice.
-- `key` and `value` are codes from a fixed list in the kernel (packages/kernel/src/choices.ts), never text: a choice that is not on that list, or a value it does not offer, is refused by the code before it
-- gets here, and by the CHECKs below as far as the database can tell. No mail, name or price is ever stored here. The person is never shown these in settings; they are changed by asking Aqeel.
CREATE TABLE user_choice (
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  key         text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,63}$'),
  value       text NOT NULL CHECK (value ~ '^[a-z][a-z0-9_]{0,63}$'),
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, key),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('user_choice');
GRANT SELECT, INSERT, UPDATE ON user_choice TO spot_app;
