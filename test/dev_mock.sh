#!/usr/bin/env bash
# Local dev server against the mock Clothsy API (ports 8951 mock / 8952 app). Ctrl-C to stop. No real credits, no real keys.
cd "$(dirname "$0")/.."
node test/mock_clothsy.mjs 8951 & M=$!
printf 'CLOTHSY_API_KEY=clothsy_test_x\nCLOTHSY_BASE=http://127.0.0.1:8951/api/v1\nDAILY_CREDIT_CAP=50\nPER_IP_DAILY=50\nCREDIT_FLOOR=0\n' > .dev.vars.mock
trap 'kill $M; rm -f .dev.vars.mock' EXIT
npx wrangler dev --port 8952 --ip 127.0.0.1 --env-file .dev.vars.mock --persist-to .wrangler/mock-state
