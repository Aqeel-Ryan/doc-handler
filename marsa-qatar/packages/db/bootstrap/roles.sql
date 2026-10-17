-- Two roles. marsa_owner owns the schema and runs migrations.
-- marsa_app is what every API/worker connection uses: NOBYPASSRLS, and tables FORCE RLS,
-- so tenant isolation is enforced by Postgres even if application code forgets a filter.
CREATE ROLE marsa_owner LOGIN PASSWORD 'marsa_owner' NOSUPERUSER NOBYPASSRLS;
CREATE ROLE marsa_app   LOGIN PASSWORD 'marsa_app'   NOSUPERUSER NOBYPASSRLS;
GRANT ALL ON DATABASE marsa TO marsa_owner;
ALTER DATABASE marsa OWNER TO marsa_owner;
\connect marsa
ALTER SCHEMA public OWNER TO marsa_owner;
