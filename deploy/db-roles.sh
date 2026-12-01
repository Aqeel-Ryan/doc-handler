#!/usr/bin/env bash
# Creates (or re-keys) the two database roles on Cloud SQL with random passwords and stores the connection strings in Secret Manager.
# packages/db/bootstrap/roles.sql is for local Docker only: it ships the passwords 'marsa_owner' and 'marsa_app'. Never run it on Cloud SQL.
#
#   PGHOST=127.0.0.1 PGPASSWORD=<postgres admin password> deploy/db-roles.sh <project> [region] [instance] [database]
#
# PGHOST is the Cloud SQL Auth Proxy (cloud-sql-proxy <project>:<region>:<instance>) or any host that reaches the instance as the built-in `postgres` user.
# Re-running rotates both passwords and writes new secret versions; redeploy the services and run the migration job afterwards so they pick them up.
# Needs: psql, gcloud (signed in, with Secret Manager admin on the project), openssl.
set -euo pipefail
P=${1:?usage: PGHOST=... PGPASSWORD=... db-roles.sh <project> [region] [instance] [database]}; R=${2:-me-central1}; INST=${3:-marsa-db}; DB=${4:-marsa}
: "${PGHOST:?set PGHOST to the Cloud SQL Auth Proxy address}"; : "${PGPASSWORD:?set PGPASSWORD to the postgres admin password}"
export PGUSER=postgres PGDATABASE=postgres
owner_pw=$(openssl rand -hex 24); app_pw=$(openssl rand -hex 24)   # hex: safe inside a URL

# Passwords go in as psql variables, not in the process list or a file.
psql -v ON_ERROR_STOP=1 -v owner_pw="$owner_pw" -v app_pw="$app_pw" -v db="$DB" <<'SQL'
SELECT 'CREATE ROLE marsa_owner LOGIN NOSUPERUSER NOBYPASSRLS' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marsa_owner') \gexec
SELECT 'CREATE ROLE marsa_app LOGIN NOSUPERUSER NOBYPASSRLS' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marsa_app') \gexec
ALTER ROLE marsa_owner PASSWORD :'owner_pw';
ALTER ROLE marsa_app PASSWORD :'app_pw';
-- Cloud SQL's postgres user is not a superuser: it must be a member of a role to hand ownership to it.
GRANT marsa_owner TO postgres;
SELECT format('ALTER DATABASE %I OWNER TO marsa_owner', :'db') \gexec
SELECT format('GRANT ALL ON DATABASE %I TO marsa_owner', :'db') \gexec
\connect :db
ALTER SCHEMA public OWNER TO marsa_owner;
SQL

# Cloud Run reaches Cloud SQL through the unix socket /cloudsql/<project>:<region>:<instance>.
sock="/cloudsql/$P:$R:$INST"
put() { # secret-name value
  gcloud secrets describe "$1" --project "$P" >/dev/null 2>&1 || gcloud secrets create "$1" --project "$P" --replication-policy=user-managed --locations="$R" >/dev/null
  printf '%s' "$2" | gcloud secrets versions add "$1" --project "$P" --data-file=- >/dev/null
}
put DATABASE_URL "postgres://marsa_app:$app_pw@/$DB?host=$sock"
put DATABASE_OWNER_URL "postgres://marsa_owner:$owner_pw@/$DB?host=$sock"
echo "Roles ready. Secrets DATABASE_URL and DATABASE_OWNER_URL written in project $P."
