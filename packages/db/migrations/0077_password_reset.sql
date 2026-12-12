-- 0077: "Forgot password" by email (round 7.2; decision 75).
--
-- One table: a one-time password-reset link, valid 30 minutes. Like auth_token (the invitation link) it is a security table looked up by the link alone, before the company is known, so it has no
-- row-level-security policy; it carries tenant_id and user_id, and only the application role reads and writes it. The token is kept ONLY as its SHA-256. A newer request revokes the older ones.
-- The reminder-delivery mark needs no new column: company_access_reminder.email_sent_at already exists (0076).
CREATE TABLE password_reset (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  char(64) NOT NULL UNIQUE,
  user_id     uuid NOT NULL REFERENCES app_user (id),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  revoked_at  timestamptz
);
CREATE INDEX password_reset_user_idx ON password_reset (user_id) WHERE used_at IS NULL AND revoked_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON password_reset TO spot_app;
REVOKE ALL ON password_reset FROM spot_operator, PUBLIC;

COMMENT ON TABLE password_reset IS 'A one-time "forgot password" link sent by email, valid 30 minutes (security only).';
COMMENT ON COLUMN password_reset.id IS 'Unique ID of the row.';
COMMENT ON COLUMN password_reset.token_hash IS 'Hash of the token in the link. [secret, security]';
COMMENT ON COLUMN password_reset.user_id IS 'The person the link resets the password of. [security]';
COMMENT ON COLUMN password_reset.tenant_id IS 'The company the person belongs to.';
COMMENT ON COLUMN password_reset.created_at IS 'When the link was made (UTC).';
COMMENT ON COLUMN password_reset.expires_at IS 'When the link stops working (UTC): 30 minutes after it was made.';
COMMENT ON COLUMN password_reset.used_at IS 'When the link was used (UTC); empty until then.';
COMMENT ON COLUMN password_reset.revoked_at IS 'When a newer link or a password change cancelled it (UTC).';
