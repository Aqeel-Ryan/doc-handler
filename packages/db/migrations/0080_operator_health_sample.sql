-- 0080: the operator's health list carries the sample flag (round 7.5). Counts and the flag only: nothing else new for the operator. A sample company's sample mailbox is not counted as a connected mailbox.
DROP FUNCTION operator_health();
CREATE FUNCTION operator_health() RETURNS TABLE (
  company_id uuid, name text, country text, admin_email text, access_start date, access_end date, suspended boolean,
  users int, mailboxes_connected int, rfq_open int, rfq_paused int, rfq_won int, rfq_lost int, rfq_expired int, rfq_cancelled int,
  last_activity timestamptz, spend_30d numeric, spend_total numeric, is_sample boolean
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r operator_company%ROWTYPE;
BEGIN
  FOR r IN SELECT * FROM operator_company oc ORDER BY oc.name, oc.company_id LOOP
    PERFORM set_config('app.tenant_id', r.company_id::text, true);
    company_id := r.company_id; admin_email := r.admin_email; is_sample := r.is_sample;
    SELECT c.name, c.country::text INTO name, country FROM company c;
    IF name IS NULL THEN name := r.name; country := r.country::text; END IF;
    SELECT a.access_start, a.access_end, a.suspended INTO access_start, access_end, suspended FROM company_access a;
    IF NOT FOUND THEN access_start := NULL; access_end := NULL; suspended := false; END IF;
    SELECT count(*)::int INTO users FROM app_user u WHERE u.status = 'active';
    SELECT count(*)::int INTO mailboxes_connected FROM mailbox m WHERE m.status = 'connected' AND m.provider <> 'sample';
    SELECT count(*) FILTER (WHERE f.status = 'open')::int, count(*) FILTER (WHERE f.status = 'paused')::int, count(*) FILTER (WHERE f.status = 'won')::int,
           count(*) FILTER (WHERE f.status = 'lost')::int, count(*) FILTER (WHERE f.status = 'expired')::int, count(*) FILTER (WHERE f.status = 'cancelled')::int
      INTO rfq_open, rfq_paused, rfq_won, rfq_lost, rfq_expired, rfq_cancelled FROM rfq f;
    SELECT max(s.last_seen_at) INTO last_activity FROM auth_session s WHERE s.tenant_id = r.company_id;
    SELECT coalesce(sum(l.cost) FILTER (WHERE l.at > now() - interval '30 days'), 0), coalesce(sum(l.cost), 0) INTO spend_30d, spend_total FROM llm_usage l WHERE l.currency = 'USD';
    RETURN NEXT;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
REVOKE ALL ON FUNCTION operator_health() FROM PUBLIC, spot_app;
GRANT EXECUTE ON FUNCTION operator_health() TO spot_operator;
