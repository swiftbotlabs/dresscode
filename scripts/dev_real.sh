#!/usr/bin/env bash
# Local dev server against the REAL Clothsy API (spends credits!). Port 8890.
# Keys come from environment variables: CLOTHSY_API_KEY (required), GROQ_API_KEY, GEMINI_API_KEY (optional).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CLOTHSY_API_KEY:?set CLOTHSY_API_KEY}"
umask 077
trap 'rm -f .dev.vars.real' EXIT
{ printf 'CLOTHSY_API_KEY=%s\n' "$CLOTHSY_API_KEY"
  [ -n "${GROQ_API_KEY:-}" ] && printf 'GROQ_API_KEY=%s\n' "$GROQ_API_KEY"
  [ -n "${GEMINI_API_KEY:-}" ] && printf 'GEMINI_API_KEY=%s\n' "$GEMINI_API_KEY"
  printf 'DAILY_CREDIT_CAP=%s\nPER_IP_DAILY=%s\nCREDIT_FLOOR=%s\n' "${DAILY_CREDIT_CAP:-12}" "${PER_IP_DAILY:-6}" "${CREDIT_FLOOR:-40}"; } > .dev.vars.real
npx wrangler dev --port 8890 --ip 127.0.0.1 --env-file .dev.vars.real --persist-to "${PERSIST_DIR:-.wrangler/real-state}"
