#!/usr/bin/env bash
# Local e2e parity with CI: run Playwright against the TEST database (:5433)
# with a MOCK extraction worker (no OLLAMA_API_KEY in scope), so hosted
# variance can never break deterministic e2e assertions.
# Usage: scripts/e2e-local.sh [extra playwright args...]
# NOTE: Next 16 allows one dev server per project dir. If the app is running
# (e.g. :3000), this script stops it for the run and restarts it afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${TEST_DATABASE_URL:=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas}"
export DATABASE_URL="$TEST_DATABASE_URL"
export TEST_DATABASE_URL

DEV_PID="$(cat .next/dev/dev-server-info.json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("pid",""))' 2>/dev/null || true)"
DEV_WAS_RUNNING=0
if { [ -n "$DEV_PID" ] && kill -0 "$DEV_PID" 2>/dev/null; } || pgrep -f "next-server" >/dev/null 2>&1 || pgrep -f "next dev" >/dev/null 2>&1; then
  echo "[e2e-local] stopping running next dev server (pid ${DEV_PID:-unknown}) — restarting it after the run"
  [ -n "$DEV_PID" ] && kill "$DEV_PID" 2>/dev/null || true
  pkill -f "next-server" 2>/dev/null || true
  pkill -f "next dev" 2>/dev/null || true
  sleep 2
  DEV_WAS_RUNNING=1
fi

restore_dev() {
  if [ "$DEV_WAS_RUNNING" = "1" ]; then
    echo "[e2e-local] restarting dev server on :3000"
    (npx next dev -p 3000 >/tmp/nextdev-3000.log 2>&1 &)
  fi
  kill ${WORKER_PID:-} 2>/dev/null || true
}
trap restore_dev EXIT

npx prisma migrate deploy >/dev/null
npm run db:seed >/dev/null

export WORKER_PID=""
start_worker() {
  npx tsx src/worker.ts >/tmp/e2e-worker.log 2>&1 &
  WORKER_PID=$!
}
start_worker
npx playwright test "$@"