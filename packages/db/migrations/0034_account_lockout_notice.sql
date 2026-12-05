-- 0034: a record of each time an account was locked by wrong sign-in attempts (packages/access/src/signin-throttle.ts, auth.sign_in_locked).
-- Owner's rule: no sign-in alert email. Instead the person is told in the app at their next sign-in (shown once, then seen_at is set), and the Owner gets an in-app alert
-- (kind 'account_locked'; it goes to the Admin once that role exists). Holds counts and times only: no address, no password, no network address.
CREATE TABLE account_lockout (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES company (id),
  user_id      uuid NOT NULL,
  locked_at    timestamptz NOT NULL,
  locked_until timestamptz NOT NULL,
  failures     integer NOT NULL CHECK (failures >= 0),   -- wrong attempts that caused the lock
  sources      integer NOT NULL CHECK (sources >= 0),    -- how many different network sources they came from
  seen_at      timestamptz,                              -- the person was shown the notice
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('account_lockout');
CREATE INDEX account_lockout_unseen_idx ON account_lockout (tenant_id, user_id, locked_at DESC) WHERE seen_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON account_lockout TO spot_app;
