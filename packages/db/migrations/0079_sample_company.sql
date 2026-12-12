-- 0079: SAMPLE MODE (round 7.5). A sample company is a normal company with made-up data and a built-in sample mailbox: no real mail is read in it and nothing leaves it.
-- The flag lives in its own table that the application's role can only READ: no company route (and no company user) can set or clear it. Only the operator's fixed function below writes it.
-- A sample company's mailboxes are provider 'sample' (a mailbox held in the product's own code); a real provider can never be stored for it, and 'sample' can never be stored for another company (triggers).
-- No WhatsApp connection can be stored for a sample company.

CREATE TABLE company_sample (
  tenant_id  uuid PRIMARY KEY REFERENCES company (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('company_sample');
GRANT SELECT ON company_sample TO spot_app;   -- read only: nothing in the application can make or remove a sample company

ALTER TABLE operator_company ADD COLUMN is_sample boolean NOT NULL DEFAULT false;

ALTER TABLE mailbox DROP CONSTRAINT mailbox_provider_check;
ALTER TABLE mailbox ADD CONSTRAINT mailbox_provider_check CHECK (provider IN ('google', 'microsoft', 'imap', 'sample'));

CREATE FUNCTION company_sample_mailbox_rule() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM company_sample c WHERE c.tenant_id = NEW.tenant_id) INTO s;
  IF s AND NEW.provider <> 'sample' THEN
    RAISE EXCEPTION 'A sample company cannot connect a real mailbox. Nothing real is read in it.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT s AND NEW.provider = 'sample' THEN
    RAISE EXCEPTION 'Only a sample company has a sample mailbox.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER mailbox_sample_rule BEFORE INSERT OR UPDATE OF provider, tenant_id ON mailbox FOR EACH ROW EXECUTE FUNCTION company_sample_mailbox_rule();

CREATE FUNCTION company_sample_whatsapp_rule() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM company_sample c WHERE c.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'A sample company cannot connect a WhatsApp line. Nothing leaves a sample company.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER whatsapp_connection_sample_rule BEFORE INSERT OR UPDATE ON whatsapp_connection FOR EACH ROW EXECUTE FUNCTION company_sample_whatsapp_rule();

-- The operator's one way to make a company a sample company (right after operator_register_company, before it is filled). The operator's own list records the flag; the company's side is company_sample.
CREATE FUNCTION operator_mark_sample(p_operator uuid, p_company uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o operator_account%ROWTYPE; cname text;
BEGIN
  SELECT * INTO o FROM operator_account WHERE id = p_operator AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No such operator.'; END IF;
  SELECT oc.name INTO cname FROM operator_company oc WHERE oc.company_id = p_company;
  IF cname IS NULL THEN RAISE EXCEPTION 'No such company.'; END IF;
  PERFORM set_config('app.tenant_id', p_company::text, true);
  IF EXISTS (SELECT 1 FROM mailbox) THEN RAISE EXCEPTION 'A company that already has a mailbox cannot become a sample company.'; END IF;
  INSERT INTO company_sample (tenant_id) VALUES (p_company) ON CONFLICT DO NOTHING;
  UPDATE operator_company SET is_sample = true WHERE company_id = p_company;
  INSERT INTO operator_action (operator_id, operator_email, action, company_id, company_name, detail)
    VALUES (o.id, o.email, 'company.sample_marked', p_company, cname, '{}'::jsonb);
  PERFORM set_config('app.tenant_id', '', true);
END $$;
REVOKE ALL ON FUNCTION operator_mark_sample(uuid, uuid) FROM PUBLIC, spot_app;
GRANT EXECUTE ON FUNCTION operator_mark_sample(uuid, uuid) TO spot_operator;

COMMENT ON TABLE company_sample IS 'Marks a company as a SAMPLE company (made-up data, a built-in sample mailbox, nothing leaves it). Written only by the operator''s fixed function; the application can only read it.';
COMMENT ON COLUMN company_sample.tenant_id IS 'The sample company.';
COMMENT ON COLUMN company_sample.created_at IS 'When the company was made a sample company (UTC).';
COMMENT ON COLUMN operator_company.is_sample IS 'True for a sample company (the operator''s list shows the flag only).';
COMMENT ON COLUMN mailbox.provider IS 'microsoft, google or imap; sample only for a sample company (a mailbox held in the product''s own code: nothing real is read).';
