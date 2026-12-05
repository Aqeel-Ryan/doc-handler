#!/usr/bin/env bash
# Backup-and-restore rehearsal on COPIES, local development only. Never writes to the developer
# database 'spot' or the bucket 'spot-files': both are only read.
#
#   bash tools/ops/rehearse.sh [work-dir] 2>&1 | tee rehearsal.log
#
# Steps: copy spot -> spot_rehearsal_src; back up the copy (db-backup.sh); restore into
# spot_rehearsal_restored (db-restore.sh); verify (db-verify.sh); restore again onto a throwaway fresh
# Postgres container (roles from the globals file) and verify; show what a dump as the table owner
# does under FORCE RLS; rehearse the object store (copy bucket -> mirror to disk -> mirror into a new
# bucket -> compare checksums); drop every rehearsal database and bucket. KEEP=1 keeps them.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
[ -z "${PG_ADMIN_URL:-}" ] || { echo "rehearse.sh is for local development only (unset PG_ADMIN_URL)" >&2; exit 1; }

SRC_DB=spot SRC_BUCKET=spot-files
R_SRC=spot_rehearsal_src R_DST=spot_rehearsal_restored
B_SRC=spot-rehearsal-src B_DST=spot-rehearsal-restored
S3_CONTAINER="${S3_CONTAINER:-marsaspot-s3-1}"
WORK="${1:-$(mktemp -d)}"; mkdir -p "$WORK"
step() { echo; echo "== $(date -u +%H:%M:%S) $*"; }

for d in $R_SRC $R_DST; do if db_exists "$d"; then echo "refusing: $d exists from an earlier run; drop it first" >&2; exit 1; fi; done

# mc inside the MinIO container; the root credentials come from the container's own environment and are not printed.
mcx() { docker exec -i "$S3_CONTAINER" sh -c 'mc alias set rh http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && '"$1"; }

cleanup() {
  [ "${KEEP:-0}" = 1 ] && { echo "KEEP=1: rehearsal databases and buckets left in place"; return; }
  step "cleanup"
  for d in $R_SRC $R_DST; do q postgres "DROP DATABASE IF EXISTS \"$d\" WITH (FORCE)" >/dev/null && echo "dropped database $d"; done
  for b in $B_SRC $B_DST; do mcx "mc rb --force rh/$b >/dev/null 2>&1 || true" && echo "removed bucket $b"; done
  mcx "rm -rf /tmp/spot-rehearsal-backup" || true
  docker rm -f spot-rehearsal-pg >/dev/null 2>&1 && echo "removed throwaway server spot-rehearsal-pg" || true
  echo "databases now: $(q postgres "SELECT string_agg(datname, ' ' ORDER BY datname) FROM pg_database WHERE datname LIKE 'spot_rehearsal%'")(none expected)"
}
trap cleanup EXIT

step "environment"
echo "postgres: $(q postgres 'SHOW server_version'), pg_dump: $(docker exec "$PG_CONTAINER" pg_dump --version)"
echo "source database $SRC_DB: $(q postgres "SELECT pg_size_pretty(pg_database_size('$SRC_DB'))"), $(q "$SRC_DB" 'SELECT count(*) FROM schema_migration') migrations applied, latest $(q "$SRC_DB" 'SELECT max(name) FROM schema_migration')"

step "1 copy $SRC_DB -> $R_SRC (pg_dump | pg_restore; CREATE DATABASE ... TEMPLATE needs no other connections)"
t0=$(now_s)
q postgres "CREATE DATABASE $R_SRC OWNER spot_owner"
q postgres "REVOKE ALL ON DATABASE $R_SRC FROM PUBLIC; GRANT CONNECT, TEMPORARY ON DATABASE $R_SRC TO PUBLIC; GRANT ALL ON DATABASE $R_SRC TO spot_owner"
docker exec -i "$PG_CONTAINER" sh -c "pg_dump -U postgres -Fc $SRC_DB | pg_restore -U postgres -d $R_SRC --exit-on-error --single-transaction"
q "$R_SRC" ANALYZE >/dev/null
echo "copy took $(( $(now_s) - t0 )) s; $R_SRC is $(q postgres "SELECT pg_size_pretty(pg_database_size('$R_SRC'))")"

step "2 back up $R_SRC"
t0=$(now_s); bash "$HERE/db-backup.sh" "$R_SRC" "$WORK"; echo "backup step took $(( $(now_s) - t0 )) s"
DUMP=$(ls -1t "$WORK"/$R_SRC-*.dump | head -1)
ls -l "$WORK" | sed 's/^/  /'

step "3 restore into $R_DST"
t0=$(now_s); bash "$HERE/db-restore.sh" "$DUMP" "$R_DST"; echo "restore step took $(( $(now_s) - t0 )) s"

step "4 verify $R_SRC -> $R_DST"
t0=$(now_s); bash "$HERE/db-verify.sh" "$R_SRC" "$R_DST"; echo "verify took $(( $(now_s) - t0 )) s"

step "4b restore onto a FRESH Postgres server (a throwaway container, no published port): roles from the globals file"
FRESH=spot-rehearsal-pg
docker rm -f "$FRESH" >/dev/null 2>&1 || true
docker run -d --name "$FRESH" -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" "$(docker inspect -f '{{.Config.Image}}' "$PG_CONTAINER")" >/dev/null
for _ in $(seq 1 60); do docker exec "$FRESH" pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
sleep 2; docker exec "$FRESH" pg_isready -U postgres -q
echo "roles on the fresh server before: $(PG_CONTAINER=$FRESH q postgres "SELECT string_agg(rolname, ' ') FROM pg_roles WHERE rolname LIKE 'spot%'")(none expected)"
t0=$(now_s)
PG_CONTAINER=$FRESH bash "$HERE/db-restore.sh" "$DUMP" "$R_DST" --globals "${DUMP%.dump}.globals.sql"
echo "fresh-server restore took $(( $(now_s) - t0 )) s"
PG_CONTAINER_B=$FRESH bash "$HERE/db-verify.sh" "$R_SRC" "$R_DST"

step "5 refusals (expected to refuse)"
bash "$HERE/db-restore.sh" "$DUMP" spot 2>&1 | sed 's/^/  /' || true
bash "$HERE/db-restore.sh" "$DUMP" "$R_DST" 2>&1 | sed 's/^/  /' || true

step "6 dump as the table owner spot_owner (no BYPASSRLS) under FORCE RLS: expected to fail"
if docker exec -i "$PG_CONTAINER" pg_dump -U spot_owner -Fc "$R_SRC" > /dev/null 2> "$WORK/owner-dump.err"; then
  echo "  unexpected: the dump as spot_owner succeeded"
else echo "  failed as expected: $(head -2 "$WORK/owner-dump.err" | tr '\n' ' ')"; fi

step "7 object store: copy $SRC_BUCKET -> $B_SRC, mirror to disk, mirror into $B_DST, compare"
t0=$(now_s)
mcx "mc mb --ignore-existing rh/$B_SRC >/dev/null && mc mirror --quiet rh/$SRC_BUCKET rh/$B_SRC >/dev/null && echo copied: \$(mc ls --recursive rh/$B_SRC | wc -l) objects"
mcx "mc version info rh/$SRC_BUCKET"
t1=$(now_s)
mcx "rm -rf /tmp/spot-rehearsal-backup && mc mirror --quiet rh/$B_SRC /tmp/spot-rehearsal-backup >/dev/null && echo backup on disk: \$(find /tmp/spot-rehearsal-backup -type f | wc -l) files, \$(du -sh /tmp/spot-rehearsal-backup | cut -f1)"
t2=$(now_s)
mcx "mc mb rh/$B_DST >/dev/null && mc mirror --quiet /tmp/spot-rehearsal-backup rh/$B_DST >/dev/null && echo restored: \$(mc ls --recursive rh/$B_DST | wc -l) objects"
t3=$(now_s)
# Compare every object's bytes: sha256 of each object read back from the source copy and from the restored bucket.
mcx "cd /tmp && for b in $B_SRC $B_DST; do mc ls --recursive --json rh/\$b | sed -n 's/.*\"key\":\"\\([^\"]*\\)\".*/\\1/p' | sort | while read -r k; do printf '%s  %s\n' \"\$(mc cat rh/\$b/\$k | sha256sum | cut -d' ' -f1)\" \"\$k\"; done > /tmp/sums-\$b; done; echo objects compared: \$(wc -l < /tmp/sums-$B_SRC); if cmp -s /tmp/sums-$B_SRC /tmp/sums-$B_DST; then echo PASS  object bytes equal; else echo FAIL  object bytes differ; diff /tmp/sums-$B_SRC /tmp/sums-$B_DST | head; fi; rm -f /tmp/sums-*"
# Every object key the database refers to must exist in the restored bucket.
KEYS=$(q "$R_DST" "SELECT string_agg(k, ' ') FROM (SELECT DISTINCT k FROM (SELECT object_key AS k FROM partner_reply_file UNION SELECT pdf_key FROM customer_quote UNION SELECT logo_key FROM company_branding) x WHERE k IS NOT NULL ORDER BY k ) y")
KEYCOUNT=$(q "$R_DST" "SELECT count(DISTINCT k) FROM (SELECT object_key AS k FROM partner_reply_file UNION SELECT pdf_key FROM customer_quote UNION SELECT logo_key FROM company_branding) x WHERE k IS NOT NULL")
echo "  object keys referenced by the database: $KEYCOUNT"
if [ -n "$KEYS" ]; then
  mcx "missing=0; n=0; for k in $KEYS; do n=\$((n+1)); mc stat rh/$B_DST/\$k >/dev/null 2>&1 || missing=\$((missing+1)); done; echo database keys checked: \$n, missing in restored bucket: \$missing"
else echo "  database key check skipped (no key columns found under the expected names)"; fi
echo "object store timings: copy $((t1 - t0)) s, to disk $((t2 - t1)) s, back to bucket $((t3 - t2)) s"

step "done"
