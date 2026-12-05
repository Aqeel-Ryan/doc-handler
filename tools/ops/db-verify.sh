#!/usr/bin/env bash
# Compares two Spot databases after a restore and checks tenant isolation in the second one.
#
#   bash tools/ops/db-verify.sh <source-db> <restored-db>
#
# Read only. Exit 0 when every check passes, 1 otherwise. Checks:
#   1 exact row count of every table            5 owners and grants (relacl) of every table/sequence/view
#   2 schema_migration rows (name + checksum)   6 schema-only dump, byte for byte
#   3 RLS ENABLE and FORCE flag of every table   7 md5 of every table's full contents
#   4 every policy (table, name, command, expression)  8 sequence positions
#   9 as spot_app: no tenant set -> no rows; one tenant set -> exactly that tenant's rows, nothing else
# The restored database may be on another server: PG_CONTAINER_B (another local container) or
# PG_ADMIN_URL_B (another host) names it; by default both are on the same server.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

A="${1:?usage: db-verify.sh <source-db> <restored-db>}"
B="${2:?usage: db-verify.sh <source-db> <restored-db>}"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
CA="$PG_CONTAINER"; CB="${PG_CONTAINER_B:-$PG_CONTAINER}"
UA="${PG_ADMIN_URL:-}"; UB="${PG_ADMIN_URL_B:-${PG_ADMIN_URL:-}}"
onA() { PG_CONTAINER="$CA" PG_ADMIN_URL="$UA" "$@"; }
onB() { PG_CONTAINER="$CB" PG_ADMIN_URL="$UB" "$@"; }
FAIL=0

# Superuser connection: RLS does not filter, so counts and checksums see every row.
TABLES="SELECT c.relname FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY 1"
per_table() { # per_table <db> <sql template with %I for the table>
  q "$1" "SELECT relname || '|' || (xpath('/row/v/text()', query_to_xml(format('$2', relname), false, true, '')))[1]::text FROM ($TABLES) t(relname)"
}

check() { # check <label> <sql or function name> ; compares output in A and B
  local label="$1"; shift
  onA "$@" "$A" > "$WORK/a" ; onB "$@" "$B" > "$WORK/b"
  local n; n=$(wc -l < "$WORK/a" | tr -d ' ')
  if cmp -s "$WORK/a" "$WORK/b"; then echo "PASS  $label ($n lines equal)"
  else echo "FAIL  $label"; diff "$WORK/a" "$WORK/b" | head -20; FAIL=1; fi
}

rowcounts()  { per_table "$1" 'SELECT count(*) AS v FROM public.%I'; }
migrations() { q "$1" "SELECT name || '|' || coalesce(checksum, '-') FROM schema_migration ORDER BY name"; }
rlsflags()   { q "$1" "SELECT relname || '|' || relrowsecurity || '|' || relforcerowsecurity FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 1"; }
policies()   { q "$1" "SELECT tablename || '|' || policyname || '|' || permissive || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '') FROM pg_policies ORDER BY tablename, policyname"; }
grants()     { q "$1" "SELECT relname || '|' || relkind::text || '|' || pg_get_userbyid(relowner) || '|' || coalesce(relacl::text, '') FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','S','v','m') ORDER BY 1"; }
schema()     { pg pg_dump "$1" --schema-only --no-password | grep -v '^-- Dumped \(from\|by\)'; }
contents()   { per_table "$1" 'SELECT coalesce(md5(string_agg(t::text, chr(10) ORDER BY t::text)), chr(45)) AS v FROM public.%I t'; }
sequences()  { q "$1" "SELECT sequencename || '|' || coalesce(last_value::text, 'null') FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1"; }

echo "verify: $A -> $B"
check "1 row counts per table"            rowcounts
check "2 schema_migration"                migrations
check "3 RLS enable/force flags"          rlsflags
check "4 policies"                        policies
check "5 owners and grants"               grants
check "6 schema-only dump"                schema
check "7 table contents md5"              contents
check "8 sequence positions"              sequences

echo "summary: $(onB rowcounts "$B" | wc -l | tr -d ' ') tables, $(onB rowcounts "$B" | awk -F'|' '{s+=$2} END {print s}') rows, $(onB migrations "$B" | wc -l | tr -d ' ') migrations, $(onB rlsflags "$B" | grep -c '|true|true$') tables with RLS FORCE, $(onB policies "$B" | wc -l | tr -d ' ') policies"

# 9 Tenant isolation as the app role, in the restored database. The tenant with the most RFQs is used.
T=$(onB q "$B" "SELECT tenant_id FROM rfq GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1")
if [ -z "$T" ]; then echo "SKIP  9 tenant isolation (no rfq rows)"; else
  ALL=$(onB q "$B" "SELECT count(*) FROM rfq")
  MINE=$(onB q "$B" "SELECT count(*) FROM rfq WHERE tenant_id = '$T'")
  # SET ROLE spot_app makes the session subject to RLS exactly like an app connection (NOBYPASSRLS, not owner).
  NONE=$(onB pg psql "$B" -X -At -v ON_ERROR_STOP=1 -c "BEGIN; SET LOCAL ROLE spot_app; SELECT count(*) FROM rfq; ROLLBACK;" | grep -E '^[0-9]+$')
  SEEN=$(onB pg psql "$B" -X -At -v ON_ERROR_STOP=1 -c "BEGIN; SET LOCAL ROLE spot_app; SELECT set_config('app.tenant_id', '$T', true); SELECT count(*) || '|' || count(*) FILTER (WHERE tenant_id <> '$T') FROM rfq; SELECT count(*) FROM company; ROLLBACK;" | grep -E '^[0-9|]+$' | tr '\n' ' ')
  echo "      tenant $T: rfq rows total $ALL, this tenant $MINE"
  echo "      as spot_app, no tenant set: $NONE rows; tenant set: rfq seen|other-tenant, then companies seen = $SEEN"
  RFQ_SEEN=${SEEN%%|*}; OTHER=$(echo "$SEEN" | cut -d'|' -f2 | cut -d' ' -f1); COMPANIES=$(echo "$SEEN" | awk '{print $2}')
  if [ "$NONE" = "0" ] && [ "$RFQ_SEEN" = "$MINE" ] && [ "$OTHER" = "0" ] && [ "$COMPANIES" = "1" ]; then
    echo "PASS  9 tenant isolation as spot_app"
  else echo "FAIL  9 tenant isolation as spot_app"; FAIL=1; fi
fi

[ "$FAIL" = 0 ] && echo "ALL CHECKS PASSED" || echo "SOME CHECKS FAILED"
exit "$FAIL"
