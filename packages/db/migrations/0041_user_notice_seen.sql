-- 0041: once-only notices for one person (step 3c part 1; DECISIONS 29, 31 and the owner's consent flow for managing mail).
-- A notice is a short plain sentence the screen shows ONE time to a person, then never again for them ("Opening a mail leaves it unread until you allow managing mail").
-- One row per person and notice key: the key is a code (a fixed list in the API, never text), seen_at says when. No mail, address or subject is ever stored here.
-- The app role may read and add, and re-mark; it may not delete (the row is the memory that it was shown).
CREATE TABLE user_notice_seen (
  tenant_id  uuid NOT NULL REFERENCES company (id),
  user_id    uuid NOT NULL,
  key        text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,63}$'),
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, key),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('user_notice_seen');
GRANT SELECT, INSERT, UPDATE ON user_notice_seen TO spot_app;
