#!/usr/bin/env bash
# End-to-end through wrangler dev against the mock Clothsy API. No real credits, no real keys.
# Each suite starts a fresh mock and fresh local state:
#   main   - user flows (test/e2e.mjs)
#   race   - 25 parallel paid requests vs the daily / per-client caps (test/race.mjs caps)
#   floor  - 25 parallel paid requests vs the credit floor (test/race.mjs floor)
#   release - a create the provider refuses (4xx) gives the reserved credit back (test/race.mjs release)
#   forget - owner tokens: who may use and delete what (test/forget.mjs)
#   nan    - a malformed cap or an unexpected balance reply blocks paid calls (test/nan.mjs)
#   ready  - every example sentence keeps a look that opens at once (test/ready.mjs)
#   judge  - the judges' reserve: public stops at CREDIT_FLOOR, the judge code reaches JUDGE_FLOOR (test/judge.mjs)
#   limits - per-client limits on the free endpoints, the daily upload cap, IPv6 counted per /64 (test/limits_e2e.mjs)
# Usage: bash test/e2e.sh [suite ...]   (default: all)
set -euo pipefail
cd "$(dirname "$0")/.."
MP=${E2E_MOCK_PORT:-8931}; WP=${E2E_PORT:-8932}
STATE=.wrangler/e2e-state; LOGS=.wrangler/e2e-logs; mkdir -p "$LOGS"
MOCK=; WR=
stop() {
  [ -n "$MOCK" ] && kill "$MOCK" 2>/dev/null || true
  [ -n "$WR" ] && kill -- "-$WR" 2>/dev/null || true   # the whole group: wrangler leaves workerd and esbuild behind
  for p in $(pgrep -f "socket-addr=entry=127.0.0.1:$WP" || true); do kill "$p" 2>/dev/null || true; done
  MOCK=; WR=; rm -f .dev.vars.e2e
  for i in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$WP/" || break; sleep 0.5; done
}
trap stop EXIT
run_suite() { # name, daily cap, per-client cap, credit floor, test command...
  local name=$1 cap=$2 ipcap=$3 floor=$4; shift 4
  rm -rf "$STATE"
  node test/mock_clothsy.mjs "$MP" ${MOCK_ARG:-} > "$LOGS/mock-$name.log" 2>&1 & MOCK=$!
  printf 'CLOTHSY_API_KEY=clothsy_test_x\nCLOTHSY_BASE=http://127.0.0.1:%s/api/v1\nDAILY_CREDIT_CAP=%s\nPER_IP_DAILY=%s\nCREDIT_FLOOR=%s\n' "$MP" "$cap" "$ipcap" "$floor" > .dev.vars.e2e
  [ -n "${EXTRA_VARS:-}" ] && printf '%s\n' $EXTRA_VARS >> .dev.vars.e2e
  setsid npx wrangler dev --port "$WP" --ip 127.0.0.1 --env-file .dev.vars.e2e --persist-to "$STATE" > "$LOGS/wrangler-$name.log" 2>&1 & WR=$!
  local up=0
  for i in $(seq 1 90); do curl -sf "http://127.0.0.1:$WP/api/config" >/dev/null && { up=1; break; }; sleep 1; done
  [ "$up" = 1 ] || { echo "SUITE $name: wrangler did not start (see $LOGS/wrangler-$name.log)"; stop; return 1; }
  echo "== suite $name (daily $cap, per-client $ipcap, floor $floor)"
  local rc=0
  "$@" "http://127.0.0.1:$WP" "http://127.0.0.1:$MP" || rc=$?
  stop
  return $rc
}
SUITES=${*:-main race floor release forget nan judge limits ready}
for s in $SUITES; do
  case $s in
    main)   run_suite main 5 4 20 node test/e2e.mjs || exit 1 ;;
    race)   run_suite race 5 4 20 node test/race.mjs caps 5 4 || exit 1 ;;
    floor)  run_suite floor 50 50 96 node test/race.mjs floor 4 50 || exit 1 ;;
    release) run_suite release 50 50 0 node test/race.mjs release || exit 1 ;;
    forget) run_suite forget 50 50 0 node test/forget.mjs || exit 1 ;;
    nan)    run_suite nan abc 4 20 node test/nan.mjs cap || exit 1
            MOCK_ARG=bad-account run_suite nan-account 5 4 20 node test/nan.mjs account || exit 1 ;;
    judge)  EXTRA_VARS="JUDGE_CODE=e2e-judge-code-0123456789 JUDGE_FLOOR=95 JUDGE_DAILY_CAP=50 JUDGE_PER_IP=50" run_suite judge 50 50 100 node test/judge.mjs || exit 1 ;;
    limits) EXTRA_VARS="PHOTO_PER_IP=2 ITEM_PER_IP=2 PLAN_PER_IP=2 WARM_PER_IP=2 UPLOAD_DAILY_CAP=3" run_suite limits 50 1 0 node test/limits_e2e.mjs || exit 1 ;;
    ready)  run_suite ready 50 50 0 node test/ready.mjs || exit 1 ;;
    *) echo "unknown suite $s"; exit 2 ;;
  esac
done
echo "E2E ALL SUITES PASS: $SUITES"
