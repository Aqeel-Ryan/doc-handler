-- 0076: the operator console and the access period (round 7.1; decisions 73 and 74).
--
-- THE OPERATOR BELONGS TO NO COMPANY. Everything of the operator lives in tables that have no company column and no row-level-security policy, and that ONLY the database
-- role spot_operator can reach. The company's own role (spot_app) has no grant on any of them, and spot_operator has no grant on any company table.
-- The operator reads company data through five fixed SQL functions (SECURITY DEFINER, owned by the schema owner) that return COUNTS, DATES and the company's name and country:
-- the wall is the database's own grants, not a route's good behaviour (packages/db/test/operator.db.test.ts reads the grants and the functions' result shapes).
--
-- The role is made once by the database administrator (it is a cluster object; the migration runner cannot create roles):
--   CREATE ROLE spot_operator LOGIN PASSWORD '<strong password>' NOSUPERUSER NOBYPASSRLS;   (packages/db/bootstrap/roles.sql does it for a new development database)
-- The migration stops with a plain message when the role is missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spot_operator') THEN
    RAISE EXCEPTION 'The database role spot_operator does not exist. Create it once as the database administrator (see docs/END-CHECKLIST.md, "Operator account"), then run the migrations again.';
  END IF;
  IF (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'spot_operator') THEN
    RAISE EXCEPTION 'The database role spot_operator must not be a superuser and must not bypass row-level security.';
  END IF;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM spot_operator;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM spot_operator;
GRANT USAGE ON SCHEMA public TO spot_operator;

-- ───────────────────────── the operator's own tables (no company column, no row-level security) ─────────────────────────

CREATE TABLE operator_account (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               text NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  password_hash       text NOT NULL,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  password_changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operator_mfa (
  operator_id       uuid PRIMARY KEY REFERENCES operator_account (id),
  secret_ciphertext text NOT NULL,
  confirmed_at      timestamptz,
  last_step         bigint
);

CREATE TABLE operator_session (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   text NOT NULL UNIQUE,
  operator_id  uuid NOT NULL REFERENCES operator_account (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);

-- The step between the password and the second step (and the set-up of the second step on the first sign-in).
CREATE TABLE operator_challenge (
  token_hash  text PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES operator_account (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  attempts    int NOT NULL DEFAULT 0
);

-- The operator's list of companies (a name, a country, the Admin's address): kept apart from the companies' own tables, so listing them needs no company data.
CREATE TABLE operator_company (
  company_id  uuid PRIMARY KEY,
  name        text NOT NULL,
  country     char(2) NOT NULL,
  admin_email text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Every operator action. Append only: no UPDATE, DELETE or TRUNCATE for anyone (a trigger), and the application role has no grant on it at all.
CREATE TABLE operator_action (
  id             bigserial PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  operator_id    uuid NOT NULL,
  operator_email text NOT NULL,
  action         text NOT NULL,
  company_id     uuid,
  company_name   text,
  detail         jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX operator_action_at_idx ON operator_action (at DESC, id DESC);
CREATE FUNCTION operator_action_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The operator log is append-only: % is not allowed.', TG_OP;
END $$;
CREATE TRIGGER operator_action_no_change BEFORE UPDATE OR DELETE ON operator_action FOR EACH ROW EXECUTE FUNCTION operator_action_immutable();
CREATE TRIGGER operator_action_no_truncate BEFORE TRUNCATE ON operator_action FOR EACH STATEMENT EXECUTE FUNCTION operator_action_immutable();

-- ───────────────────────── the access period (a company's own row; only the operator's functions write it) ─────────────────────────

CREATE TABLE company_access (
  tenant_id    uuid PRIMARY KEY REFERENCES company (id),
  access_start date NOT NULL,
  access_end   date NOT NULL CHECK (access_end >= access_start),
  suspended    boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('company_access');

-- One row per reminder made (14, 7 and 1 days before the end): the in-app notice is made with it, and round 7.2's system email reads the rows whose email_sent_at is empty.
CREATE TABLE company_access_reminder (
  tenant_id     uuid NOT NULL REFERENCES company (id),
  access_end    date NOT NULL,
  days_before   int NOT NULL CHECK (days_before IN (14, 7, 1)),
  created_at    timestamptz NOT NULL DEFAULT now(),
  email_sent_at timestamptz,
  PRIMARY KEY (tenant_id, access_end, days_before)
);
SELECT app_enable_tenant_rls('company_access_reminder');

-- ───────────────────────── grants ─────────────────────────

-- the company's role: read its own access period (row-level security keeps it to its own row); the reminder rows it writes itself (the worker). It can never write the period.
GRANT SELECT ON company_access TO spot_app;
GRANT SELECT, INSERT, UPDATE ON company_access_reminder TO spot_app;
REVOKE ALL ON operator_account, operator_mfa, operator_session, operator_challenge, operator_company, operator_action FROM spot_app, PUBLIC;
REVOKE ALL ON SEQUENCE operator_action_id_seq FROM spot_app, PUBLIC;

-- the operator's role: its own tables and the sign-in counters (rate_hit holds only counters), and nothing of any company.
GRANT SELECT, INSERT, UPDATE ON operator_account, operator_mfa, operator_session, operator_challenge TO spot_operator;
GRANT DELETE ON operator_mfa TO spot_operator;   -- the server-side reset removes the second step
GRANT SELECT ON operator_company TO spot_operator;
GRANT SELECT, INSERT ON operator_action TO spot_operator;
GRANT USAGE ON SEQUENCE operator_action_id_seq TO spot_operator;
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_hit TO spot_operator;

-- ───────────────────────── the fixed functions: the ONLY way the operator reaches a company ─────────────────────────
-- Each walks the companies one at a time (app.tenant_id set for the rest of the transaction, as the migrations do) and returns counts, dates, the company's name and its country. None returns a row of a company table.

-- Health figures for every company: users, mailboxes connected, RFQ counts by status, last activity (the newest session use), model spend in USD (30 days and all time).
CREATE FUNCTION operator_health() RETURNS TABLE (
  company_id uuid, name text, country text, admin_email text, access_start date, access_end date, suspended boolean,
  users int, mailboxes_connected int, rfq_open int, rfq_paused int, rfq_won int, rfq_lost int, rfq_expired int, rfq_cancelled int,
  last_activity timestamptz, spend_30d numeric, spend_total numeric
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r operator_company%ROWTYPE;
BEGIN
  FOR r IN SELECT * FROM operator_company oc ORDER BY oc.name, oc.company_id LOOP
    PERFORM set_config('app.tenant_id', r.company_id::text, true);
    company_id := r.company_id; admin_email := r.admin_email;
    SELECT c.name, c.country::text INTO name, country FROM company c;
    IF name IS NULL THEN name := r.name; country := r.country::text; END IF;
    SELECT a.access_start, a.access_end, a.suspended INTO access_start, access_end, suspended FROM company_access a;
    IF NOT FOUND THEN access_start := NULL; access_end := NULL; suspended := false; END IF;
    SELECT count(*)::int INTO users FROM app_user u WHERE u.status = 'active';
    SELECT count(*)::int INTO mailboxes_connected FROM mailbox m WHERE m.status = 'connected';
    SELECT count(*) FILTER (WHERE f.status = 'open')::int, count(*) FILTER (WHERE f.status = 'paused')::int, count(*) FILTER (WHERE f.status = 'won')::int,
           count(*) FILTER (WHERE f.status = 'lost')::int, count(*) FILTER (WHERE f.status = 'expired')::int, count(*) FILTER (WHERE f.status = 'cancelled')::int
      INTO rfq_open, rfq_paused, rfq_won, rfq_lost, rfq_expired, rfq_cancelled FROM rfq f;
    SELECT max(s.last_seen_at) INTO last_activity FROM auth_session s WHERE s.tenant_id = r.company_id;
    SELECT coalesce(sum(l.cost) FILTER (WHERE l.at > now() - interval '30 days'), 0), coalesce(sum(l.cost), 0) INTO spend_30d, spend_total FROM llm_usage l WHERE l.currency = 'USD';
    RETURN NEXT;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- A company the operator adds (the company itself is made by the createCompany service; this records it in the operator's list, sets the access period and writes the log, in one step).
CREATE FUNCTION operator_register_company(p_operator uuid, p_company uuid, p_admin_email text, p_start date, p_end date) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o operator_account%ROWTYPE; cname text; ccountry text;
BEGIN
  SELECT * INTO o FROM operator_account WHERE id = p_operator AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No such operator.'; END IF;
  IF p_end < p_start THEN RAISE EXCEPTION 'The end date must not be before the start date.'; END IF;
  PERFORM set_config('app.tenant_id', p_company::text, true);
  SELECT c.name, c.country::text INTO cname, ccountry FROM company c;
  IF cname IS NULL THEN RAISE EXCEPTION 'No such company.'; END IF;
  INSERT INTO operator_company (company_id, name, country, admin_email) VALUES (p_company, cname, ccountry, lower(btrim(p_admin_email)));
  INSERT INTO company_access (tenant_id, access_start, access_end) VALUES (p_company, p_start, p_end);
  INSERT INTO operator_action (operator_id, operator_email, action, company_id, company_name, detail)
    VALUES (o.id, o.email, 'company.added', p_company, cname, jsonb_build_object('country', ccountry, 'admin_email', lower(btrim(p_admin_email)), 'access_start', p_start, 'access_end', p_end));
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- Extend, suspend, lift a suspension, or end access now. p_today is the day the caller means (UTC); p_end is the new end date for 'extend'.
CREATE FUNCTION operator_change_access(p_operator uuid, p_company uuid, p_change text, p_end date, p_today date) RETURNS TABLE (access_start date, access_end date, suspended boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o operator_account%ROWTYPE; a company_access%ROWTYPE; cname text; new_end date; new_susp boolean;
BEGIN
  SELECT * INTO o FROM operator_account WHERE id = p_operator AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No such operator.'; END IF;
  IF p_change NOT IN ('extend', 'suspend', 'lift', 'end') THEN RAISE EXCEPTION 'Unknown change.'; END IF;
  PERFORM set_config('app.tenant_id', p_company::text, true);
  SELECT * INTO a FROM company_access WHERE tenant_id = p_company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That company has no access period.'; END IF;
  SELECT name INTO cname FROM operator_company WHERE operator_company.company_id = p_company;
  new_end := a.access_end; new_susp := a.suspended;
  IF p_change = 'extend' THEN
    IF p_end IS NULL OR p_end <= a.access_end THEN RAISE EXCEPTION 'The new end date must be after the current end date (%).', a.access_end; END IF;
    new_end := p_end;
  ELSIF p_change = 'suspend' THEN
    IF a.suspended THEN RAISE EXCEPTION 'That company is already suspended.'; END IF;
    new_susp := true;
  ELSIF p_change = 'lift' THEN
    IF NOT a.suspended THEN RAISE EXCEPTION 'That company is not suspended.'; END IF;
    new_susp := false;
  ELSE
    IF a.access_end <= p_today THEN RAISE EXCEPTION 'That company has already ended.'; END IF;
    new_end := greatest(p_today, a.access_start);
  END IF;
  UPDATE company_access SET access_end = new_end, suspended = new_susp, updated_at = now() WHERE tenant_id = p_company;
  INSERT INTO operator_action (operator_id, operator_email, action, company_id, company_name, detail)
    VALUES (o.id, o.email, 'access.' || p_change, p_company, cname, jsonb_build_object('end_from', a.access_end, 'end_to', new_end, 'suspended_from', a.suspended, 'suspended_to', new_susp));
  PERFORM set_config('app.tenant_id', '', true);
  RETURN QUERY SELECT a.access_start, new_end, new_susp;
END $$;

REVOKE ALL ON FUNCTION operator_health(), operator_register_company(uuid, uuid, text, date, date), operator_change_access(uuid, uuid, text, date, date) FROM PUBLIC, spot_app;
GRANT EXECUTE ON FUNCTION operator_health(), operator_register_company(uuid, uuid, text, date, date), operator_change_access(uuid, uuid, text, date, date) TO spot_operator;

-- Companies that exist already are listed for the operator (company by company; company_directory has no row-level security, as migrations 0038, 0050, 0062 and 0073 do). They have NO access period row: no end date, always active, until the operator sets one.
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO operator_company (company_id, name, country) SELECT c.id, c.name, c.country FROM company c WHERE c.id = t ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- ───────────────────────── the data dictionary (decision 47: every table and column has a plain-English comment; packages/db/dictionary/*.json hold the same words and the export class, always 'never' here) ─────────────────────────
COMMENT ON TABLE company_access IS 'A company''s access period, set by the operator: start, end, suspended or not.';
COMMENT ON COLUMN company_access.tenant_id IS 'The company.';
COMMENT ON COLUMN company_access.access_start IS 'The first day of access, a UTC calendar day (not the company''s local date).';
COMMENT ON COLUMN company_access.access_end IS 'The end date of access, a UTC calendar day (not the company''s local date): on this day mailbox reading stops, and for 30 days the company can only look and export.';
COMMENT ON COLUMN company_access.suspended IS 'True while the operator has suspended the company (it behaves like an ended one).';
COMMENT ON COLUMN company_access.updated_at IS 'When the period last changed (UTC).';
COMMENT ON TABLE company_access_reminder IS 'A reminder made 14, 7 or 1 days before the access end, for the Owner and the Admin; the system email of a later round sends the same one.';
COMMENT ON COLUMN company_access_reminder.tenant_id IS 'The company.';
COMMENT ON COLUMN company_access_reminder.access_end IS 'The end date the reminder was about. A calendar date in the company''s time zone (company_setting.timezone).';
COMMENT ON COLUMN company_access_reminder.days_before IS '14, 7 or 1: how many days before the end.';
COMMENT ON COLUMN company_access_reminder.created_at IS 'When the reminder was made (UTC).';
COMMENT ON COLUMN company_access_reminder.email_sent_at IS 'When the system email for it was sent (UTC); empty until then.';
COMMENT ON TABLE operator_account IS 'The operator''s sign-in account (MARSA''s owner only; the operator belongs to no company; security only).';
COMMENT ON COLUMN operator_account.id IS 'Identifier of the operator account.';
COMMENT ON COLUMN operator_account.email IS 'The operator''s sign-in email address. [personal data, security]';
COMMENT ON COLUMN operator_account.password_hash IS 'Salted hash of the operator''s password. [secret, security]';
COMMENT ON COLUMN operator_account.status IS 'Whether the account may sign in (active or disabled).';
COMMENT ON COLUMN operator_account.created_at IS 'When the account was made (UTC).';
COMMENT ON COLUMN operator_account.password_changed_at IS 'When the password last changed (UTC).';
COMMENT ON TABLE operator_action IS 'Everything the operator did: who, what, when, which company. Append only (no change, no deletion by anyone).';
COMMENT ON COLUMN operator_action.id IS 'Running number of the entry.';
COMMENT ON COLUMN operator_action.at IS 'When it happened (UTC).';
COMMENT ON COLUMN operator_action.operator_id IS 'The operator who did it.';
COMMENT ON COLUMN operator_action.operator_email IS 'The operator''s email address at the time. [personal data]';
COMMENT ON COLUMN operator_action.action IS 'What was done (company.added, access.extend, access.suspend, access.lift, access.end, operator.signed_in).';
COMMENT ON COLUMN operator_action.company_id IS 'The company concerned, if any.';
COMMENT ON COLUMN operator_action.company_name IS 'The company''s name at the time.';
COMMENT ON COLUMN operator_action.detail IS 'Dates and flags of the change only (never company content).';
COMMENT ON TABLE operator_challenge IS 'The step between the operator''s password and the second step (security only).';
COMMENT ON COLUMN operator_challenge.token_hash IS 'Hash of the challenge token. [secret, security]';
COMMENT ON COLUMN operator_challenge.operator_id IS 'The operator who entered the password.';
COMMENT ON COLUMN operator_challenge.created_at IS 'When the challenge was made (UTC).';
COMMENT ON COLUMN operator_challenge.expires_at IS 'When the challenge stops working (UTC).';
COMMENT ON COLUMN operator_challenge.used_at IS 'When the challenge was used (UTC); empty while open.';
COMMENT ON COLUMN operator_challenge.attempts IS 'How many codes were tried against it. [security]';
COMMENT ON TABLE operator_company IS 'The operator''s list of companies: name, country and the Admin''s address, kept apart from the companies'' own data. The model spend the operator sees sums the USD rows of the usage table only.';
COMMENT ON COLUMN operator_company.company_id IS 'The company.';
COMMENT ON COLUMN operator_company.name IS 'The company''s name.';
COMMENT ON COLUMN operator_company.country IS 'The company''s country (two-letter code).';
COMMENT ON COLUMN operator_company.admin_email IS 'The email address of the company''s first Admin, as the operator entered it. [personal data]';
COMMENT ON COLUMN operator_company.created_at IS 'When the company was listed (UTC).';
COMMENT ON TABLE operator_mfa IS 'The operator''s second-factor setup (security only).';
COMMENT ON COLUMN operator_mfa.operator_id IS 'The operator the second factor belongs to.';
COMMENT ON COLUMN operator_mfa.secret_ciphertext IS 'Encrypted authenticator secret. [secret, security]';
COMMENT ON COLUMN operator_mfa.confirmed_at IS 'When the operator confirmed the second factor (UTC); empty while set-up is not finished.';
COMMENT ON COLUMN operator_mfa.last_step IS 'The last authenticator code step used, so a code works once. [security]';
COMMENT ON TABLE operator_session IS 'A signed-in operator session (security only).';
COMMENT ON COLUMN operator_session.id IS 'Identifier of the session.';
COMMENT ON COLUMN operator_session.token_hash IS 'Hash of the session token. [secret, security]';
COMMENT ON COLUMN operator_session.operator_id IS 'The operator who signed in.';
COMMENT ON COLUMN operator_session.created_at IS 'When the session began (UTC).';
COMMENT ON COLUMN operator_session.expires_at IS 'When the session ends at the latest (UTC).';
COMMENT ON COLUMN operator_session.last_seen_at IS 'When the session was last used (UTC).';
COMMENT ON COLUMN operator_session.revoked_at IS 'When the session was ended (UTC); empty while it is live.';
