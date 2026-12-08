#!/usr/bin/env bash
# Proves the browser-test runner (e2e/run.ts) leaves nothing behind: it starts the runner on spare ports (api 4125, web 3125, and their first-sign-in stack at +30; not 4190, a port that fetch refuses),
# waits until the API answers, ends the runner (normal end, SIGTERM, SIGKILL), and asserts within 15 seconds that every port is free again and that no process
# of that run (an E2E_FAKE_* environment together with the run's own ports) is left. It also checks that a second runner on a held port stops at once, naming the port and the process.
# It uses its own database (spot_e2e_cleanup), never `spot`, and its own ports (never the usual 4110/3110). Needs the Spot containers and an existing web build (E2E_SKIP_BUILD=1).
# Run:  bash tools/dev/test-e2e-cleanup.sh            (all three)   |   bash tools/dev/test-e2e-cleanup.sh SIGKILL   (one)
set -u
cd "$(dirname "$0")/../.."
API=4125; WEB=3125; STRICT_API=$((API+30)); STRICT_WEB=$((WEB+30)); INBOX=$((API+7)); STANDIN=$((API+8))
PORTS="$API $WEB $STRICT_API $STRICT_WEB $INBOX $STANDIN"   # round 4.5: the Meta stand-in at +8
export E2E_API_PORT=$API E2E_WEB_PORT=$WEB E2E_SKIP_BUILD=1 E2E_DB=spot_e2e_cleanup E2E_HOLD_FOR_TEST=1
LOG=$(mktemp -t e2e-cleanup.XXXXXX)
fails=0
say() { printf '%s\n' "$*"; }
busy_ports() { for p in $PORTS; do if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then printf '%s ' "$p"; fi; done; }
# processes of THIS run: an E2E_FAKE_* variable and one of this run's own ports in the environment (another run on other ports is not ours)
leftovers() { ps eww -ax -o pid=,command= 2>/dev/null | awk -v self=$$ '/E2E_FAKE_/ && (/E2E_INBOX_PORT='"$INBOX"'( |$)/ || /API_PORT='"$API"'( |$)/ || /API_PORT='"$STRICT_API"'( |$)/) && $1 != self { print $1 }'; }
wait_stack() { for _ in $(seq 1 420); do grep -q E2E_STACK_UP "$LOG" 2>/dev/null && return 0; kill -0 "$RUNNER" 2>/dev/null || return 1; sleep 1; done; return 1; }

one() {  # $1 = normal | SIGTERM | SIGKILL
  local how=$1
  say "=== $how ==="
  : > "$LOG"
  if [ "$(busy_ports)" != "" ]; then say "FAIL: ports already busy before the run: $(busy_ports)"; fails=$((fails+1)); return; fi
  if [ "$how" = normal ]; then E2E_HOLD_FOR_TEST=exit node --import tsx e2e/run.ts >"$LOG" 2>&1 & else node --import tsx e2e/run.ts >"$LOG" 2>&1 & fi
  RUNNER=$!
  if [ "$how" = normal ]; then
    wait "$RUNNER"; say "runner ended by itself (exit $?)"
  else
    if ! wait_stack; then say "FAIL: the stack did not come up"; tail -20 "$LOG"; kill -9 "$RUNNER" 2>/dev/null; fails=$((fails+1)); return; fi
    curl -fsS "http://127.0.0.1:$API/health" >/dev/null && say "api answers on $API; busy ports: $(busy_ports)"
    say "processes of the run before: $(leftovers | wc -l | tr -d ' ')"
    if [ "$how" = SIGTERM ]; then kill -TERM "$RUNNER"; else kill -KILL "$RUNNER"; fi
    wait "$RUNNER" 2>/dev/null; say "runner ended (exit $?)"
  fi
  local ok=0
  for i in $(seq 1 15); do
    if [ -z "$(busy_ports)" ] && [ -z "$(leftovers)" ]; then ok=1; say "clean after ${i}s: ports free, no E2E_FAKE_* process of this run"; break; fi
    sleep 1
  done
  if [ $ok = 0 ]; then say "FAIL ($how): after 15s ports still busy: $(busy_ports); processes left: $(leftovers | tr '\n' ' ')"; fails=$((fails+1)); for p in $(leftovers); do kill -9 "$p" 2>/dev/null; done; sleep 2; fi
}

held_port() {  # a held port stops a second runner at once, naming the port and the process, and kills nothing that is not ours
  say "=== a held port ==="
  node -e "require('net').createServer().listen($WEB,'127.0.0.1',()=>setInterval(()=>{},1000))" &
  local holder=$!; sleep 1
  local out; out=$(E2E_HOLD_FOR_TEST=exit timeout 60 node --import tsx e2e/run.ts 2>&1); local code=$?
  if [ $code -ne 0 ] && echo "$out" | grep -q "port $WEB" && echo "$out" | grep -q "pid $holder"; then say "ok: refused at once (exit $code): $(echo "$out" | grep "port $WEB")"; else say "FAIL: expected a refusal naming port $WEB and pid $holder; got exit $code: $out"; fails=$((fails+1)); fi
  if kill -0 "$holder" 2>/dev/null; then say "ok: the process that was not ours was left alone"; kill "$holder"; else say "FAIL: the holder was killed"; fails=$((fails+1)); fi
  wait "$holder" 2>/dev/null
}

cases=${1:-all}
[ "$cases" = all ] && cases="held normal SIGTERM SIGKILL"
for c in $cases; do if [ "$c" = held ]; then held_port; else one "$c"; fi; done
rm -f "$LOG"
if [ $fails -eq 0 ]; then say "RESULT: all clean"; exit 0; else say "RESULT: $fails failure(s)"; exit 1; fi
