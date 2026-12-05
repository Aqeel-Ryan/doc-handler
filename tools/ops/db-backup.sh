#!/usr/bin/env bash
# Backs up one Spot database to a pg_dump custom-format file, plus the cluster's roles (globals).
#
#   bash tools/ops/db-backup.sh [database] [out-dir]
#     database  default: spot
#     out-dir   default: $SPOT_DB_BACKUP_DIR, else ~/Documents/spot-db-backups
#
# Writes, in out-dir:
#   <db>-<UTC stamp>.dump          pg_dump -Fc: schema, data, owners, grants, RLS ENABLE/FORCE flags, policies
#   <db>-<UTC stamp>.globals.sql   roles only (pg_dumpall --roles-only --no-role-passwords): CREATE ROLE + attributes.
#                                   Passwords are NOT included; set them again on the target (secrets live in the
#                                   host's secret store, not in backups).
#   <db>-<UTC stamp>.toc           table of contents read back from the dump (proves the file is readable)
#   <db>-<UTC stamp>.sha256        checksums of the files above
# Reads only. Never changes the source database. See docs/ops/BACKUP-RESTORE.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

DB="${1:-spot}"
OUT="${2:-${SPOT_DB_BACKUP_DIR:-$HOME/Documents/spot-db-backups}}"
mkdir -p "$OUT"
db_exists "$DB" || { echo "no database named $DB" >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="$OUT/$DB-$STAMP"

t0=$(now_s)
# --no-password: fail rather than prompt. Custom format is compressed and allows selective/parallel restore.
pg pg_dump "$DB" --format=custom --compress=6 --no-password > "$BASE.dump.part"
mv "$BASE.dump.part" "$BASE.dump"
t1=$(now_s)

# Roles only, without passwords. Kept beside the dump so a fresh cluster can be prepared first.
if [ -n "${PG_ADMIN_URL:-}" ]; then pg_dumpall --dbname="${PG_ADMIN_URL%/}/postgres" --roles-only --no-role-passwords > "$BASE.globals.sql"
else docker exec -i "$PG_CONTAINER" pg_dumpall -U "$PG_SUPERUSER" --roles-only --no-role-passwords > "$BASE.globals.sql"; fi

# Read the dump back: a truncated or corrupt file fails here, not on the day it is needed.
if [ -n "${PG_ADMIN_URL:-}" ]; then pg_restore --list "$BASE.dump" > "$BASE.toc"
else docker exec -i "$PG_CONTAINER" pg_restore --list < "$BASE.dump" > "$BASE.toc"; fi

( cd "$OUT" && shasum -a 256 "$(basename "$BASE.dump")" "$(basename "$BASE.globals.sql")" "$(basename "$BASE.toc")" > "$(basename "$BASE.sha256")" )

TABLES=$(grep -c ' TABLE DATA ' "$BASE.toc" || true)
POLICIES=$(grep -c ' POLICY ' "$BASE.toc" || true)
RLS=$(grep -c 'ROW SECURITY' "$BASE.toc" || true)
echo "backup: $BASE.dump"
echo "  size: $(human_size "$BASE.dump")  dump seconds: $((t1 - t0))"
echo "  toc: $TABLES table-data entries, $POLICIES policies, $RLS row-security entries"
echo "  sha256: $(sha256_of "$BASE.dump")"
