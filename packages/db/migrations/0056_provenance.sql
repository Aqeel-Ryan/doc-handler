-- 0056: where a value came from (data audit items 5, 8, 9, 12; decision 47). Additive and nullable; nothing is dropped or rewritten except the backfills named below.
-- ONE ACTOR CONVENTION for every "who" column that is text: 'user:<uuid>' for a person, 'system:<name>' for the product itself (for example system:intake, system:migration). Columns that are a uuid foreign key to app_user mean a person.
-- 1. rfq_field_source: for an RFQ header field (goods, weights, Incoterm, dates, places ...), HOW it got its value (read_by_model, read_by_rules, confirmed_by_person, typed), who, when, the short evidence sentence (at most 300 characters)
--    and the task name of the model when one read it. Append-only: a value read by the model and later confirmed by a person is two rows. The model's answer itself is never stored here, only the task name.
-- 2. llm_usage.rfq_id: the RFQ a model call was made for (null when the call was not about one). Rows with no company (tenant_id null) stay invisible to every company and are never exported.
-- 3. source_model_task on partner_quote, partner_reply and customer_answer: the NAME of the model task that read the row (null when rules or a person did). Set by a trigger from read_by, so no writer has to change; filled for old rows too.
-- 4. created_by / source / updated_by (and updated_at) on customer_contact, freight_partner, partner_route, assignment_rule and margin_rule where they were missing. Old rows keep null ("not recorded").
-- 5. company_setting.timezone must be an IANA name when it is written (old odd values are reset to UTC with an audit entry each); a partial unique index stops the same email being kept twice on one customer when no company has such a pair already.
CREATE TABLE rfq_field_source (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  rfq_id      uuid NOT NULL,
  field       text NOT NULL CHECK (field ~ '^[a-z][a-z_]{0,39}$'),
  how         text NOT NULL CHECK (how IN ('read_by_model', 'read_by_rules', 'confirmed_by_person', 'typed')),
  by_user     uuid,
  at          timestamptz NOT NULL DEFAULT now(),
  evidence    text CHECK (evidence IS NULL OR length(evidence) <= 300),
  model_task  text CHECK (model_task IS NULL OR length(model_task) <= 80),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, by_user) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('rfq_field_source');
CREATE INDEX rfq_field_source_idx ON rfq_field_source (tenant_id, rfq_id, field, at DESC);
GRANT SELECT, INSERT ON rfq_field_source TO spot_app;

ALTER TABLE llm_usage ADD COLUMN rfq_id uuid;
ALTER TABLE llm_usage ADD CONSTRAINT llm_usage_rfq_fk FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id);
CREATE INDEX llm_usage_rfq_idx ON llm_usage (tenant_id, rfq_id) WHERE rfq_id IS NOT NULL;

ALTER TABLE partner_quote ADD COLUMN source_model_task text;
ALTER TABLE partner_reply ADD COLUMN source_model_task text;
ALTER TABLE customer_answer ADD COLUMN source_model_task text;
CREATE FUNCTION partner_quote_model_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.source_model_task := CASE WHEN NEW.read_from_image THEN 'vision-read' WHEN NEW.read_by IN ('model', 'rules+model') THEN 'partner-quote' END;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_quote_model_task BEFORE INSERT OR UPDATE OF read_by, read_from_image ON partner_quote FOR EACH ROW EXECUTE FUNCTION partner_quote_model_task();
CREATE FUNCTION partner_reply_model_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.source_model_task := CASE WHEN NEW.read_by IN ('model', 'rules+model') THEN 'partner-quote' END;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_reply_model_task BEFORE INSERT OR UPDATE OF read_by ON partner_reply FOR EACH ROW EXECUTE FUNCTION partner_reply_model_task();
CREATE FUNCTION customer_answer_model_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.source_model_task := CASE WHEN NEW.read_by IN ('model', 'rules+model') THEN 'customer-answer' END;
  RETURN NEW;
END $$;
CREATE TRIGGER customer_answer_model_task BEFORE INSERT OR UPDATE OF read_by ON customer_answer FOR EACH ROW EXECUTE FUNCTION customer_answer_model_task();

ALTER TABLE customer_contact ADD COLUMN created_by text, ADD COLUMN source text CHECK (source IN ('typed', 'mail', 'import', 'system')), ADD COLUMN updated_by text, ADD COLUMN updated_at timestamptz;
ALTER TABLE freight_partner ADD COLUMN source text CHECK (source IN ('typed', 'mail', 'import', 'system')), ADD COLUMN updated_by text;
ALTER TABLE partner_route ADD COLUMN created_by text, ADD COLUMN source text CHECK (source IN ('typed', 'mail', 'import', 'system'));
ALTER TABLE assignment_rule ADD COLUMN created_by text, ADD COLUMN updated_by text, ADD COLUMN updated_at timestamptz;
ALTER TABLE margin_rule ADD COLUMN created_by text, ADD COLUMN updated_by text, ADD COLUMN updated_at timestamptz;

-- old rows: the model task, company by company
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE partner_quote SET source_model_task = CASE WHEN read_from_image THEN 'vision-read' WHEN read_by IN ('model', 'rules+model') THEN 'partner-quote' END WHERE read_by IS NOT NULL OR read_from_image;
    UPDATE partner_reply SET source_model_task = 'partner-quote' WHERE read_by IN ('model', 'rules+model');
    UPDATE customer_answer SET source_model_task = 'customer-answer' WHERE read_by IN ('model', 'rules+model');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- IANA time zone. A stored value that is not an IANA name is replaced by 'UTC' company by company, with ONE audit entry per changed company (settings.timezone_reset, data {from}) so it can be read and undone
-- (migration 0050's way). From then on a trigger refuses a NON-IANA value ONLY when the timezone itself is written or changed: an old odd value can never block saving any other setting (no CHECK is used for that reason).
-- An IANA name is what the server's own time zone database knows (links such as Asia/Doha included): the shape of a Region/City name AND a successful conversion.
CREATE FUNCTION is_iana_timezone(tz text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF tz IS NULL OR tz !~ '^(UTC|GMT|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' THEN RETURN false; END IF;
  PERFORM now() AT TIME ZONE tz;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
    SELECT s.tenant_id, 'system:migration', 'settings.timezone_reset', 'settings', NULL, jsonb_build_object('from', s.timezone, 'to', 'UTC', 'reason', 'not an IANA time zone name')
      FROM company_setting s WHERE NOT is_iana_timezone(s.timezone);
    UPDATE company_setting SET timezone = 'UTC' WHERE NOT is_iana_timezone(timezone);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
CREATE FUNCTION company_setting_timezone_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.timezone IS DISTINCT FROM OLD.timezone) AND NOT is_iana_timezone(NEW.timezone) THEN
    RAISE EXCEPTION 'company_setting_timezone_iana: % is not an IANA time zone name', NEW.timezone USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER company_setting_timezone_guard BEFORE INSERT OR UPDATE OF timezone ON company_setting FOR EACH ROW EXECUTE FUNCTION company_setting_timezone_guard();

-- the same email twice on one customer: stopped only when no company has such a pair now (otherwise the duplicate flags of migration 0057 show them to a person). Company by company: row-level security hides every other company's rows.
DO $$
DECLARE t uuid; clash boolean := false;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    IF EXISTS (SELECT 1 FROM customer_contact WHERE email IS NOT NULL GROUP BY tenant_id, customer_id, email HAVING count(*) > 1) THEN clash := true; END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  IF NOT clash THEN
    CREATE UNIQUE INDEX customer_contact_email_uq ON customer_contact (tenant_id, customer_id, email) WHERE email IS NOT NULL;
  ELSE
    RAISE NOTICE 'customer_contact_email_uq not created: some customer already holds one email twice (see the possible-duplicate marks)';
  END IF;
END $$;
