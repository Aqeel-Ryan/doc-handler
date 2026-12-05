#!/usr/bin/env bash
# Restores a pg_dump custom-format file (from db-backup.sh) into a NEW database.
#
#   bash tools/ops/db-restore.sh <file.dump> <target-database> [--globals <file.globals.sql>]
#
# Rules:
#   * The target must not exist. This script never overwrites or drops a database; to replace a live
#     database, restore beside it, verify (db-verify.sh), then switch the app's connection URL.
#   * The target may not be a protected name (spot, postgres, template0, template1).
#   * Roles spot_owner and spot_app must exist in the cluster. On a fresh cluster pass --globals with the
#     .globals.sql written by db-backup.sh (statements for roles that already exist fail harmlessly and are
#     reported), then set the role passwords from the secret store.
# Owners, grants, RLS ENABLE/FORCE flags and policies come from the dump (restored as a superuser, ownership kept).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

DUMP="${1:?usage: db-restore.sh <file.dump> <target-database> [--globals <file>]}"
TARGET="${2:?usage: db-restore.sh <file.dump> <target-database> [--globals <file>]}"
GLOBALS=""
if [ "${3:-}" = "--globals" ]; then GLOBALS="${4:?--globals needs a file}"; fi

[ -f "$DUMP" ] || { echo "no file $DUMP" >&2; exit 1; }
[[ "$TARGET" =~ ^[a-z_][a-z0-9_]*$ ]] || { echo "target name must be lower-case letters, digits, _" >&2; exit 1; }
if is_protected "$TARGET"; then echo "refusing: $TARGET is protected" >&2; exit 1; fi
if db_exists "$TARGET"; then echo "refusing: database $TARGET already exists (never overwritten)" >&2; exit 1; fi

# Checksum, if the backup's .sha256 is beside it.
SUMS="${DUMP%.dump}.sha256"
if [ -f "$SUMS" ]; then
  want=$(grep " $(basename "$DUMP")\$" "$SUMS" | cut -d' ' -f1)
  [ "$want" = "$(sha256_of "$DUMP")" ] || { echo "checksum mismatch for $DUMP" >&2; exit 1; }
  echo "checksum ok"
fi

if [ -n "$GLOBALS" ]; then
  echo "applying roles from $GLOBALS (errors for roles that already exist are expected)"
  pg psql postgres -X -q < "$GLOBALS" 2>&1 | grep -v 'already exists' || true
fi
for r in spot_owner spot_app; do
  [ "$(q postgres "SELECT count(*) FROM pg_roles WHERE rolname = '$r'")" = "1" ] || { echo "role $r missing: pass --globals" >&2; exit 1; }
done

t0=$(now_s)
# Database-level settings are not in a plain pg_dump: recreate them the way packages/db/bootstrap/roles.sql does.
q postgres "CREATE DATABASE \"$TARGET\" OWNER spot_owner"
q postgres "REVOKE ALL ON DATABASE \"$TARGET\" FROM PUBLIC; GRANT CONNECT, TEMPORARY ON DATABASE \"$TARGET\" TO PUBLIC; GRANT ALL ON DATABASE \"$TARGET\" TO spot_owner"
# --exit-on-error: a half-restored database is worse than none. --single-transaction: all or nothing.
if [ -n "${PG_ADMIN_URL:-}" ]; then
  pg_restore --dbname="${PG_ADMIN_URL%/}/$TARGET" --exit-on-error --single-transaction --no-password "$DUMP"
else
  docker exec -i "$PG_CONTAINER" pg_restore -U "$PG_SUPERUSER" --dbname="$TARGET" --exit-on-error --single-transaction < "$DUMP"
fi
q "$TARGET" "ANALYZE" >/dev/null
t1=$(now_s)
echo "restored $DUMP into $TARGET in $((t1 - t0)) s ($(q postgres "SELECT pg_size_pretty(pg_database_size('$TARGET'))"))"
echo "next: bash tools/ops/db-verify.sh <source-db> $TARGET"
