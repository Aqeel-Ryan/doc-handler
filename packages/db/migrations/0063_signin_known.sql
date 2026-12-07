-- 0063: the lockout rule of docs/records/LOCKOUT-PROPOSAL.md (round 2.1, ordered by the coordinator on 7 Dec 2026). Additive: one table and one column; nothing is dropped.
-- signin_known: what makes a sign-in "known". kind 'device' = a browser holding the device cookie issued to this account after a FULL sign-in (password and code): only the SHA-256 of the random
-- 32-byte token is kept, 60 days; kind 'source' = a network source (IPv6 counted per /64) with a full sign-in on this account in the last 60 days: only a hash is kept, at most 10 per account.
-- Rows of an account are deleted when its password changes or an Owner or Admin is reset by the server procedure (packages/access).
-- auth_session.new_place: this session began from a source not known before (the person is told once: "You signed in from a new place").
CREATE TABLE signin_known (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES company (id),
  user_id      uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('device', 'source')),
  key_hash     text NOT NULL CHECK (length(key_hash) = 64),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (user_id, kind, key_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('signin_known');
CREATE INDEX signin_known_user_idx ON signin_known (tenant_id, user_id, kind, last_used_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON signin_known TO spot_app;
ALTER TABLE auth_session ADD COLUMN new_place boolean NOT NULL DEFAULT false;

COMMENT ON TABLE signin_known IS 'A browser (device cookie) or network source known to a user''s account from a full sign-in (security record, not business data); hashes only.';
COMMENT ON COLUMN signin_known.id IS 'Unique ID of the row.';
COMMENT ON COLUMN signin_known.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN signin_known.user_id IS 'The user the device or source is known to.';
COMMENT ON COLUMN signin_known.kind IS 'device (a browser holding the device cookie) or source (a network address).';
COMMENT ON COLUMN signin_known.key_hash IS 'SHA-256 of the device token, or of the user and the network source; never the token or the address.';
COMMENT ON COLUMN signin_known.created_at IS 'When it first became known (UTC).';
COMMENT ON COLUMN signin_known.last_used_at IS 'Last full sign-in from it (UTC).';
COMMENT ON COLUMN signin_known.expires_at IS 'When it stops counting as known (UTC; 60 days after the last full sign-in).';
COMMENT ON COLUMN auth_session.new_place IS 'True when the session began from a source not known to the account before; the person is told once.';
COMMENT ON TABLE account_lockout IS 'A time a user''s account was guessed at: the attack state began after repeated wrong attempts from unknown sources (security record, not business data). Nobody was locked out by it.';
COMMENT ON COLUMN auth_credential.failed_count IS 'Not used since round 2.1 (no account-wide password lock exists); kept as a column, always 0.';
COMMENT ON COLUMN auth_credential.locked_until IS 'Not used since round 2.1 (no account-wide password lock exists); kept as a column, always empty.';
COMMENT ON COLUMN auth_credential.mfa_failed_count IS 'Not used since round 2.1 (the code step is limited per source and per known device in rate_hit, never per account); kept as a column, always 0.';
COMMENT ON COLUMN auth_credential.mfa_locked_until IS 'Not used since round 2.1 (no account-wide second-step lock exists); kept as a column, always empty.';
