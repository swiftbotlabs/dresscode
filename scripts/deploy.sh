#!/usr/bin/env bash
# Deploy Dresscode to Cloudflare Workers. Idempotent.
# Reads everything from environment variables (nothing from files):
#   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID   used by wrangler itself
#   CLOTHSY_API_KEY (required), GROQ_API_KEY (optional), GEMINI_API_KEY (optional)
#   DAILY_CREDIT_CAP (default 30), PER_IP_DAILY (default 6), CREDIT_FLOOR (default 40): same defaults as wrangler.toml
#   JUDGE_CODE (optional, >= 16 chars): unlocks the judges' reserve between CREDIT_FLOOR and JUDGE_FLOOR (wrangler.toml)
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}"
: "${CLOTHSY_API_KEY:?set CLOTHSY_API_KEY}"
CAP=${DAILY_CREDIT_CAP:-30}; IPCAP=${PER_IP_DAILY:-6}; FLOOR=${CREDIT_FLOOR:-40}
for v in "$CAP" "$IPCAP" "$FLOOR"; do [[ "$v" =~ ^[0-9]+$ ]] || { echo "caps must be whole numbers"; exit 1; }; done
[ "$IPCAP" -lt "$CAP" ] || { echo "PER_IP_DAILY ($IPCAP) must be below DAILY_CREDIT_CAP ($CAP), or one client can use the whole day"; exit 1; }
put() { # secret name, value (via stdin, never on the command line)
  [ -n "$2" ] || { echo "skip $1 (not set)"; return 0; }
  printf '%s' "$2" | npx wrangler secret put "$1" >/dev/null && echo "secret $1 set"; }
put CLOTHSY_API_KEY "$CLOTHSY_API_KEY"
put GROQ_API_KEY "${GROQ_API_KEY:-}"
put GEMINI_API_KEY "${GEMINI_API_KEY:-}"
if [ -n "${JUDGE_CODE:-}" ]; then [ "${#JUDGE_CODE}" -ge 16 ] || { echo "JUDGE_CODE must be at least 16 characters"; exit 1; }; fi
put JUDGE_CODE "${JUDGE_CODE:-}"
out=$(npx wrangler deploy --var "DAILY_CREDIT_CAP:$CAP" --var "PER_IP_DAILY:$IPCAP" --var "CREDIT_FLOOR:$FLOOR" 2>&1) || { printf '%s\n' "$out" | tail -20; echo "deploy FAILED"; exit 1; }
printf '%s\n' "$out" | grep -E "https://|Uploaded|Current Version" || true
