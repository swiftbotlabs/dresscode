#!/usr/bin/env bash
# End-to-end through wrangler dev against the mock Clothsy API. No real credits, no real keys.
set -euo pipefail
cd "$(dirname "$0")/.."
MP=8931; WP=8932
rm -rf /tmp/dc_e2e_state
node test/mock_clothsy.mjs $MP > /tmp/dc_mock.log 2>&1 & MOCK=$!
printf 'CLOTHSY_API_KEY=clothsy_test_x\nCLOTHSY_BASE=http://127.0.0.1:%s/api/v1\nDAILY_CREDIT_CAP=5\nPER_IP_DAILY=4\nCREDIT_FLOOR=20\n' $MP > .dev.vars.e2e
npx wrangler dev --port $WP --ip 127.0.0.1 --env-file .dev.vars.e2e --persist-to /tmp/dc_e2e_state > /tmp/dc_wrangler.log 2>&1 & WR=$!
cleanup() { kill $MOCK $WR 2>/dev/null; for p in $(pgrep -f "socket-addr=entry=127.0.0.1:$WP"); do kill $p 2>/dev/null; done; rm -f .dev.vars.e2e; }
trap cleanup EXIT
for i in $(seq 1 60); do curl -sf http://127.0.0.1:$WP/api/config >/dev/null && break; sleep 1; done
node test/e2e.mjs http://127.0.0.1:$WP http://127.0.0.1:$MP
