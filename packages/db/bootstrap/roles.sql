-- Two roles. spot_owner owns the schema and runs migrations.
-- spot_app is what every API/worker connection uses: NOBYPASSRLS, and tables FORCE RLS,
-- so tenant isolation is enforced by Postgres even if application code forgets a filter.
CREATE ROLE spot_owner LOGIN PASSWORD 'spot_owner' NOSUPERUSER NOBYPASSRLS CREATEDB;
CREATE ROLE spot_app   LOGIN PASSWORD 'spot_app'   NOSUPERUSER NOBYPASSRLS;
-- spot_operator is the operator console's role (round 7.1, migration 0076): it can reach the operator's own tables and five fixed functions that return counts, and no company table.
CREATE ROLE spot_operator LOGIN PASSWORD 'spot_operator' NOSUPERUSER NOBYPASSRLS;
GRANT ALL ON DATABASE spot TO spot_owner;
ALTER DATABASE spot OWNER TO spot_owner;
\connect spot
ALTER SCHEMA public OWNER TO spot_owner;
