# Shared helpers for tools/ops/*.sh. Sourced, not run.
#
# Two ways to reach Postgres:
#   * Local development (default): the tools inside the Spot postgres container, as the container's
#     superuser over the local socket. No password is read or printed. Container: $PG_CONTAINER
#     (default marsaspot-postgres-1).
#   * A real host: set PG_ADMIN_URL to a connection URL WITHOUT a database name at the end, e.g.
#     postgres://admin@db.example.internal:5432 (password from ~/.pgpass or PGPASSWORD, never on the
#     command line). Local pg_dump/pg_restore/psql 16 must be installed. The role must be able to read
#     every row: superuser, or a role with BYPASSRLS (tables FORCE row-level security, so even the
#     table owner spot_owner gets an error from pg_dump; see docs/ops/BACKUP-RESTORE.md).
set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-marsaspot-postgres-1}"
PG_SUPERUSER="${PG_SUPERUSER:-postgres}"

# pg <tool> <database> [args...]  -- runs psql/pg_dump/pg_restore/pg_dumpall against <database>.
# stdin and stdout pass through (binary-safe: docker exec -i without -t).
pg() {
  local tool="$1" db="$2"; shift 2
  if [ -n "${PG_ADMIN_URL:-}" ]; then
    "$tool" --dbname="${PG_ADMIN_URL%/}/$db" "$@"
  else
    docker exec -i "$PG_CONTAINER" "$tool" -U "$PG_SUPERUSER" --dbname="$db" "$@"
  fi
}

# q <database> <sql>  -- one psql query, unaligned, tuples only, stop on error.
q() { pg psql "$1" -X -q -At -v ON_ERROR_STOP=1 -c "$2"; }

db_exists() { [ "$(q postgres "SELECT count(*) FROM pg_database WHERE datname = '$1'")" = "1" ]; }

# The developer database is never a restore target and never dropped by these scripts.
PROTECTED_DBS="${PROTECTED_DBS:-spot postgres template0 template1}"
is_protected() { local d; for d in $PROTECTED_DBS; do [ "$d" = "$1" ] && return 0; done; return 1; }

now_s() { date +%s; }
human_size() { du -h "$1" | cut -f1 | tr -d ' '; }
sha256_of() { shasum -a 256 "$1" | cut -d' ' -f1; }
