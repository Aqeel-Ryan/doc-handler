-- 0094_audit_hash_chain: tamper evidence for the audit log (D-58).
-- Every audit_entry row gets one audit_chain row holding the hash of the row before it in the same company (prev_hash) and its own hash
-- (sha256 over prev_hash and the row's id, company, time, actor, action, entity, entity id and data). Change, delete or insert-behind any
-- audit row and the chain no longer checks out (packages/kernel/src/audit-chain.ts; `pnpm audit:verify`; the worker verifies daily).
-- audit_entry itself is not touched (it stays append-only). The chain is written by a trigger that runs as the schema owner, so the app role
-- can only READ it: it cannot forge or rewrite a link. Chain order is the order the trigger ran under a per-company row lock, not the id order.
-- Existing rows are chained here, per company in id order (inserts only). Additive: nothing is dropped or rewritten.
-- Rollback: packages/db/rollback/0094_audit_hash_chain.down.sql.

CREATE FUNCTION audit_lp(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN t IS NULL THEN '-' ELSE length(t)::text || ':' || t END $$;

CREATE FUNCTION audit_row_hash(prev bytea, e audit_entry) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
  SELECT sha256(prev || convert_to(
    audit_lp(e.id::text) || '|' || audit_lp(e.tenant_id::text) || '|' || audit_lp(to_char(e.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')) || '|' ||
    audit_lp(e.actor) || '|' || audit_lp(e.action) || '|' || audit_lp(e.entity) || '|' || audit_lp(e.entity_id) || '|' || audit_lp(e.data::text), 'UTF8'))
$$;

CREATE TABLE audit_chain (
  entry_id   bigint PRIMARY KEY REFERENCES audit_entry (id),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  seq        bigint NOT NULL CHECK (seq >= 1),
  prev_hash  bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  hash       bytea NOT NULL CHECK (octet_length(hash) = 32),
  UNIQUE (tenant_id, seq)
);
SELECT app_enable_tenant_rls('audit_chain');

-- The newest link per company: where the next entry attaches, and a cheap check that nothing was cut off the end.
CREATE TABLE audit_chain_head (
  tenant_id  uuid PRIMARY KEY REFERENCES tenant (id),
  seq        bigint NOT NULL,
  hash       bytea NOT NULL CHECK (octet_length(hash) = 32)
);
SELECT app_enable_tenant_rls('audit_chain_head');

-- What each verification run saw (append-only): a later run checks that history up to there is unchanged, so rewriting the past, or
-- cutting the end off, is caught even by an attacker who recomputed every hash.
CREATE TABLE audit_chain_checkpoint (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  seq         bigint NOT NULL,
  hash        bytea NOT NULL CHECK (octet_length(hash) = 32),
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
SELECT app_enable_tenant_rls('audit_chain_checkpoint');
CREATE INDEX audit_chain_checkpoint_idx ON audit_chain_checkpoint (tenant_id, id DESC);

CREATE FUNCTION audit_chain_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER audit_chain_no_change BEFORE UPDATE OR DELETE ON audit_chain FOR EACH ROW EXECUTE FUNCTION audit_chain_immutable();
CREATE TRIGGER audit_chain_no_truncate BEFORE TRUNCATE ON audit_chain FOR EACH STATEMENT EXECUTE FUNCTION audit_chain_immutable();
CREATE TRIGGER audit_checkpoint_no_change BEFORE UPDATE OR DELETE ON audit_chain_checkpoint FOR EACH ROW EXECUTE FUNCTION audit_chain_immutable();
CREATE TRIGGER audit_checkpoint_no_truncate BEFORE TRUNCATE ON audit_chain_checkpoint FOR EACH STATEMENT EXECUTE FUNCTION audit_chain_immutable();

-- Chain what exists, company by company, oldest first.
DO $$
DECLARE t record; e audit_entry; prev bytea; h bytea; n bigint;
BEGIN
  FOR t IN SELECT tenant_id FROM tenant_directory ORDER BY tenant_id LOOP
    PERFORM set_config('app.tenant_id', t.tenant_id::text, true);
    prev := decode(repeat('00', 32), 'hex'); n := 0;
    FOR e IN SELECT * FROM audit_entry WHERE tenant_id = t.tenant_id ORDER BY id LOOP
      n := n + 1;
      h := audit_row_hash(prev, e);
      INSERT INTO audit_chain (entry_id, tenant_id, seq, prev_hash, hash) VALUES (e.id, e.tenant_id, n, prev, h);
      prev := h;
    END LOOP;
    IF n > 0 THEN INSERT INTO audit_chain_head (tenant_id, seq, hash) VALUES (t.tenant_id, n, prev); END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- From now on every new audit row is chained as it is written. SECURITY DEFINER: the app role has no write access to the chain tables.
CREATE FUNCTION audit_chain_append() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h audit_chain_head%ROWTYPE; nh bytea;
BEGIN
  INSERT INTO audit_chain_head (tenant_id, seq, hash) VALUES (NEW.tenant_id, 0, decode(repeat('00', 32), 'hex')) ON CONFLICT (tenant_id) DO NOTHING;
  SELECT * INTO h FROM audit_chain_head WHERE tenant_id = NEW.tenant_id FOR UPDATE;
  nh := audit_row_hash(h.hash, NEW);
  INSERT INTO audit_chain (entry_id, tenant_id, seq, prev_hash, hash) VALUES (NEW.id, NEW.tenant_id, h.seq + 1, h.hash, nh);
  UPDATE audit_chain_head SET seq = h.seq + 1, hash = nh WHERE tenant_id = NEW.tenant_id;
  RETURN NULL;
END $$;
CREATE TRIGGER audit_entry_chain AFTER INSERT ON audit_entry FOR EACH ROW EXECUTE FUNCTION audit_chain_append();

-- Role level: the app role reads the chain and may add checkpoints; nothing else.
GRANT SELECT ON audit_chain, audit_chain_head TO marsa_app;
GRANT SELECT, INSERT ON audit_chain_checkpoint TO marsa_app;
GRANT USAGE ON SEQUENCE audit_chain_checkpoint_id_seq TO marsa_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_chain, audit_chain_checkpoint FROM marsa_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_chain, audit_chain_head FROM marsa_app;
