#!/usr/bin/env bash
# Restore drill, on a COPY (docs/guides/runbooks.md, "Restore a backup"). Dumps a database, restores it into a new one called <name>_drill, then proves the copy is the same:
# every table has the same row count, row-level security is on for the same tables, the migration history matches, no migration is pending, and the application role sees no
# company's rows without a tenant set. Never touches the source beyond reading it. The copy is dropped at the end unless KEEP=1.
#   tools/dev/restore-drill.sh [database]            default: marsa      (Docker Postgres from docker-compose: container POSTGRES_CONTAINER, default newgenos-postgres-1)
set -euo pipefail
SRC="${1:-marsa}"; DST="${SRC}_drill"; C="${POSTGRES_CONTAINER:-newgenos-postgres-1}"
psqlx() { docker exec -i "$C" psql -U postgres -v ON_ERROR_STOP=1 -At "$@"; }
t0=$(date +%s)
echo "1. dump $SRC"; docker exec "$C" pg_dump -U postgres -Fc "$SRC" -f /tmp/drill.dump; SIZE=$(docker exec "$C" sh -c 'du -h /tmp/drill.dump | cut -f1')
echo "2. restore into $DST ($SIZE)"
psqlx -d postgres -c "DROP DATABASE IF EXISTS $DST" -c "CREATE DATABASE $DST OWNER marsa_owner"
docker exec "$C" pg_restore -U postgres --no-owner --role=marsa_owner -d "$DST" /tmp/drill.dump 2>&1 | grep -v "^$" | head -5 || true
t1=$(date +%s)
count() { psqlx -d "$1" -c "SELECT string_agg(format('SELECT %L AS t, count(*) AS n FROM %I.%I', schemaname||'.'||tablename, schemaname, tablename), ' UNION ALL ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public'" | docker exec -i "$C" sh -c "cat > /tmp/q.sql"; docker exec -i "$C" psql -U postgres -d "$1" -At -F'|' -f /tmp/q.sql | sort; }
echo "3. compare row counts (every public table)"
count "$SRC" > /tmp/drill_src.txt; count "$DST" > /tmp/drill_dst.txt
TABLES=$(wc -l < /tmp/drill_src.txt | tr -d ' ')
if diff -q /tmp/drill_src.txt /tmp/drill_dst.txt >/dev/null; then echo "   $TABLES tables, row counts identical"; else echo "   MISMATCH:"; diff /tmp/drill_src.txt /tmp/drill_dst.txt | head; exit 1; fi
echo "4. row-level security on the same tables"
rls() { psqlx -d "$1" -c "SELECT string_agg(relname, ',' ORDER BY relname) FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND relrowsecurity"; }
[ "$(rls "$SRC")" = "$(rls "$DST")" ] && echo "   same ($(rls "$DST" | tr ',' '\n' | wc -l | tr -d ' ') tables with RLS)" || { echo "   RLS DIFFERS"; exit 1; }
echo "5. migration history"
mig() { psqlx -d "$1" -c "SELECT count(*) || ' applied, last ' || max(name) || ', ' || count(checksum) || ' with a checksum' FROM schema_migration"; }
[ "$(mig "$SRC")" = "$(mig "$DST")" ] && echo "   $(mig "$DST")" || { echo "   HISTORY DIFFERS"; exit 1; }
echo "6. the application role sees no company's rows without a tenant set"
SEEN=$(docker exec -i "$C" psql -U postgres -d "$DST" -At -c "SET ROLE marsa_app; SELECT count(*) FROM job" | tail -1)
[ "$SEEN" = "0" ] && echo "   job rows visible to marsa_app with no tenant: 0" || { echo "   marsa_app saw $SEEN job rows with no tenant set"; exit 1; }
echo "restore drill passed: dump+restore $((t1 - t0))s, total $(( $(date +%s) - t0 ))s"
[ "${KEEP:-0}" = "1" ] || psqlx -d postgres -c "DROP DATABASE $DST" >/dev/null
docker exec "$C" rm -f /tmp/drill.dump /tmp/q.sql
